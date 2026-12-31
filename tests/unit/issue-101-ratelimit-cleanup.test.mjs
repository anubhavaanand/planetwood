import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  BUCKET_TTL_MS,
  CLEANUP_INTERVAL_MS,
  MAX_BUCKETS,
  checkLimit,
  cleanupBuckets,
  getBucketCount,
  resetBuckets,
} from '../../server/middleware/rateLimit.js';

describe('rateLimit cleanup and bucket cap (issue #101)', () => {
  const realDateNow = Date.now;
  let fakeNow;

  beforeEach(() => {
    fakeNow = 1_700_000_000_000;
    Date.now = () => fakeNow;
    resetBuckets();
  });

  afterEach(() => {
    Date.now = realDateNow;
    resetBuckets();
  });

  it('uses a shorter bucket TTL and aligned cleanup interval', () => {
    assert.equal(CLEANUP_INTERVAL_MS, 60 * 1000);
    assert.equal(BUCKET_TTL_MS, 5 * 60 * 1000);
    assert.ok(CLEANUP_INTERVAL_MS <= BUCKET_TTL_MS);
  });

  it('evicts stale buckets older than BUCKET_TTL_MS during cleanup', () => {
    checkLimit('stale-client-1', 'chat');
    checkLimit('stale-client-2', 'connection');
    assert.equal(getBucketCount(), 2);

    fakeNow += BUCKET_TTL_MS + 1;
    const removed = cleanupBuckets();

    assert.equal(removed, 2);
    assert.equal(getBucketCount(), 0);
  });

  it('enforces a hard MAX_BUCKETS cap when many unique keys arrive', () => {
    assert.ok(Number.isInteger(MAX_BUCKETS) && MAX_BUCKETS > 0);

    for (let i = 0; i < MAX_BUCKETS + 25; i += 1) {
      checkLimit(`client-${i}`, 'message');
    }

    assert.equal(getBucketCount(), MAX_BUCKETS);
  });
});
