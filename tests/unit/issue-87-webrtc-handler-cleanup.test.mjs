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

test('_closePeerConnection is a safe no-op for missing or null peer entries', () => {
  const sys = createHarness();

  assert.doesNotThrow(() => sys._closePeerConnection('nonexistent'));

  sys.peerConnections.set('null-peer', null);
  sys.dataChannels.set('null-peer', null);
  assert.doesNotThrow(() => sys._closePeerConnection('null-peer'));
  assert.equal(sys.peerConnections.has('null-peer'), false);
  assert.equal(sys.dataChannels.has('null-peer'), false);
});

test('_closePeerConnection handles partial PC and DC objects without close()', () => {
  const sys = createHarness();
  const peerId = 'partial-peer';
  const pc = { onicecandidate: () => {} };
  const dc = { onmessage: () => {} };

  sys.peerConnections.set(peerId, pc);
  sys.dataChannels.set(peerId, dc);

  assert.doesNotThrow(() => sys._closePeerConnection(peerId));
  assert.equal(pc.onicecandidate, null);
  assert.equal(pc.onconnectionstatechange, null);
  assert.equal(pc.ondatachannel, null);
  assert.equal(pc.ontrack, null);
  assert.equal(dc.onopen, null);
  assert.equal(dc.onerror, null);
  assert.equal(dc.onclose, null);
  assert.equal(dc.onmessage, null);
  assert.equal(sys.peerConnections.has(peerId), false);
  assert.equal(sys.dataChannels.has(peerId), false);
});

test('_closePeerConnection skips close() on already-closed connections while still clearing handlers', () => {
  const sys = createHarness();
  let pcCloseCalls = 0;
  let sigCloseCalls = 0;
  let dcCloseCalls = 0;

  const closedByConnState = {
    connectionState: 'closed',
    signalingState: 'stable',
    onicecandidate: () => {},
    onconnectionstatechange: () => {},
    ondatachannel: () => {},
    ontrack: () => {},
    close() { pcCloseCalls += 1; },
  };
  const closedBySigState = {
    connectionState: 'disconnected',
    signalingState: 'closed',
    onicecandidate: () => {},
    onconnectionstatechange: () => {},
    ondatachannel: () => {},
    ontrack: () => {},
    close() { sigCloseCalls += 1; },
  };
  const closedDc = {
    readyState: 'closed',
    onopen: () => {},
    onerror: () => {},
    onclose: () => {},
    onmessage: () => {},
    close() { dcCloseCalls += 1; },
  };

  sys.peerConnections.set('pc-closed', closedByConnState);
  sys.peerConnections.set('pc-sig-closed', closedBySigState);
  sys.dataChannels.set('pc-closed', closedDc);

  sys._closePeerConnection('pc-closed');
  sys._closePeerConnection('pc-sig-closed');

  assert.equal(pcCloseCalls, 0);
  assert.equal(sigCloseCalls, 0);
  assert.equal(dcCloseCalls, 0);
  assert.equal(closedByConnState.onicecandidate, null);
  assert.equal(closedByConnState.onconnectionstatechange, null);
  assert.equal(closedByConnState.ondatachannel, null);
  assert.equal(closedByConnState.ontrack, null);
  assert.equal(closedBySigState.onicecandidate, null);
  assert.equal(closedBySigState.ondatachannel, null);
  assert.equal(closedDc.onopen, null);
  assert.equal(closedDc.onerror, null);
  assert.equal(closedDc.onclose, null);
  assert.equal(closedDc.onmessage, null);
});

test('_closePeerConnection is safe on double close and clears fallback timers', () => {
  const sys = createHarness();
  const peerId = 'double-close-peer';
  let pcCloseCalls = 0;
  let dcCloseCalls = 0;
  let timerFired = false;

  const timer = setTimeout(() => { timerFired = true; }, 50);
  const pc = {
    connectionState: 'connected',
    signalingState: 'stable',
    onicecandidate: () => {},
    onconnectionstatechange: () => {},
    ondatachannel: () => {},
    ontrack: () => {},
    close() {
      pcCloseCalls += 1;
      this.connectionState = 'closed';
      this.signalingState = 'closed';
    },
  };
  const dc = {
    readyState: 'open',
    onopen: () => {},
    onerror: () => {},
    onclose: () => {},
    onmessage: () => {},
    close() {
      dcCloseCalls += 1;
      this.readyState = 'closed';
    },
  };

  sys.p2pEstablished.add(peerId);
  sys.p2pFallbackTimers.set(peerId, timer);
  sys.peerConnections.set(peerId, pc);
  sys.dataChannels.set(peerId, dc);

  sys._closePeerConnection(peerId);
  sys._closePeerConnection(peerId);

  assert.equal(pcCloseCalls, 1);
  assert.equal(dcCloseCalls, 1);
  assert.equal(sys.p2pFallbackTimers.has(peerId), false);
  assert.equal(sys.p2pEstablished.has(peerId), false);
  assert.equal(timerFired, false);
});

test('_closePeerConnection clears handlers when closing triggers re-entrant close', () => {
  const sys = createHarness();
  const peerId = 'reentrant-peer';
  let pcCloseCalls = 0;
  let dcCloseCalls = 0;

  const pc = {
    connectionState: 'connected',
    signalingState: 'stable',
    onicecandidate: () => {},
    onconnectionstatechange: () => {},
    ondatachannel: () => {},
    ontrack: () => {},
    close() {
      pcCloseCalls += 1;
      sys._closePeerConnection(peerId);
    },
  };
  const dc = {
    readyState: 'open',
    onopen: () => {},
    onerror: () => {},
    onclose: () => {},
    onmessage: () => {},
    close() {
      dcCloseCalls += 1;
      sys._closePeerConnection(peerId);
    },
  };

  sys.peerConnections.set(peerId, pc);
  sys.dataChannels.set(peerId, dc);

  assert.doesNotThrow(() => sys._closePeerConnection(peerId));
  assert.equal(dcCloseCalls, 1);
  assert.equal(pcCloseCalls, 1);
  assert.equal(sys.dataChannels.has(peerId), false);
  assert.equal(sys.peerConnections.has(peerId), false);
});
