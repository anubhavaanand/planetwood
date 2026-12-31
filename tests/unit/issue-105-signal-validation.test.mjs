import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateMessage,
  MAX_SIGNAL_DATA_BYTES,
  MAX_SIGNAL_DATA_DEPTH,
} from '../../server/middleware/validate.js';

describe('Issue #105: WebRTC signal.data validation', () => {
  it('accepts a valid small SDP offer signal', () => {
    const result = validateMessage({
      type: 'signal',
      payload: {
        to: 'peer-2',
        data: {
          type: 'offer',
          sdp: {
            type: 'offer',
            sdp: 'v=0\r\no=- 123456 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n',
          },
        },
      },
    });
    assert.equal(result.valid, true);
  });

  it('accepts a valid small ICE candidate signal', () => {
    const result = validateMessage({
      type: 'signal',
      payload: {
        to: 'peer-2',
        data: {
          type: 'candidate',
          candidate: {
            candidate: 'candidate:1 1 UDP 2122252543 192.0.2.1 54400 typ host',
            sdpMid: '0',
            sdpMLineIndex: 0,
            usernameFragment: 'abcd',
          },
        },
      },
    });
    assert.equal(result.valid, true);
  });

  it('rejects oversized signal.data payload (100 KB)', () => {
    const result = validateMessage({
      type: 'signal',
      payload: {
        to: 'peer-2',
        data: {
          type: 'offer',
          sdp: 'x'.repeat(100 * 1024),
        },
      },
    });
    assert.equal(result.valid, false);
    assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
  });

  it('rejects signal.data payload exceeding 16 KiB serialized size', () => {
    const result = validateMessage({
      type: 'signal',
      payload: {
        to: 'peer-2',
        data: {
          type: 'offer',
          sdp: 'a'.repeat(17 * 1024),
        },
      },
    });
    assert.equal(result.valid, false);
    assert.ok(
      result.errors.some((e) => e.includes('.payload.data')),
      `Expected error mentioning .payload.data, got: ${JSON.stringify(result.errors)}`,
    );
  });

  it('accepts signal.data at exact MAX_SIGNAL_DATA_BYTES boundary and rejects +1 byte', () => {
    const overhead = Buffer.byteLength(JSON.stringify({ sdp: '' }), 'utf8');
    const exactData = { sdp: 'a'.repeat(MAX_SIGNAL_DATA_BYTES - overhead) };
    assert.equal(Buffer.byteLength(JSON.stringify(exactData), 'utf8'), MAX_SIGNAL_DATA_BYTES);

    const exactResult = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2', data: exactData },
    });
    assert.equal(exactResult.valid, true);

    const overData = { sdp: 'a'.repeat(MAX_SIGNAL_DATA_BYTES - overhead + 1) };
    assert.equal(Buffer.byteLength(JSON.stringify(overData), 'utf8'), MAX_SIGNAL_DATA_BYTES + 1);

    const overResult = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2', data: overData },
    });
    assert.equal(overResult.valid, false);
    assert.ok(overResult.errors.some((e) => e.includes('maxBytes')));
  });

  it('counts UTF-8 byte length rather than JS string length', () => {
    // Each U+20AC euro sign is 1 UTF-16 code unit but 3 UTF-8 bytes.
    const multiByte = '\u20ac'.repeat(6000);
    assert.ok(multiByte.length < MAX_SIGNAL_DATA_BYTES);
    assert.ok(Buffer.byteLength(JSON.stringify({ sdp: multiByte }), 'utf8') > MAX_SIGNAL_DATA_BYTES);

    const result = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2', data: { sdp: multiByte } },
    });
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.includes('maxBytes')));
  });

  it('counts JSON-escaped characters accurately', () => {
    // Quotes serialize as \" (2 bytes each)
    const quoted = '"'.repeat(9000);
    assert.ok(quoted.length < MAX_SIGNAL_DATA_BYTES);
    assert.ok(Buffer.byteLength(JSON.stringify({ sdp: quoted }), 'utf8') > MAX_SIGNAL_DATA_BYTES);

    const result = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2', data: { sdp: quoted } },
    });
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.includes('maxBytes')));
  });

  it('allows nesting up to MAX_SIGNAL_DATA_DEPTH and rejects deeper objects', () => {
    let atLimit = { leaf: true };
    for (let i = 1; i < MAX_SIGNAL_DATA_DEPTH; i++) {
      atLimit = { child: atLimit };
    }
    assert.equal(
      validateMessage({ type: 'signal', payload: { to: 'peer-2', data: atLimit } }).valid,
      true,
    );

    const tooDeep = { child: atLimit };
    const result = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2', data: tooDeep },
    });
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.includes('maxDepth')));
  });

  it('rejects deeply nested and oversized array payloads inside signal.data', () => {
    const deepArray = { items: [[[[1]]]] };
    const deepResult = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2', data: deepArray },
    });
    assert.equal(deepResult.valid, false);
    assert.ok(deepResult.errors.some((e) => e.includes('maxDepth')));

    const bigArray = { items: new Array(10000).fill('x') };
    const bigResult = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2', data: bigArray },
    });
    assert.equal(bigResult.valid, false);
    assert.ok(bigResult.errors.some((e) => e.includes('maxBytes')));
  });

  it('rejects non-object signal.data values (null, string, number, boolean, array)', () => {
    for (const badData of [null, 'raw-sdp-string', 42, true, ['offer']]) {
      const result = validateMessage({
        type: 'signal',
        payload: { to: 'peer-2', data: badData },
      });
      assert.equal(result.valid, false, `Expected ${JSON.stringify(badData)} to be rejected`);
      assert.ok(
        result.errors.some((e) => e.includes('.payload.data: expected type object')),
        `Unexpected errors for ${JSON.stringify(badData)}: ${JSON.stringify(result.errors)}`,
      );
    }
  });

  it('rejects circular references and unsupported non-JSON values', () => {
    const circular = { type: 'offer' };
    circular.self = circular;
    const circularResult = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2', data: circular },
    });
    assert.equal(circularResult.valid, false);
    assert.ok(circularResult.errors.some((e) => e.includes('circular')));

    const withBigInt = { type: 'offer', seq: 1n };
    const bigIntResult = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2', data: withBigInt },
    });
    assert.equal(bigIntResult.valid, false);
    assert.ok(bigIntResult.errors.some((e) => e.includes('unsupported')));
  });

  it('accepts valid SDP answer, candidate with null sdpMid, and signal without data', () => {
    const answerResult = validateMessage({
      type: 'signal',
      payload: {
        to: 'peer-2',
        data: {
          type: 'answer',
          sdp: {
            type: 'answer',
            sdp: 'v=0\r\no=- 654321 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n',
          },
        },
      },
    });
    assert.equal(answerResult.valid, true);

    const candidateResult = validateMessage({
      type: 'signal',
      payload: {
        to: 'peer-2',
        data: {
          type: 'candidate',
          candidate: {
            candidate: 'candidate:1 1 UDP 2122252543 192.0.2.1 54400 typ host',
            sdpMid: null,
            sdpMLineIndex: 0,
          },
        },
      },
    });
    assert.equal(candidateResult.valid, true);

    const noDataResult = validateMessage({
      type: 'signal',
      payload: { to: 'peer-2' },
    });
    assert.equal(noDataResult.valid, true);
  });
});
