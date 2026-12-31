import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DailyRewardSystem } from '../../src/systems/DailyRewardSystem.js';

const STORAGE_KEY = 'planetwood.daily';
const STORAGE_VERSION = 1;

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

function createProgressionSpy() {
  return {
    coins: 0,
    xp: 0,
    addCoins(amount) {
      this.coins += amount;
    },
    addXP(amount) {
      this.xp += amount;
    },
  };
}

function seedStorage(lastLoginDate, streak) {
  globalThis.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: STORAGE_VERSION,
      lastLoginDate,
      streak,
    }),
  );
}

describe('DailyRewardSystem UTC day boundaries (#98)', () => {
  let originalLocalStorage;

  beforeEach(() => {
    originalLocalStorage = globalThis.localStorage;
    globalThis.localStorage = createMemoryStorage();
  });

  afterEach(() => {
    if (originalLocalStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = originalLocalStorage;
    }
  });

  it('increments streak across consecutive UTC days and caps at day 7', (t) => {
    const startMs = Date.parse('2026-06-10T12:00:00Z');
    t.mock.timers.enable({ apis: ['Date'], now: startMs });

    const sys = new DailyRewardSystem();
    const prog = createProgressionSpy();

    for (let day = 1; day <= 8; day++) {
      const check = sys.checkDailyReward();
      assert.equal(check.available, true, `day ${day} should be claimable`);
      assert.equal(check.potentialStreak, Math.min(day, 7));

      const reward = sys.claimDailyReward(prog);
      assert.ok(reward, `day ${day} claim should return reward`);
      assert.equal(reward.streak, Math.min(day, 7));
      assert.equal(reward.day, Math.min(day, 7));
      assert.equal(
        sys.getLastLoginDate(),
        new Date(startMs + (day - 1) * 86_400_000).toISOString().slice(0, 10),
      );

      if (day >= 7) {
        assert.equal(reward.specialItem, 'daily-streak-badge-7');
      }

      if (day < 8) {
        t.mock.timers.setTime(startMs + day * 86_400_000);
      }
    }

    assert.equal(sys.getStreak(), 7);
    assert.ok(prog.coins > 0);
    assert.ok(prog.xp > 0);
  });

  it('prevents double-claiming on the same UTC day', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-06-15T00:05:00Z') });

    const sys = new DailyRewardSystem();
    const prog = createProgressionSpy();

    const first = sys.claimDailyReward(prog);
    assert.ok(first);
    assert.equal(first.streak, 1);
    const coinsAfterFirst = prog.coins;
    const xpAfterFirst = prog.xp;

    t.mock.timers.setTime(Date.parse('2026-06-15T23:55:00Z'));

    const check = sys.checkDailyReward();
    assert.equal(check.available, false);
    assert.equal(check.reason, 'Already claimed today');
    assert.equal(check.streak, 1);

    const second = sys.claimDailyReward(prog);
    assert.equal(second, null);
    assert.equal(prog.coins, coinsAfterFirst);
    assert.equal(prog.xp, xpAfterFirst);
  });

  it('resets streak to 1 after missing one or more UTC days', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-06-10T10:00:00Z') });

    seedStorage('2026-06-08', 5); // Missed 2026-06-09

    const sys = new DailyRewardSystem();
    const prog = createProgressionSpy();

    const check = sys.checkDailyReward();
    assert.equal(check.available, true);
    assert.equal(check.streak, 5);
    assert.equal(check.potentialStreak, 1);
    assert.equal(check.reason, 'New streak started');

    const reward = sys.claimDailyReward(prog);
    assert.ok(reward);
    assert.equal(reward.streak, 1);
    assert.equal(reward.day, 1);
    assert.equal(sys.getLastLoginDate(), '2026-06-10');
  });

  it('handles US spring-forward DST boundary without double-claim or false block', (t) => {
    // 2026-03-08: US clocks spring forward from 01:59 EST (06:59Z) to 03:00 EDT (07:00Z)
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-08T06:30:00Z') });

    const sys = new DailyRewardSystem();
    const prog = createProgressionSpy();

    const first = sys.claimDailyReward(prog);
    assert.ok(first);
    assert.equal(sys.getLastLoginDate(), '2026-03-08');

    // After spring-forward, still same UTC day 2026-03-08
    t.mock.timers.setTime(Date.parse('2026-03-08T08:30:00Z'));
    assert.equal(sys.checkDailyReward().available, false);
    assert.equal(sys.claimDailyReward(prog), null);

    // 2026-03-09T03:59:59Z is still 23:59:59 EDT on March 8, but next UTC day 2026-03-09
    t.mock.timers.setTime(Date.parse('2026-03-09T03:59:59Z'));
    const nextCheck = sys.checkDailyReward();
    assert.equal(nextCheck.available, true);
    assert.equal(nextCheck.potentialStreak, 2);

    const second = sys.claimDailyReward(prog);
    assert.ok(second);
    assert.equal(second.streak, 2);
    assert.equal(sys.getLastLoginDate(), '2026-03-09');
  });

  it('handles US fall-back DST boundary using UTC day keys', (t) => {
    // 2026-11-01: US clocks fall back from 01:59 EDT (05:59Z) to 01:00 EST (06:00Z)
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-01T05:30:00Z') });

    const sys = new DailyRewardSystem();
    const prog = createProgressionSpy();

    const first = sys.claimDailyReward(prog);
    assert.ok(first);
    assert.equal(sys.getLastLoginDate(), '2026-11-01');

    // Repeated local 01:30 hour after fall-back is still UTC 2026-11-01
    t.mock.timers.setTime(Date.parse('2026-11-01T06:30:00Z'));
    assert.equal(sys.checkDailyReward().available, false);
    assert.equal(sys.claimDailyReward(prog), null);
  });

  it('normalizes timezone-offset ISO timestamps stored in localStorage to UTC day keys', (t) => {
    // 2026-03-08T23:30:00-05:00 equals 2026-03-09T04:30:00Z -> UTC day 2026-03-09
    seedStorage('2026-03-08T23:30:00-05:00', 3);
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-09T05:30:00Z') });

    const sys = new DailyRewardSystem();
    const prog = createProgressionSpy();

    // Same UTC day 2026-03-09 -> must block double-claim
    const sameDayCheck = sys.checkDailyReward();
    assert.equal(sameDayCheck.available, false);
    assert.equal(sameDayCheck.reason, 'Already claimed today');
    assert.equal(sys.claimDailyReward(prog), null);

    // Next UTC day 2026-03-10 -> consecutive day claim
    t.mock.timers.setTime(Date.parse('2026-03-10T00:01:00Z'));
    const nextDayCheck = sys.checkDailyReward();
    assert.equal(nextDayCheck.available, true);
    assert.equal(nextDayCheck.potentialStreak, 4);
  });
});
