import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIENT_PEER_TIMEOUT_MS,
  SERVER_STALE_CLIENT_TIMEOUT_MS,
  STALE_CLIENT_CLEANUP_INTERVAL_MS,
  shouldEvictStaleClient,
} from '../../server/utils/clientTimeout.js';

describe('server stale client timeout configuration', () => {
  it('sets SERVER_STALE_CLIENT_TIMEOUT_MS to 10_000ms with headroom over the 3s client peer timeout', () => {
    assert.equal(CLIENT_PEER_TIMEOUT_MS, 3_000);
    assert.equal(SERVER_STALE_CLIENT_TIMEOUT_MS, 10_000);
    assert.ok(
      SERVER_STALE_CLIENT_TIMEOUT_MS > CLIENT_PEER_TIMEOUT_MS,
      'server timeout must exceed client-side 3s peer timeout'
    );
    assert.ok(
      SERVER_STALE_CLIENT_TIMEOUT_MS >= CLIENT_PEER_TIMEOUT_MS * 2,
      'server timeout should provide at least 2x headroom over client peer timeout'
    );
  });

  it('keeps cleanup scan interval positive and within the stale timeout', () => {
    assert.ok(STALE_CLIENT_CLEANUP_INTERVAL_MS > 0);
    assert.ok(STALE_CLIENT_CLEANUP_INTERVAL_MS <= SERVER_STALE_CLIENT_TIMEOUT_MS);
  });
});

describe('shouldEvictStaleClient', () => {
  const now = 1_700_000_000_000;

  it('keeps a client that has only been quiet for the client-side 3s timeout', () => {
    assert.equal(shouldEvictStaleClient(now - 3_000, now), false);
    assert.equal(shouldEvictStaleClient(now - 3_001, now), false);
    assert.equal(shouldEvictStaleClient(now - 5_000, now), false);
  });

  it('evicts a client once inactivity exceeds SERVER_STALE_CLIENT_TIMEOUT_MS', () => {
    assert.equal(
      shouldEvictStaleClient(now - (SERVER_STALE_CLIENT_TIMEOUT_MS + 1), now),
      true
    );
  });

  it('respects a custom timeoutMs argument', () => {
    assert.equal(shouldEvictStaleClient(now - 4_000, now, 5_000), false);
    assert.equal(shouldEvictStaleClient(now - 5_001, now, 5_000), true);
  });

  it('handles exact boundary timestamps strictly (> timeoutMs)', () => {
    assert.equal(shouldEvictStaleClient(now - 9_999, now), false);
    assert.equal(shouldEvictStaleClient(now - 10_000, now), false);
    assert.equal(shouldEvictStaleClient(now - 10_001, now), true);
  });

  it('keeps fresh clients and clients slightly ahead due to clock skew', () => {
    assert.equal(shouldEvictStaleClient(now, now), false);
    assert.equal(shouldEvictStaleClient(now - 50, now), false);
    assert.equal(shouldEvictStaleClient(now + 2_000, now), false);
  });

  it('evicts clients well past the 10s timeout', () => {
    assert.equal(shouldEvictStaleClient(now - 15_000, now), true);
    assert.equal(shouldEvictStaleClient(now - 60_000, now), true);
    assert.equal(shouldEvictStaleClient(0, now), true);
  });

  it('returns false for missing, null, or non-finite lastSeen values', () => {
    for (const invalidLastSeen of [
      undefined,
      null,
      NaN,
      Infinity,
      -Infinity,
      '',
      String(now - 60_000),
      {},
    ]) {
      assert.equal(
        shouldEvictStaleClient(invalidLastSeen, now),
        false,
        `expected invalid lastSeen ${String(invalidLastSeen)} not to evict`
      );
    }
  });

  it('returns false for invalid now or negative/non-finite timeoutMs', () => {
    assert.equal(shouldEvictStaleClient(now - 60_000, NaN), false);
    assert.equal(shouldEvictStaleClient(now - 60_000, undefined), true);
    assert.equal(shouldEvictStaleClient(now - 60_000, Infinity), false);
    assert.equal(shouldEvictStaleClient(now - 60_000, now, -1), false);
    assert.equal(shouldEvictStaleClient(now - 60_000, now, NaN), false);
    assert.equal(shouldEvictStaleClient(now - 60_000, now, Infinity), false);
  });

  it('supports zero timeoutMs cleanly', () => {
    assert.equal(shouldEvictStaleClient(now, now, 0), false);
    assert.equal(shouldEvictStaleClient(now - 1, now, 0), true);
  });
});
