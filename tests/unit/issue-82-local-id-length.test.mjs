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
        const source = `
          export class PlayerAvatar {
            constructor({ id, displayName, position }) {
              this.id = id;
              this.displayName = displayName || 'Player';
              this.position = position;
              this.group = { traverse() {} };
            }
            setSkinnedMesh() {}
            addAnimation() {}
            playAnimation() {}
            update() {}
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
                    globalThis.__issue82DecodeCalls = (globalThis.__issue82DecodeCalls || 0) + 1;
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

async function ensureRealmDataLoaded() {
  const origLocalStorage = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  try {
    new MultiplayerSystem('ws://localhost:3005', { add() {}, remove() {} }, {}, {}, null);
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.localStorage = origLocalStorage;
  }
}

function resetDecodeCalls() {
  globalThis.__issue82DecodeCalls = 0;
}

function getDecodeCalls() {
  return globalThis.__issue82DecodeCalls || 0;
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

function createHarness() {
  const sys = Object.create(MultiplayerSystem.prototype);
  sys.scene = { add() {}, remove() {} };
  sys.animSys = {
    findAvatarBones() { return { bones: [] }; },
    createSkin() { return { bones: [], skeleton: {} }; },
    findAvatarAnim() { return null; },
  };
  sys.animData = {};
  sys.meshLoader = null;
  sys.players = new Map();
  sys.clients = new Map();
  sys.localID = null;
  sys.localIDLength = 0;
  sys.rejoinId = '';
  sys.authTokenKey = 'planetwood_token';
  sys.authToken = '';
  sys.roomRequested = '';
  sys.clientsLimit = 15;
  sys._protoMsgFields = 2;
  sys.peerConnections = new Map();
  sys.dataChannels = new Map();
  sys.p2pEstablished = new Set();
  sys.p2pFallbackTimers = new Map();
  sys._createPeerConnection = () => {};
  sys._closePeerConnection = () => {};
  sys._requestRoom = () => {};
  sys.onPlayerJoined = null;
  sys.onPlayerLeft = null;
  sys.onRemoteCarriedItemsChange = null;
  return sys;
}

test('WebSocket binary state message before welcome (localIDLength === 0) is dropped without decoding', async () => {
  await ensureRealmDataLoaded();
  resetDecodeCalls();
  const sys = createHarness();

  // Even a valid-looking packet sent before welcome must not be decoded with localIDLength = 0.
  const packet = encodeBinaryStatePacket('p123', { p: [1, 2, 3], r: [0, 0, 0] });
  sys._message({ data: packet });

  assert.equal(getDecodeCalls(), 0, 'RealmData.decode must not be called before localIDLength is set');
  assert.equal(sys.clients.size, 0, 'no client should be added before welcome initializes localIDLength');
  assert.equal(sys.players.size, 0, 'no avatar should be spawned before welcome initializes localIDLength');
});

test('WebRTC data channel binary state message before welcome (localIDLength === 0) is dropped without decoding', async () => {
  await ensureRealmDataLoaded();
  resetDecodeCalls();
  const sys = createHarness();
  const dc = {};
  sys._setupDataChannel('p123', dc);

  const packet = encodeBinaryStatePacket('p123', { p: [4, 5, 6], r: [0, 1, 0] });
  dc.onmessage({ data: packet });

  assert.equal(getDecodeCalls(), 0, 'RealmData.decode must not be called on data channel before localIDLength is set');
  assert.equal(sys.clients.size, 0);
});

test('binary state message shorter than or equal to localIDLength is dropped without decoding', async () => {
  await ensureRealmDataLoaded();
  resetDecodeCalls();
  const sys = createHarness();
  sys.localID = 'abcd';
  sys.localIDLength = 4;

  const dc = {};
  sys._setupDataChannel('peer', dc);

  const tooShort = new Uint8Array([1, 2, 3]).buffer;
  const prefixOnly = new TextEncoder().encode('peer').buffer;

  sys._message({ data: tooShort });
  sys._message({ data: prefixOnly });
  dc.onmessage({ data: tooShort });
  dc.onmessage({ data: prefixOnly });

  assert.equal(getDecodeCalls(), 0, 'short or prefix-only binary frames must not invoke RealmData.decode');
  assert.equal(sys.clients.size, 0);
});

test('welcome message sets localID and localIDLength, enabling valid binary packet parsing', async () => {
  await ensureRealmDataLoaded();
  resetDecodeCalls();
  const origLocalStorage = globalThis.localStorage;
  const stored = new Map();
  globalThis.localStorage = {
    getItem: (k) => stored.get(k) ?? null,
    setItem: (k, v) => stored.set(k, v),
    removeItem: (k) => stored.delete(k),
  };
  try {
    const sys = createHarness();
    let requestedRoom = null;
    sys._requestRoom = (room, rejoinId) => { requestedRoom = { room, rejoinId }; };

    // Empty id should not initialize localIDLength
    sys._message({ data: JSON.stringify({ id: '' }) });
    assert.equal(sys.localIDLength, 0);

    // Valid welcome initializes localID and localIDLength
    sys._message({ data: JSON.stringify({ id: 'hero-1' }) });
    assert.equal(sys.localID, 'hero-1');
    assert.equal(sys.localIDLength, 6);
    assert.ok(requestedRoom);

    // Valid binary frame with 6-byte peer id adds the client and avatar
    const addPacket = encodeBinaryStatePacket('peer-2', { p: [1, 2, 3], r: [0, 0.5, 0] });
    sys._message({ data: addPacket });
    assert.equal(getDecodeCalls(), 1);
    assert.equal(sys.clients.has('peer-2'), true);
    assert.equal(sys.players.has('peer-2'), true);
    assert.deepEqual(sys.clients.get('peer-2').p, [1, 2, 3]);

    // Subsequent WebSocket binary frame updates the client
    const updatePacket = encodeBinaryStatePacket('peer-2', { p: [7, 8, 9], r: [0, 1, 0] });
    sys._message({ data: updatePacket });
    assert.equal(getDecodeCalls(), 2);
    assert.deepEqual(sys.clients.get('peer-2').p, [7, 8, 9]);

    // WebRTC data channel binary frame updates the same client
    const dc = {};
    sys._setupDataChannel('peer-2', dc);
    const dcPacket = encodeBinaryStatePacket('peer-2', { p: [10, 11, 12], r: [1, 0, 0] });
    dc.onmessage({ data: dcPacket });
    assert.equal(getDecodeCalls(), 3);
    assert.deepEqual(sys.clients.get('peer-2').p, [10, 11, 12]);
  } finally {
    globalThis.localStorage = origLocalStorage;
  }
});

test('truncated, null, or negative-localIDLength packets are dropped without mutating existing clients', async () => {
  await ensureRealmDataLoaded();
  resetDecodeCalls();
  const sys = createHarness();
  sys.localID = 'self-1';
  sys.localIDLength = 6;
  const existing = { p: [5, 5, 5], r: [0, 0, 0], lastSeenAt: 1234 };
  sys.clients.set('peer-9', existing);

  const dc = {};
  sys._setupDataChannel('peer-9', dc);

  const truncated = new TextEncoder().encode('peer-').buffer; // length 5 < 6
  const exactPrefix = new TextEncoder().encode('peer-9').buffer; // length 6 === 6

  for (const data of [truncated, exactPrefix, null, undefined, { notBuffer: true }]) {
    sys._message({ data });
    dc.onmessage({ data });
  }

  // Negative localIDLength must also drop valid-length frames
  sys.localIDLength = -1;
  const validPacket = encodeBinaryStatePacket('peer-9', { p: [99, 99, 99], r: [0, 0, 0] });
  sys._message({ data: validPacket });
  dc.onmessage({ data: validPacket });

  assert.equal(getDecodeCalls(), 0, 'invalid/truncated/negative-length frames must not call RealmData.decode');
  assert.deepEqual(sys.clients.get('peer-9'), { p: [5, 5, 5], r: [0, 0, 0], lastSeenAt: 1234 });
});
