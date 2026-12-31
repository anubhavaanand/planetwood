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
