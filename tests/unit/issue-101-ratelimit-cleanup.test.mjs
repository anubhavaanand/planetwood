import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BUCKET_CONFIGS,
  BUCKET_TTL_MS,
  CLEANUP_INTERVAL_MS,
  MAX_BUCKETS,
  checkLimit,
  cleanupBuckets,
  getBucketCount,
  resetBuckets,
} from '../../server/middleware/rateLimit.js';

const RATE_LIMIT_MODULE_PATH = fileURLToPath(
  new URL('../../server/middleware/rateLimit.js', import.meta.url),
);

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

  it('keeps fresh buckets and purges only expired buckets on TTL boundary', () => {
    checkLimit('expired-a', 'chat');
    checkLimit('expired-b', 'chat');

    fakeNow += 1;
    checkLimit('boundary-client', 'chat');

    // Advance to t = BUCKET_TTL_MS so fresh-client is only 1ms old at cleanup time.
    fakeNow += BUCKET_TTL_MS - 1;
    const freshInitial = checkLimit('fresh-client', 'chat');
    assert.equal(freshInitial.remaining, BUCKET_CONFIGS.chat.capacity - 1);

    // At t = BUCKET_TTL_MS + 1: expired-a/b exceed TTL, boundary-client is exact TTL, fresh-client is 1ms old.
    fakeNow += 1;
    const removed = cleanupBuckets();

    assert.equal(removed, 2);
    assert.equal(getBucketCount(), 2);

    // Advance one more millisecond: boundary-client now exceeds TTL, fresh-client stays.
    fakeNow += 1;
    assert.equal(cleanupBuckets(), 1);
    assert.equal(getBucketCount(), 1);

    // fresh-client was preserved with its reduced token count (not reset to capacity - 1).
    const freshAfter = checkLimit('fresh-client', 'chat');
    assert.equal(freshAfter.allowed, true);
    assert.ok(freshAfter.remaining < BUCKET_CONFIGS.chat.capacity - 1);
  });

  it('supports passing an explicit timestamp to cleanupBuckets', () => {
    const start = fakeNow;
    checkLimit('explicit-stale', 'message');
    assert.equal(cleanupBuckets(start + BUCKET_TTL_MS), 0);
    assert.equal(getBucketCount(), 1);
    assert.equal(cleanupBuckets(start + BUCKET_TTL_MS + 1), 1);
    assert.equal(getBucketCount(), 0);
  });

  it('evicts the least-recently-used bucket on burst past cap and preserves refreshed buckets', () => {
    const initialCap = BUCKET_CONFIGS.chat.capacity;

    // client-0 is inserted first, client-1 second.
    const c0First = checkLimit('client-0', 'chat');
    assert.equal(c0First.remaining, initialCap - 1);
    checkLimit('client-1', 'chat');

    for (let i = 2; i < MAX_BUCKETS; i += 1) {
      checkLimit(`client-${i}`, 'chat');
    }
    assert.equal(getBucketCount(), MAX_BUCKETS);

    // Touch client-0 so it becomes the most recently used; client-1 is now oldest.
    const c0Second = checkLimit('client-0', 'chat');
    assert.equal(c0Second.remaining, initialCap - 2);

    // Burst well past MAX_BUCKETS, triggering eviction of client-1 (and earlier unrefreshed keys).
    for (let i = MAX_BUCKETS; i < MAX_BUCKETS + 500; i += 1) {
      checkLimit(`client-${i}`, 'chat');
    }
    assert.equal(getBucketCount(), MAX_BUCKETS);

    // client-0 was refreshed right before the burst, so its state is still preserved.
    const c0AfterBurst = checkLimit('client-0', 'chat');
    assert.equal(c0AfterBurst.remaining, initialCap - 3);

    // client-1 was evicted, so accessing it creates a brand-new full bucket.
    const c1AfterBurst = checkLimit('client-1', 'chat');
    assert.equal(c1AfterBurst.remaining, initialCap - 1);
  });

  it('throws on unknown bucket types', () => {
    assert.throws(() => checkLimit('client-x', 'unknown'), /Unknown rate limit bucket type/);
  });

  it('unrefs the cleanup interval so importing the module does not hang Node exit', () => {
    execFileSync(
      process.execPath,
      ['--input-type=module', '-e', `await import(${JSON.stringify(RATE_LIMIT_MODULE_PATH)});`],
      { timeout: 5000 },
    );
  });
});
