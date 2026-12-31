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

function createHarness({
  servers = ['ws://s1.example', 'ws://s2.example'],
  serverFirstConnection = true,
  connected = true,
  socket = null,
} = {}) {
  let closeCalls = 0;
  let disconnectCalls = 0;
  const notifications = [];

  const mockSocket = socket ?? {
    binaryType: '',
    onopen: () => {},
    onmessage: () => {},
    onclose: () => {},
    onerror: () => {},
    close() {
      closeCalls += 1;
    },
  };

  const sys = Object.create(MultiplayerSystem.prototype);
  sys.servers = servers;
  sys.serverIndex = 0;
  sys.serverFirstConnection = serverFirstConnection;
  sys.connected = connected;
  sys.authToken = '';
  sys.authTokenKey = 'planetwood_token';
  sys.rejoinId = '';
  sys._data = { p: [0, 2, 0] };
  sys._prevData = JSON.stringify(sys._data);
  sys._pingInterval = null;
  sys._relayInterval = null;
  sys._retryInterval = null;
  sys._updateInterval = null;
  sys.socket = mockSocket;
  sys.socketCreated = true;
  sys._closing = false;
  sys.peerConnections = new Map();
  sys.dataChannels = new Map();
  sys.p2pEstablished = new Set();
  sys.p2pFallbackTimers = new Map();
  sys.players = new Map();
  sys.scene = { remove() {} };
  sys._boundOpen = sys._open.bind(sys);
  sys._boundMessage = () => {};
  sys._boundClose = sys._close.bind(sys);
  sys.onNotification = (msg) => notifications.push(msg);
  sys._onDisconnect = () => {
    disconnectCalls += 1;
  };
  sys._onConnect = () => {};

  return {
    sys,
    socket: mockSocket,
    notifications,
    getCloseCalls: () => closeCalls,
    getDisconnectCalls: () => disconnectCalls,
  };
}

function stubTimers(t) {
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  let nextId = 1;
  const active = new Map();
  const scheduled = [];
  const cleared = [];

  globalThis.setInterval = (fn, delay) => {
    const id = nextId++;
    const entry = { id, fn, delay };
    active.set(id, entry);
    scheduled.push(entry);
    return id;
  };

  globalThis.clearInterval = (id) => {
    cleared.push(id);
    active.delete(id);
  };

  t.after(() => {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  });

  return { active, scheduled, cleared };
}

function stubWebSocket(t) {
  const origWebSocket = globalThis.WebSocket;
  const created = [];

  class MockWebSocket {
    constructor(url, protocol) {
      this.url = url;
      this.protocol = protocol;
      this.binaryType = '';
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      this.closeCalls = 0;
      created.push(this);
    }
    close() {
      this.closeCalls += 1;
    }
  }

  globalThis.WebSocket = MockWebSocket;
  t.after(() => {
    globalThis.WebSocket = origWebSocket;
  });

  return { created };
}

test('double-calling _close() only performs cleanup and retry scheduling once', (t) => {
  const timers = stubTimers(t);
  const h = createHarness({ serverFirstConnection: true, connected: true });

  h.sys._close(true);
  h.sys._close(true);

  assert.equal(h.getCloseCalls(), 1);
  assert.equal(h.getDisconnectCalls(), 1);
  assert.equal(h.notifications.length, 1);
  assert.equal(h.sys.serverIndex, 1);
  assert.equal(timers.scheduled.length, 1);
  assert.equal(timers.active.size, 1);
  assert.equal(h.socket.onopen, null);
  assert.equal(h.socket.onmessage, null);
  assert.equal(h.socket.onclose, null);
  assert.equal(h.socket.onerror, null);
});

test('_closing resets cleanly on reconnect so subsequent _close() runs again', (t) => {
  const timers = stubTimers(t);
  const ws = stubWebSocket(t);
  const h = createHarness({ serverFirstConnection: true, connected: true });

  h.sys._close(true);
  assert.equal(h.getCloseCalls(), 1);
  assert.equal(timers.scheduled.length, 1);

  // Trigger the scheduled retry callback to reconnect via _createSocket()
  timers.scheduled[0].fn();
  assert.equal(ws.created.length, 1);
  const reconnectedSocket = ws.created[0];
  assert.equal(h.sys.socket, reconnectedSocket);

  h.sys._open();
  assert.equal(h.sys.connected, true);

  // Closing the reconnected socket must run cleanup and schedule a new retry once
  h.sys._close(true);
  h.sys._close(true);

  assert.equal(reconnectedSocket.closeCalls, 1);
  assert.equal(h.getDisconnectCalls(), 2);
  assert.equal(timers.scheduled.length, 2);
  assert.equal(timers.active.size, 1);
  assert.equal(reconnectedSocket.onclose, null);
  assert.equal(reconnectedSocket.onerror, null);
});

test('triple-calling _close() only clears intervals, closes socket, and rotates server once', (t) => {
  const timers = stubTimers(t);
  const h = createHarness({
    servers: ['ws://s1.example', 'ws://s2.example', 'ws://s3.example'],
    serverFirstConnection: true,
    connected: true,
  });
  h.sys._pingInterval = 101;
  h.sys._relayInterval = 102;
  h.sys._retryInterval = 103;

  h.sys._close(true);
  h.sys._close(true);
  h.sys._close(true);

  assert.equal(h.getCloseCalls(), 1);
  assert.equal(h.getDisconnectCalls(), 1);
  assert.equal(h.notifications.length, 1);
  assert.equal(h.sys.serverIndex, 1);
  assert.equal(timers.scheduled.length, 1);
  assert.deepEqual(timers.cleared, [101, 102, 103]);
});

test('error and close events firing back-to-back only run cleanup and retry once', (t) => {
  const timers = stubTimers(t);
  const h = createHarness({ serverFirstConnection: false, connected: true });

  // Simulate WebSocket firing onerror followed immediately by onclose
  const onError = h.sys._boundClose;
  const onClose = h.sys._boundClose;
  onError(new Event('error'));
  onClose({ code: 1006, reason: 'abnormal closure' });
  onClose({ code: 1000, reason: 'duplicate close' });

  assert.equal(h.getCloseCalls(), 1);
  assert.equal(h.getDisconnectCalls(), 1);
  assert.equal(h.notifications.length, 1);
  assert.equal(timers.scheduled.length, 1);
  assert.equal(h.sys.connected, false);
  assert.equal(h.socket.onerror, null);
  assert.equal(h.socket.onclose, null);
});

test('re-entrant _close() triggered inside socket.close() is ignored', (t) => {
  const timers = stubTimers(t);
  let closeCalls = 0;
  let reentrantSocket;
  const h = createHarness({ serverFirstConnection: true, connected: true });
  reentrantSocket = {
    onopen: () => {},
    onmessage: () => {},
    onclose: () => {},
    onerror: () => {},
    close() {
      closeCalls += 1;
      h.sys._close({ code: 1006 });
    },
  };
  h.sys.socket = reentrantSocket;

  assert.doesNotThrow(() => h.sys._close(true));
  assert.equal(closeCalls, 1);
  assert.equal(h.getDisconnectCalls(), 1);
  assert.equal(timers.scheduled.length, 1);
});

test('auth close event (4001) followed by duplicate close event notifies and clears auth once', (t) => {
  const timers = stubTimers(t);
  const origLocalStorage = globalThis.localStorage;
  const removedKeys = [];
  globalThis.localStorage = {
    removeItem(key) {
      removedKeys.push(key);
    },
  };
  t.after(() => {
    globalThis.localStorage = origLocalStorage;
  });

  const h = createHarness({ connected: true });
  h.sys.authToken = 'secret-jwt';
  h.sys.rejoinId = 'prev-client';
  h.sys._retryInterval = 201;

  h.sys._close({ code: 4001 });
  h.sys._close({ code: 4001 });
  h.sys._close(true);

  assert.equal(h.sys.authToken, '');
  assert.equal(h.sys.rejoinId, '');
  assert.equal(h.sys.connected, false);
  assert.equal(h.sys.socketCreated, false);
  assert.deepEqual(removedKeys, ['planetwood_token', 'planetwood_client_id']);
  assert.equal(h.notifications.length, 1);
  assert.deepEqual(timers.cleared, [201]);
  assert.equal(timers.scheduled.length, 0);
});

test('explicit _close(false) skips retry even if _close(true) follows, until _forceConnectionState reconnects', (t) => {
  const timers = stubTimers(t);
  const ws = stubWebSocket(t);
  const h = createHarness({ serverFirstConnection: true, connected: true });

  // Explicit close without retry
  h.sys._close(false);
  // Late close/error event should not override explicit close or schedule retry
  h.sys._close(true);

  assert.equal(h.getCloseCalls(), 1);
  assert.equal(h.getDisconnectCalls(), 1);
  assert.equal(timers.scheduled.length, 0);
  assert.equal(h.sys._closing, true);

  // Explicit reconnect via _forceConnectionState(true) resets _closing
  h.sys._forceConnectionState(true);
  assert.equal(ws.created.length, 1);
  assert.equal(h.sys._closing, false);

  // Subsequent abnormal close schedules a retry exactly once
  h.sys.connected = true;
  h.sys._close(true);
  h.sys._close(true);
  assert.equal(ws.created[0].closeCalls, 1);
  assert.equal(timers.scheduled.length, 1);
});
