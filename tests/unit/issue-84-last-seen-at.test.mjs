import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === 'protobufjs' ||
      specifier === 'three' ||
      specifier.endsWith('/PlayerAvatar.js') ||
      specifier.endsWith('/debug.js')
    ) {
      return { url: `stub:${specifier}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('stub:')) {
      if (url.endsWith('PlayerAvatar.js')) {
        // Deliberately omit lastSeenAt in constructor to verify _addClient() initializes it.
        const source = `
          export class PlayerAvatar {
            constructor({ id, displayName, position }) {
              this.id = id;
              this.displayName = displayName || 'Player';
              this.position = position;
              this.group = { traverse() {} };
              this.updateCalls = 0;
            }
            setSkinnedMesh() {}
            addAnimation() {}
            playAnimation() {}
            update() { this.updateCalls += 1; }
          }
        `;
        return { format: 'module', source, shortCircuit: true };
      }
      if (url.endsWith('debug.js')) {
        return { format: 'module', source: 'export function debugWarn() {}', shortCircuit: true };
      }
      if (url.endsWith('protobufjs')) {
        const source = `
          export function load() {
            return Promise.resolve({
              lookupType() {
                return {
                  fields: { p: {}, r: {} },
                  decode(bytes) {
                    return JSON.parse(new TextDecoder().decode(bytes));
                  },
                };
              },
            });
          }
          export default {};
        `;
        return { format: 'module', source, shortCircuit: true };
      }
      // three stub
      const source = `
        export class Vector3 {
          constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
          fromArray(arr) { this.x = arr[0]; this.y = arr[1]; this.z = arr[2]; return this; }
        }
        export class Euler {
          constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
          fromArray(arr) { this.x = arr[0]; this.y = arr[1]; this.z = arr[2]; return this; }
        }
        export class Color {
          setHSL() { return this; }
        }
        export class MeshStandardMaterial {
          constructor(opts) { this.opts = opts; }
          dispose() {}
        }
        export class BoxGeometry {
          dispose() {}
        }
        export class SkinnedMesh {
          constructor(geo, mat, skeleton) {
            this.geometry = geo;
            this.material = mat;
            this.skeleton = skeleton;
            this.isMesh = true;
          }
          bind() {}
        }
        export default {};
      `;
      return { format: 'module', source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { MultiplayerSystem } = await import('../../src/systems/MultiplayerSystem.js');

function stubNow(t, initialTime = 1_000_000) {
  const origNow = Date.now;
  let current = initialTime;
  Date.now = () => current;
  t.after(() => {
    Date.now = origNow;
  });
  return {
    get: () => current,
    set: (value) => { current = value; },
    advance: (ms) => { current += ms; },
  };
}

function createHarness() {
  const removedFromScene = [];
  const addedToScene = [];
  const leftIds = [];
  const joined = [];

  const sys = Object.create(MultiplayerSystem.prototype);
  sys.scene = {
    add(obj) { addedToScene.push(obj); },
    remove(obj) { removedFromScene.push(obj); },
  };
  sys.animSys = {
    findAvatarBones() { return { bones: [] }; },
    createSkin() { return { bones: [], skeleton: {} }; },
    findAvatarAnim() { return null; },
  };
  sys.animData = {};
  sys.meshLoader = null;
  sys.players = new Map();
  sys.clients = new Map();
  sys.localID = 'self';
  sys.localIDLength = 4;
  sys.clientsLimit = 15;
  sys._protoMsgFields = 2;
  sys.peerConnections = new Map();
  sys.dataChannels = new Map();
  sys.p2pEstablished = new Set();
  sys.p2pFallbackTimers = new Map();
  sys._createPeerConnection = () => {};
  sys._closePeerConnection = () => {};
  sys.onPlayerJoined = (info) => joined.push(info);
  sys.onPlayerLeft = (id) => leftIds.push(id);
  sys.onRemoteCarriedItemsChange = null;

  return { sys, addedToScene, removedFromScene, joined, leftIds };
}

test('_addClient initializes avatar.lastSeenAt so newly added peers do not immediately time out', (t) => {
  const clock = stubNow(t, 1_700_000_000_000);
  const h = createHarness();

  h.sys._addClient('peer-1', { p: [1, 2, 3], r: [0, 0, 0], tag: 'Alice' });

  const avatar = h.sys.players.get('peer-1');
  assert.ok(avatar, 'expected avatar to be added to players map');
  assert.equal(avatar.lastSeenAt, clock.get());

  // Immediately updating must keep the peer alive instead of timing it out
  h.sys.update(0.016);
  assert.equal(h.sys.players.has('peer-1'), true);
  assert.equal(avatar.updateCalls, 1);
  assert.deepEqual(h.leftIds, []);
  assert.equal(h.removedFromScene.length, 0);
});

async function ensureRealmDataLoaded() {
  const origLocalStorage = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  try {
    // Constructing once triggers loadRealmData() and populates module-scoped RealmData.
    new MultiplayerSystem('ws://localhost:3005', { add() {}, remove() {} }, {}, {}, null);
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.localStorage = origLocalStorage;
  }
}

function encodeBinaryStatePacket(peerId, payload) {
  const encoder = new TextEncoder();
  const idBytes = encoder.encode(peerId);
  const bodyBytes = encoder.encode(JSON.stringify(payload));
  const combined = new Uint8Array(idBytes.length + bodyBytes.length);
  combined.set(idBytes, 0);
  combined.set(bodyBytes, idBytes.length);
  return combined.buffer;
}

test('fresh peer survives update() up to and including the 3000ms boundary', (t) => {
  const clock = stubNow(t, 2_000_000);
  const h = createHarness();

  h.sys._addClient('peer-fresh', { p: [0, 2, 0], r: [0, 0, 0], tag: 'Bob' });
  const avatar = h.sys.players.get('peer-fresh');

  clock.advance(2999);
  h.sys.update(0.016);
  assert.equal(h.sys.players.has('peer-fresh'), true);
  assert.equal(avatar.updateCalls, 1);

  clock.advance(1); // exactly 3000ms elapsed; timeout is strictly > 3000
  h.sys.update(0.016);
  assert.equal(h.sys.players.has('peer-fresh'), true);
  assert.equal(avatar.updateCalls, 2);
  assert.deepEqual(h.leftIds, []);
});

test('stale peer (> 3000ms without state update) is evicted', (t) => {
  const clock = stubNow(t, 3_000_000);
  const h = createHarness();

  h.sys._addClient('peer-stale', { p: [0, 2, 0], r: [0, 0, 0], tag: 'Carol' });
  const avatar = h.sys.players.get('peer-stale');

  clock.advance(3001);
  h.sys.update(0.016);

  assert.equal(h.sys.players.has('peer-stale'), false);
  assert.equal(avatar.updateCalls, 0);
  assert.deepEqual(h.leftIds, ['peer-stale']);
  assert.equal(h.removedFromScene.length, 1);
  assert.equal(h.removedFromScene[0], avatar.group);
});

test('peer with missing or null lastSeenAt is evicted via ?? 0 fallback', (t) => {
  stubNow(t, 4_000_000);
  const h = createHarness();

  h.sys._addClient('peer-undef', { p: [0, 2, 0], r: [0, 0, 0], tag: 'Dan' });
  h.sys._addClient('peer-null', { p: [0, 2, 0], r: [0, 0, 0], tag: 'Eve' });
  h.sys.players.get('peer-undef').lastSeenAt = undefined;
  h.sys.players.get('peer-null').lastSeenAt = null;

  h.sys.update(0.016);

  assert.equal(h.sys.players.has('peer-undef'), false);
  assert.equal(h.sys.players.has('peer-null'), false);
  assert.deepEqual(h.leftIds, ['peer-undef', 'peer-null']);
});

test('JSON data channel state packet refreshes client and avatar lastSeenAt', (t) => {
  const clock = stubNow(t, 5_000_000);
  const h = createHarness();

  const clientData = { p: [0, 2, 0], r: [0, 0, 0], tag: 'Frank' };
  h.sys.clients.set('peer-dc-json', clientData);
  h.sys._addClient('peer-dc-json', clientData);
  const avatar = h.sys.players.get('peer-dc-json');

  clock.advance(2500);
  const refreshTime = clock.get();
  h.sys._handleDataChannelMessage('peer-dc-json', { type: 'state', p: [4, 2, 5] });

  assert.equal(clientData.lastSeenAt, refreshTime);
  assert.equal(avatar.lastSeenAt, refreshTime);
  assert.deepEqual(clientData.p, [4, 2, 5]);

  // 2000ms later (4500ms since join, but only 2000ms since state packet) -> still alive
  clock.advance(2000);
  h.sys.update(0.016);
  assert.equal(h.sys.players.has('peer-dc-json'), true);
  assert.equal(avatar.updateCalls, 1);

  // 1001ms later (3001ms since state packet) -> evicted
  clock.advance(1001);
  h.sys.update(0.016);
  assert.equal(h.sys.players.has('peer-dc-json'), false);
});

test('WebSocket binary state packet refreshes client and avatar lastSeenAt', async (t) => {
  await ensureRealmDataLoaded();
  const clock = stubNow(t, 6_000_000);
  const h = createHarness();
  const peerId = 'pws1'; // length 4 matches localIDLength

  const clientData = { p: [0, 2, 0], r: [0, 0, 0], tag: 'Grace' };
  h.sys.clients.set(peerId, clientData);
  h.sys._addClient(peerId, clientData);
  const avatar = h.sys.players.get(peerId);

  clock.advance(2500);
  const refreshTime = clock.get();
  h.sys._message({ data: encodeBinaryStatePacket(peerId, { p: [9, 2, 1], r: [0, 1, 0] }) });

  assert.equal(clientData.lastSeenAt, refreshTime);
  assert.equal(avatar.lastSeenAt, refreshTime);
  assert.deepEqual(clientData.p, [9, 2, 1]);

  clock.advance(2000);
  h.sys.update(0.016);
  assert.equal(h.sys.players.has(peerId), true);
  assert.equal(avatar.updateCalls, 1);
});

test('WebRTC binary data channel state packet refreshes client and avatar lastSeenAt', async (t) => {
  await ensureRealmDataLoaded();
  const clock = stubNow(t, 7_000_000);
  const h = createHarness();
  const peerId = 'pdc1'; // length 4 matches localIDLength

  const clientData = { p: [0, 2, 0], r: [0, 0, 0], tag: 'Heidi' };
  h.sys.clients.set(peerId, clientData);
  h.sys._addClient(peerId, clientData);
  const avatar = h.sys.players.get(peerId);

  const dc = {};
  h.sys._setupDataChannel(peerId, dc);

  clock.advance(2500);
  const refreshTime = clock.get();
  dc.onmessage({ data: encodeBinaryStatePacket(peerId, { p: [3, 4, 5], r: [0, 0, 1] }) });

  assert.equal(clientData.lastSeenAt, refreshTime);
  assert.equal(avatar.lastSeenAt, refreshTime);
  assert.deepEqual(clientData.p, [3, 4, 5]);

  clock.advance(2000);
  h.sys.update(0.016);
  assert.equal(h.sys.players.has(peerId), true);
  assert.equal(avatar.updateCalls, 1);
});
