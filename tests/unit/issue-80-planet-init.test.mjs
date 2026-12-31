import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mainJsPath = path.resolve(__dirname, '../../src/main.js');
const planetSystemPath = path.resolve(__dirname, '../../src/systems/PlanetSystem.js');
const mainSource = fs.readFileSync(mainJsPath, 'utf8');
const planetSystemSource = fs.readFileSync(planetSystemPath, 'utf8');

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

function extractFunctionBody(source, fnHeaderRegex) {
  const match = source.match(fnHeaderRegex);
  assert.ok(match, `Expected function matching ${fnHeaderRegex} to exist in src/main.js`);

  const braceStart = source.indexOf('{', match.index);
  assert.notEqual(braceStart, -1, `Expected opening brace for ${fnHeaderRegex}`);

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
  throw new Error(`Unclosed function body for ${fnHeaderRegex}`);
}

function extractBlockAfter(source, startIndex) {
  const braceStart = source.indexOf('{', startIndex);
  assert.notEqual(braceStart, -1, 'Expected opening brace for block');

  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return { body: source.slice(braceStart + 1, i), endIndex: i };
      }
    }
  }
  throw new Error('Unclosed block');
}

const mainCode = stripComments(mainSource);
const initCoreCode = stripComments(extractFunctionBody(mainSource, /\basync\s+function\s+initCore\s*\(/));
const animateCode = stripComments(extractFunctionBody(mainSource, /\bfunction\s+animate\s*\(/));
const planetSystemCode = stripComments(planetSystemSource);

test('PlanetSystem defines an async init() method', () => {
  assert.match(
    planetSystemCode,
    /\basync\s+init\s*\(\s*\)\s*\{/,
    'Expected PlanetSystem to define async init()'
  );
});

test('planetSysReady starts as false at module scope', () => {
  assert.match(
    mainCode,
    /\blet\s+planetSysReady\s*=\s*false\s*;/,
    'Expected planetSysReady to be initialized to false'
  );
});

test('initCore awaits planetSys.init() before setting planetSysReady = true', () => {
  const initCallIdx = initCoreCode.search(/\bawait\s+planetSys\.init\s*\(\s*\)/);
  const readyTrueIdx = initCoreCode.search(/\bplanetSysReady\s*=\s*true\b/);

  assert.notEqual(initCallIdx, -1, 'Expected await planetSys.init() inside initCore()');
  assert.notEqual(readyTrueIdx, -1, 'Expected planetSysReady = true inside initCore()');
  assert.ok(
    initCallIdx < readyTrueIdx,
    'await planetSys.init() must run before planetSysReady = true'
  );
});

test('initCore assigns planetSysReady = true only inside a guarded try/catch around planetSys.init()', () => {
  const readyAssignments = [...initCoreCode.matchAll(/\bplanetSysReady\s*=\s*true\b/g)];
  assert.equal(
    readyAssignments.length,
    1,
    `Expected exactly 1 planetSysReady = true assignment in initCore, found ${readyAssignments.length}`
  );

  const tryMatches = [...initCoreCode.matchAll(/\btry\s*\{/g)];
  const guardedTry = tryMatches.find((m) => {
    const { body, endIndex } = extractBlockAfter(initCoreCode, m.index);
    const hasInit = /\bawait\s+planetSys\.init\s*\(\s*\)/.test(body);
    const hasReadyTrue = /\bplanetSysReady\s*=\s*true\b/.test(body);
    const afterTry = initCoreCode.slice(endIndex + 1);
    const hasCatch = /^\s*catch\b/.test(afterTry);
    return hasInit && hasReadyTrue && hasCatch;
  });

  assert.ok(
    guardedTry,
    'Expected await planetSys.init() and planetSysReady = true to be inside the same try { ... } catch block'
  );

  const { body: tryBody, endIndex } = extractBlockAfter(initCoreCode, guardedTry.index);
  assert.ok(
    tryBody.search(/\bawait\s+planetSys\.init\s*\(\s*\)/) <
      tryBody.search(/\bplanetSysReady\s*=\s*true\b/),
    'Inside the try block, await planetSys.init() must precede planetSysReady = true'
  );

  const catchStart = initCoreCode.indexOf('catch', endIndex + 1);
  assert.notEqual(catchStart, -1, 'Expected catch block after try block');
  const { body: catchBody } = extractBlockAfter(initCoreCode, catchStart);
  assert.doesNotMatch(
    catchBody,
    /\bplanetSysReady\s*=\s*true\b/,
    'catch block must never mark planetSysReady = true'
  );
  assert.ok(
    /\bplanetSysReady\s*=\s*false\b/.test(catchBody) || !/\bplanetSysReady\s*=/.test(catchBody),
    'catch block must leave planetSysReady as false'
  );
});

test('animate() guards planetSys.update() behind planetSysReady', () => {
  assert.match(
    animateCode,
    /\bif\s*\(\s*planetSysReady\s*\)\s*planetSys\.update\s*\(/,
    'Expected animate() to check planetSysReady before calling planetSys.update()'
  );
});
