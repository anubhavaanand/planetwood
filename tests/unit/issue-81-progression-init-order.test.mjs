import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mainJsPath = path.resolve(__dirname, '../../src/main.js');
const mainSource = fs.readFileSync(mainJsPath, 'utf8');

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
