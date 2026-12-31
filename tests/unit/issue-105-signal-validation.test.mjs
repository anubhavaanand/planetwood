import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateMessage } from '../../server/middleware/validate.js';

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
});
