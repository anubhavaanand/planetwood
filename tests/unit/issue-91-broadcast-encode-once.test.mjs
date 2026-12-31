import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { encodeOnceAndBroadcast, frameWithId } from '../../server/utils/broadcast.js';

function createMockClient(readyState = 1) {
  const sent = [];
  return {
    ws: {
      readyState,
      send(payload) {
        sent.push(payload);
      },
    },
    sent,
  };
}

describe('encodeOnceAndBroadcast', () => {
  it('calls encodeFn exactly once for multiple open recipients and prefixes each recipient id', () => {
    const sender = createMockClient(1);
    const alice = createMockClient(1);
    const bob = createMockClient(1);
    const carol = createMockClient(1);

    const clients = new Map([
      ['sender', sender],
      ['alice', alice],
      ['bob', bob],
      ['carol', carol],
    ]);

    const payload = new Uint8Array([10, 20, 30, 40]);
    let encodeCalls = 0;
    const sentCount = encodeOnceAndBroadcast(
      clients,
      () => {
        encodeCalls += 1;
        return payload;
      },
      'sender'
    );

    assert.equal(encodeCalls, 1);
    assert.equal(sentCount, 3);
    assert.equal(sender.sent.length, 0);

    const encoder = new TextEncoder();
    for (const [id, client] of [
      ['alice', alice],
      ['bob', bob],
      ['carol', carol],
    ]) {
      assert.equal(client.sent.length, 1);
      const expectedPrefix = encoder.encode(id);
      const frame = client.sent[0];
      assert.ok(frame instanceof Uint8Array);
      assert.deepEqual(frame.slice(0, expectedPrefix.length), expectedPrefix);
      assert.deepEqual(frame.slice(expectedPrefix.length), payload);
    }
  });

  it('skips sender and non-open sockets while encoding only once', () => {
    const sender = createMockClient(1);
    const connecting = createMockClient(0);
    const open = createMockClient(1);
    const closing = createMockClient(2);
    const closed = createMockClient(3);

    const clients = new Map([
      ['sender', sender],
      ['connecting', connecting],
      ['open', open],
      ['closing', closing],
      ['closed', closed],
    ]);

    let encodeCalls = 0;
    const sentCount = encodeOnceAndBroadcast(
      clients,
      () => {
        encodeCalls += 1;
        return new Uint8Array([1, 2, 3]);
      },
      'sender'
    );

    assert.equal(encodeCalls, 1);
    assert.equal(sentCount, 1);
    assert.equal(sender.sent.length, 0);
    assert.equal(connecting.sent.length, 0);
    assert.equal(open.sent.length, 1);
    assert.equal(closing.sent.length, 0);
    assert.equal(closed.sent.length, 0);
  });

  it('skips encoding when there are no eligible recipients', () => {
    let encodeCalls = 0;
    const sentCount = encodeOnceAndBroadcast(
      new Map(),
      () => {
        encodeCalls += 1;
        return new Uint8Array([9]);
      },
      'sender'
    );

    assert.equal(encodeCalls, 0);
    assert.equal(sentCount, 0);
  });
});

describe('encodeOnceAndBroadcast - edge cases', () => {
  it('handles 0 recipients including null or undefined client maps without encoding', () => {
    let encodeCalls = 0;
    const encodeFn = () => {
      encodeCalls += 1;
      return new Uint8Array([1, 2]);
    };

    assert.equal(encodeOnceAndBroadcast(new Map(), encodeFn, 'sender'), 0);
    assert.equal(encodeOnceAndBroadcast(null, encodeFn, 'sender'), 0);
    assert.equal(encodeOnceAndBroadcast(undefined, encodeFn, 'sender'), 0);
    assert.equal(encodeCalls, 0);
  });

  it('skips encoding when only the sender is in the room', () => {
    const sender = createMockClient(1);
    const clients = new Map([['sender', sender]]);

    let encodeCalls = 0;
    const sentCount = encodeOnceAndBroadcast(
      clients,
      () => {
        encodeCalls += 1;
        return new Uint8Array([42]);
      },
      'sender'
    );

    assert.equal(encodeCalls, 0);
    assert.equal(sentCount, 0);
    assert.equal(sender.sent.length, 0);
  });

  it('skips encoding when all non-sender sockets are closed or not open', () => {
    const sender = createMockClient(1);
    const connecting = createMockClient(0);
    const closing = createMockClient(2);
    const closed = createMockClient(3);
    const missingWs = { ws: null };

    const clients = new Map([
      ['sender', sender],
      ['connecting', connecting],
      ['closing', closing],
      ['closed', closed],
      ['missingWs', missingWs],
    ]);

    let encodeCalls = 0;
    const sentCount = encodeOnceAndBroadcast(
      clients,
      () => {
        encodeCalls += 1;
        return new Uint8Array([7, 8]);
      },
      'sender'
    );

    assert.equal(encodeCalls, 0);
    assert.equal(sentCount, 0);
    assert.equal(sender.sent.length, 0);
    assert.equal(connecting.sent.length, 0);
    assert.equal(closing.sent.length, 0);
    assert.equal(closed.sent.length, 0);
  });

  it('handles mixed open and closed sockets and delivers only to open non-senders', () => {
    const clients = new Map();
    const expectedIds = [];
    for (let i = 0; i < 10; i += 1) {
      const id = `player-${i}`;
      const readyState = i % 2 === 0 ? 1 : 3;
      clients.set(id, createMockClient(readyState));
      if (id !== 'player-0' && readyState === 1) {
        expectedIds.push(id);
      }
    }

    const payload = new Uint8Array([100, 101, 102]);
    let encodeCalls = 0;
    const sentCount = encodeOnceAndBroadcast(
      clients,
      () => {
        encodeCalls += 1;
        return payload;
      },
      'player-0'
    );

    assert.equal(encodeCalls, 1);
    assert.equal(sentCount, expectedIds.length);
    for (const [id, client] of clients) {
      if (expectedIds.includes(id)) {
        assert.equal(client.sent.length, 1);
        assert.deepEqual(client.sent[0], frameWithId(id, payload));
      } else {
        assert.equal(client.sent.length, 0);
      }
    }
  });

  it('encodes exactly once for 50 open recipients', () => {
    const clients = new Map([['sender', createMockClient(1)]]);
    for (let i = 0; i < 50; i += 1) {
      clients.set(`recipient-${i}`, createMockClient(1));
    }

    const payload = new Uint8Array([1, 3, 3, 7, 42]);
    let encodeCalls = 0;
    const sentCount = encodeOnceAndBroadcast(
      clients,
      () => {
        encodeCalls += 1;
        return payload;
      },
      'sender'
    );

    assert.equal(encodeCalls, 1);
    assert.equal(sentCount, 50);
    assert.equal(clients.get('sender').sent.length, 0);

    for (let i = 0; i < 50; i += 1) {
      const id = `recipient-${i}`;
      const client = clients.get(id);
      assert.equal(client.sent.length, 1);
      assert.deepEqual(client.sent[0], frameWithId(id, payload));
    }
  });

  it('sends nothing when encodeFn returns null or undefined', () => {
    const clients = new Map([
      ['sender', createMockClient(1)],
      ['a', createMockClient(1)],
      ['b', createMockClient(1)],
    ]);

    assert.equal(encodeOnceAndBroadcast(clients, () => null, 'sender'), 0);
    assert.equal(encodeOnceAndBroadcast(clients, () => undefined, 'sender'), 0);
    assert.equal(clients.get('a').sent.length, 0);
    assert.equal(clients.get('b').sent.length, 0);
  });

  it('frameWithId encodes multi-byte UTF-8 ids and empty payloads accurately', () => {
    const id = 'user-π';
    const expectedPrefix = new TextEncoder().encode(id);
    const frame = frameWithId(id, new Uint8Array([]));
    assert.deepEqual(frame, expectedPrefix);
  });
});
