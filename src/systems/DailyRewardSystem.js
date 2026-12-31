// Daily login streak system for Planetwood.
// Tracks last login date and streak count in localStorage (key: 'planetwood.daily').
// Grants escalating coins/XP rewards, with a special item on day 7.
//
// All numerical values are [PLACEHOLDER] until playtested.

const STORAGE_KEY = 'planetwood.daily';
const STORAGE_VERSION = 1;

// Reward per consecutive login day. Day 7 is the streak cap — once reached,
// players can claim day 7 rewards each consecutive day.
// Days 4-6 interpolate between day 3 and day 7.
const DAILY_REWARDS = [
  { day: 1, coins: 25, xp: 10 },
  { day: 2, coins: 50, xp: 20 },
  { day: 3, coins: 100, xp: 40 },
  { day: 4, coins: 150, xp: 60 },
  { day: 5, coins: 200, xp: 80 },
  { day: 6, coins: 300, xp: 90 },
  { day: 7, coins: 500, xp: 100, specialItem: 'daily-streak-badge-7' },
];

const MAX_STREAK = 7;
const MS_PER_DAY = 86_400_000;
const ISO_DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;

function _isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function _toUTCDayKey(value) {
  if (value === null || value === undefined) return null;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;

    const dayMatch = ISO_DAY_KEY_RE.exec(trimmed);
    if (dayMatch) {
      const year = Number(dayMatch[1]);
      const month = Number(dayMatch[2]);
      const day = Number(dayMatch[3]);
      if (!_isValidCalendarDate(year, month, day)) return null;
      return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
    }

    const dtMatch = ISO_DATETIME_RE.exec(trimmed);
    if (!dtMatch) return null;

    const year = Number(dtMatch[1]);
    const month = Number(dtMatch[2]);
    const day = Number(dtMatch[3]);
    if (!_isValidCalendarDate(year, month, day)) return null;

    const parsed = Date.parse(trimmed);
    if (Number.isNaN(parsed)) return null;
    return new Date(parsed).toISOString().slice(0, 10);
  }

  if (typeof value === 'number' && !Number.isFinite(value)) return null;

  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  if (Number.isNaN(time)) return null;
  return date.toISOString().slice(0, 10);
}

function _utcDayKeyToEpochMs(dayKey) {
  const match = ISO_DAY_KEY_RE.exec(dayKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!_isValidCalendarDate(year, month, day)) return null;
  return Date.UTC(year, month - 1, day);
}

function _utcDayDelta(fromKey, toKey) {
  if (fromKey === null || toKey === null) return null;
  const fromMs = _utcDayKeyToEpochMs(fromKey);
  const toMs = _utcDayKeyToEpochMs(toKey);
  if (fromMs === null || toMs === null) return null;
  return (toMs - fromMs) / MS_PER_DAY;
}

function _resolveDayState(lastLoginDate, currentStreak, nowMs) {
  const todayKey = _toUTCDayKey(nowMs);
  const lastKey = _toUTCDayKey(lastLoginDate);
  const dayDelta = _utcDayDelta(lastKey, todayKey);
  const safeStreak =
    typeof currentStreak === 'number' && Number.isFinite(currentStreak) && currentStreak > 0
      ? Math.floor(currentStreak)
      : 0;
  const alreadyClaimed = dayDelta === 0;

  let potentialStreak;
  if (alreadyClaimed) {
    potentialStreak = Math.min(Math.max(safeStreak, 1), MAX_STREAK);
  } else if (dayDelta === 1) {
    potentialStreak = Math.min(safeStreak + 1, MAX_STREAK);
  } else {
    potentialStreak = 1; // missing, invalid, missed day, or clock rollback — reset
  }

  return { todayKey, lastKey, dayDelta, alreadyClaimed, potentialStreak };
}

function _readStorage() {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.version === STORAGE_VERSION) return parsed;
    return null;
  } catch {
    return null;
  }
}

function _writeStorage(state) {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export class DailyRewardSystem {
  constructor() {
    this.lastLoginDate = null; // YYYY-MM-DD of last claim
    this.streak = 0;
    this.ready = false;
  }

  // Deserialize persisted daily-reward state from localStorage.
  load() {
    const state = _readStorage();
    if (state) {
      this.lastLoginDate =
        typeof state.lastLoginDate === 'string' ? _toUTCDayKey(state.lastLoginDate) : null;
      this.streak =
        typeof state.streak === 'number' && Number.isFinite(state.streak) && state.streak >= 0
          ? Math.floor(state.streak)
          : 0;
    } else {
      this.lastLoginDate = null;
      this.streak = 0;
    }
    this.ready = true;
    return { lastLoginDate: this.lastLoginDate, streak: this.streak };
  }

  // Persist streak state to localStorage. Returns false if unavailable.
  save() {
    return _writeStorage({
      version: STORAGE_VERSION,
      lastLoginDate: this.lastLoginDate,
      streak: this.streak,
    });
  }

  /**
   * Check whether a daily reward is available today without mutating state.
   * Compares today's date with the last claim date.
   *
   * Returns { available, streak, potentialStreak, dayReward, reason }
   *   available: true if the player has not claimed today
   *   streak: current stored streak
   *   potentialStreak: streak the player would have if they claim today
   *   dayReward: reward definition for potentialStreak
   *   reason: human-readable explanation
   */
  checkDailyReward() {
    if (!this.ready) this.load();
    const { alreadyClaimed, potentialStreak } = _resolveDayState(
      this.lastLoginDate,
      this.streak,
      Date.now(),
    );

    const dayReward =
      DAILY_REWARDS.find(r => r.day === potentialStreak) || DAILY_REWARDS[MAX_STREAK - 1];

    return {
      available: !alreadyClaimed,
      streak: this.streak,
      potentialStreak,
      dayReward,
      reason: alreadyClaimed
        ? 'Already claimed today'
        : potentialStreak === 1
          ? 'New streak started'
          : `Day ${potentialStreak} streak`,
    };
  }

  /**
   * Grant the daily reward to the progression system, update streak and
   * last-claim date, then persist.
   *
   * Returns { coins, xp, specialItem, streak, day } or null if already claimed.
   */
  claimDailyReward(progressionSys) {
    const { todayKey, alreadyClaimed, potentialStreak } = _resolveDayState(
      this.lastLoginDate,
      this.streak,
      Date.now(),
    );
    if (alreadyClaimed) return null; // already claimed today

    this.streak = potentialStreak;
    this.lastLoginDate = todayKey;
    this.save();

    const reward =
      DAILY_REWARDS.find(r => r.day === this.streak) || DAILY_REWARDS[MAX_STREAK - 1];

    if (progressionSys) {
      if (reward.coins > 0) progressionSys.addCoins(reward.coins);
      if (reward.xp > 0) progressionSys.addXP(reward.xp);
    }

    return {
      coins: reward.coins,
      xp: reward.xp,
      specialItem: reward.specialItem || null,
      streak: this.streak,
      day: this.streak,
    };
  }

  // Get the reward definition for a given streak day without claiming.
  getRewardForDay(day) {
    return (
      DAILY_REWARDS.find(r => r.day === Math.min(day, MAX_STREAK)) ||
      DAILY_REWARDS[MAX_STREAK - 1]
    );
  }

  getStreak() {
    return this.streak;
  }

  getLastLoginDate() {
    return this.lastLoginDate;
  }
}
