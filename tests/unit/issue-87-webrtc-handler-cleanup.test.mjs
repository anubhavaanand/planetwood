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
      const source = url.endsWith('PlayerAvatar.js')
        ? 'export class PlayerAvatar {}'
        : url.endsWith('debug.js')
          ? 'export function debugWarn() {}'
          : 'export function load() { return Promise.resolve({ lookupType() { return { fields: {} }; } }); } export default {};';
      return { format: 'module', source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { MultiplayerSystem } = await import('../../src/systems/MultiplayerSystem.js');

function createHarness() {
  const sys = Object.create(MultiplayerSystem.prototype);
  sys.p2pEstablished = new Set();
  sys.p2pFallbackTimers = new Map();
  sys.dataChannels = new Map();
  sys.peerConnections = new Map();
  return sys;
}

test('_closePeerConnection nulls RTCPeerConnection handlers before calling close()', () => {
  const sys = createHarness();
  const peerId = 'peer-1';
  let handlersDuringClose = null;
  let closeCalls = 0;

  const pc = {
    connectionState: 'connected',
    signalingState: 'stable',
    onicecandidate: () => {},
    onconnectionstatechange: () => {},
    ondatachannel: () => {},
    ontrack: () => {},
    close() {
      closeCalls += 1;
      handlersDuringClose = {
        onicecandidate: this.onicecandidate,
        onconnectionstatechange: this.onconnectionstatechange,
        ondatachannel: this.ondatachannel,
        ontrack: this.ontrack,
      };
      this.connectionState = 'closed';
      this.signalingState = 'closed';
    },
  };

  sys.peerConnections.set(peerId, pc);
  sys.p2pEstablished.add(peerId);

  sys._closePeerConnection(peerId);

  assert.equal(closeCalls, 1);
  assert.deepEqual(handlersDuringClose, {
    onicecandidate: null,
    onconnectionstatechange: null,
    ondatachannel: null,
    ontrack: null,
  });
  assert.equal(pc.onicecandidate, null);
  assert.equal(pc.onconnectionstatechange, null);
  assert.equal(pc.ondatachannel, null);
  assert.equal(pc.ontrack, null);
  assert.equal(sys.peerConnections.has(peerId), false);
  assert.equal(sys.p2pEstablished.has(peerId), false);
});

test('_closePeerConnection nulls RTCDataChannel handlers before calling close()', () => {
  const sys = createHarness();
  const peerId = 'peer-2';
  let dcHandlersDuringClose = null;
  let dcCloseCalls = 0;

  const dc = {
    readyState: 'open',
    onopen: () => {},
    onerror: () => {},
    onclose: () => {},
    onmessage: () => {},
    close() {
      dcCloseCalls += 1;
      dcHandlersDuringClose = {
        onopen: this.onopen,
        onerror: this.onerror,
        onclose: this.onclose,
        onmessage: this.onmessage,
      };
      this.readyState = 'closed';
    },
  };

  sys.dataChannels.set(peerId, dc);

  sys._closePeerConnection(peerId);

  assert.equal(dcCloseCalls, 1);
  assert.deepEqual(dcHandlersDuringClose, {
    onopen: null,
    onerror: null,
    onclose: null,
    onmessage: null,
  });
  assert.equal(dc.onopen, null);
  assert.equal(dc.onerror, null);
  assert.equal(dc.onclose, null);
  assert.equal(dc.onmessage, null);
  assert.equal(sys.dataChannels.has(peerId), false);
});
