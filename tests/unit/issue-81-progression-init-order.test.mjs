import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      return {
        url: 'data:text/javascript,export class MeshStandardMaterial {} export class Group {}',
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { ProgressionSystem } = await import('../../src/systems/ProgressionSystem.js');
const { AvatarCustomizationSystem } = await import('../../src/systems/AvatarCustomizationSystem.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mainJsPath = path.resolve(__dirname, '../../src/main.js');
const progressionJsPath = path.resolve(__dirname, '../../src/systems/ProgressionSystem.js');
const avatarCustomJsPath = path.resolve(__dirname, '../../src/systems/AvatarCustomizationSystem.js');
const mainSource = fs.readFileSync(mainJsPath, 'utf8');
const progressionSource = fs.readFileSync(progressionJsPath, 'utf8');
const avatarCustomSource = fs.readFileSync(avatarCustomJsPath, 'utf8');

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

function extractFunctionBody(source, fnName) {
  const marker = `async function ${fnName}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `Expected ${marker} to exist in src/main.js`);

  const braceStart = source.indexOf('{', start);
  assert.notEqual(braceStart, -1, `Expected opening brace for ${fnName}`);

  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(braceStart + 1, i);
      }
    }
  }
  throw new Error(`Unclosed function body for ${fnName}`);
}

function findAllIndices(source, regex) {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const re = new RegExp(regex.source, flags);
  const indices = [];
  let match;
  while ((match = re.exec(source)) !== null) {
    indices.push(match.index);
  }
  return indices;
}

const initCoreCode = stripComments(extractFunctionBody(mainSource, 'initCore'));

test('initCore constructs progressionSys exactly once', () => {
  const matches = findAllIndices(initCoreCode, /\bprogressionSys\s*=\s*new\s+ProgressionSystem\s*\(\s*\)/);
  assert.equal(
    matches.length,
    1,
    `Expected exactly 1 progressionSys instantiation in initCore, found ${matches.length}`
  );
});

test('initCore loads progressionSys exactly once', () => {
  const matches = findAllIndices(initCoreCode, /\bprogressionSys\.load\s*\(\s*\)/);
  assert.equal(
    matches.length,
    1,
    `Expected exactly 1 progressionSys.load() call in initCore, found ${matches.length}`
  );
});

test('progressionSys is created and loaded before avatarCustomization is created, linked, and loaded', () => {
  const createIdx = initCoreCode.search(/\bprogressionSys\s*=\s*new\s+ProgressionSystem\s*\(\s*\)/);
  const loadProgIdx = initCoreCode.search(/\bprogressionSys\.load\s*\(\s*\)/);
  const createAvatarIdx = initCoreCode.search(/\bavatarCustomization\s*=\s*new\s+AvatarCustomizationSystem\s*\(/);
  const assignIdx = initCoreCode.search(/\bavatarCustomization\.progressionSys\s*=\s*progressionSys\b/);
  const loadAvatarIdx = initCoreCode.search(/\bawait\s+avatarCustomization\.load\s*\(\s*\)/);

  assert.notEqual(createIdx, -1, 'Expected progressionSys = new ProgressionSystem()');
  assert.notEqual(loadProgIdx, -1, 'Expected progressionSys.load()');
  assert.notEqual(createAvatarIdx, -1, 'Expected avatarCustomization = new AvatarCustomizationSystem(...)');
  assert.notEqual(assignIdx, -1, 'Expected avatarCustomization.progressionSys = progressionSys');
  assert.notEqual(loadAvatarIdx, -1, 'Expected await avatarCustomization.load()');

  assert.ok(createIdx < loadProgIdx, 'progressionSys must be constructed before progressionSys.load()');
  assert.ok(loadProgIdx < createAvatarIdx, 'progressionSys must be loaded before creating avatarCustomization');
  assert.ok(createAvatarIdx < assignIdx, 'avatarCustomization must be created before assigning progressionSys');
  assert.ok(assignIdx < loadAvatarIdx, 'avatarCustomization.progressionSys must be assigned before avatarCustomization.load()');
});

test('progressionSys is created and loaded outside (before) the if (avatarBones) guard', () => {
  const createIdx = initCoreCode.search(/\bprogressionSys\s*=\s*new\s+ProgressionSystem\s*\(\s*\)/);
  const loadProgIdx = initCoreCode.search(/\bprogressionSys\.load\s*\(\s*\)/);
  const avatarBonesGuardIdx = initCoreCode.search(/\bif\s*\(\s*avatarBones\s*\)/);

  assert.notEqual(avatarBonesGuardIdx, -1, 'Expected if (avatarBones) guard to remain intact');
  assert.ok(
    createIdx < avatarBonesGuardIdx,
    'progressionSys must be constructed before the if (avatarBones) guard'
  );
  assert.ok(
    loadProgIdx < avatarBonesGuardIdx,
    'progressionSys.load() must run before the if (avatarBones) guard'
  );
});

function createMockLocalStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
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
  };
}

function createMockAvatar() {
  const bone = (name) => ({ name, add() {} });
  return {
    skeleton: {
      bones: [bone('bone_0'), bone('bone_5'), bone('bone_17'), bone('bone_21')],
    },
    group: {
      add() {},
      remove() {},
    },
  };
}

test('no progressionSys reassignment occurs between linking and avatarCustomization.load()', () => {
  const assignIdx = initCoreCode.search(/\bavatarCustomization\.progressionSys\s*=\s*progressionSys\b/);
  const loadAvatarIdx = initCoreCode.search(/\bawait\s+avatarCustomization\.load\s*\(\s*\)/);
  assert.ok(assignIdx !== -1 && loadAvatarIdx !== -1 && assignIdx < loadAvatarIdx);

  const between = initCoreCode.slice(assignIdx + 'avatarCustomization.progressionSys = progressionSys'.length, loadAvatarIdx);
  assert.equal(
    /\bprogressionSys\s*=/.test(between),
    false,
    'progressionSys must not be reassigned between linking and avatarCustomization.load()'
  );
  assert.equal(
    /\bavatarCustomization\.progressionSys\s*=/.test(between),
    false,
    'avatarCustomization.progressionSys must not be overwritten before load() runs'
  );
});

test('downstream consumers run strictly after progressionSys is created and loaded', () => {
  const loadProgIdx = initCoreCode.search(/\bprogressionSys\.load\s*\(\s*\)/);
  const questIdx = initCoreCode.search(/\bquestSys\s*=\s*new\s+QuestSystem\s*\(\s*questUI\s*,\s*progressionSys\s*\)/);
  const dailyIdx = initCoreCode.search(/\bui\.bindDailyReward\s*\(\s*dailyRewardSys\s*,\s*progressionSys\s*\)/);
  const shopIdx = initCoreCode.search(/\bui\.bindShop\s*\(\s*progressionSys\s*,\s*avatarCustomization\s*\)/);

  assert.ok(loadProgIdx !== -1, 'Expected progressionSys.load()');
  assert.ok(questIdx > loadProgIdx, 'questSys must be created after progressionSys.load()');
  assert.ok(dailyIdx > loadProgIdx, 'ui.bindDailyReward must run after progressionSys.load()');
  assert.ok(shopIdx > loadProgIdx, 'ui.bindShop must run after progressionSys.load()');
});

test('no circular dependency or reference exists between ProgressionSystem and AvatarCustomizationSystem', () => {
  const progCode = stripComments(progressionSource);
  const avatarCode = stripComments(avatarCustomSource);

  assert.equal(
    /\bAvatarCustomizationSystem\b/.test(progCode),
    false,
    'ProgressionSystem.js must not reference AvatarCustomizationSystem'
  );
  assert.equal(
    /import\s+.*ProgressionSystem/.test(avatarCode),
    false,
    'AvatarCustomizationSystem.js must not import ProgressionSystem'
  );

  const prog = new ProgressionSystem();
  const custom = new AvatarCustomizationSystem(createMockAvatar(), {}, {}, {});
  custom.progressionSys = prog;
  assert.equal(
    Object.values(prog).includes(custom),
    false,
    'ProgressionSystem instance must not hold a back-reference to AvatarCustomizationSystem'
  );
});

test('avatarCustomization.progressionSys is non-undefined and applies loaded reputation during load()', async (t) => {
  const origLocalStorage = globalThis.localStorage;
  t.after(() => {
    globalThis.localStorage = origLocalStorage;
  });

  globalThis.localStorage = createMockLocalStorage({
    'planetwood.progression': JSON.stringify({
      version: 1,
      reputation: { baker: 25 },
      level: 2,
      xp: 10,
      xpToNext: 100,
      coins: 50,
      stardust: 0,
      prestigeLevel: 0,
    }),
    'planetwood.avatar': JSON.stringify({
      equipped: { hair: 'hair1', bottom: 'bottom1', shoes: 'shoes1' },
      purchased: ['hair1', 'bottom1', 'shoes1'],
    }),
  });

  const progressionSys = new ProgressionSystem();
  progressionSys.load();

  const avatarCustomization = new AvatarCustomizationSystem(createMockAvatar(), {}, {}, {});
  avatarCustomization.progressionSys = progressionSys;

  const rejectedSlots = [];
  avatarCustomization.onSlotLockRejected = (slot, req) => {
    rejectedSlots.push({ slot, minTier: req.minTier });
  };

  let seenProgressionDuringLoad;
  const origEquip = avatarCustomization.equip.bind(avatarCustomization);
  avatarCustomization.equip = async (slot, id) => {
    seenProgressionDuringLoad = avatarCustomization.progressionSys;
    return origEquip(slot, id);
  };
  avatarCustomization._loadAccessoryMesh = async () => ({
    name: '',
    frustumCulled: false,
    traverse() {},
  });

  await avatarCustomization.load();

  assert.notEqual(seenProgressionDuringLoad, undefined, 'progressionSys must not be undefined during load()');
  assert.equal(seenProgressionDuringLoad, progressionSys, 'load() must see the loaded progressionSys instance');
  assert.equal(avatarCustomization.isSlotUnlocked('hair'), true);
  assert.equal(avatarCustomization.isSlotUnlocked('top'), true);
  assert.equal(avatarCustomization.isSlotUnlocked('bottom'), true);
  assert.equal(avatarCustomization.isSlotUnlocked('shoes'), false);
  assert.deepEqual(rejectedSlots, [{ slot: 'shoes', minTier: 'Confidant' }]);
});

test('missing progressionSys during load() rejects even free hair slot (regression guard)', async (t) => {
  const origLocalStorage = globalThis.localStorage;
  t.after(() => {
    globalThis.localStorage = origLocalStorage;
  });

  globalThis.localStorage = createMockLocalStorage({
    'planetwood.avatar': JSON.stringify({
      equipped: { hair: 'hair1' },
      purchased: ['hair1'],
    }),
  });

  const avatarCustomization = new AvatarCustomizationSystem(createMockAvatar(), {}, {}, {});
  avatarCustomization.progressionSys = undefined;

  const rejectedSlots = [];
  avatarCustomization.onSlotLockRejected = (slot) => {
    rejectedSlots.push(slot);
  };

  await avatarCustomization.load();

  assert.equal(avatarCustomization.isSlotUnlocked('hair'), false);
  assert.deepEqual(rejectedSlots, ['hair']);
});
