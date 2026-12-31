import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { encodeOnceAndBroadcast } from '../../server/utils/broadcast.js';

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
