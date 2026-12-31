import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mainJsPath = path.resolve(__dirname, '../../src/main.js');
const mainSource = fs.readFileSync(mainJsPath, 'utf8');

function extractConstDeclaration(source, name) {
  const match = source.match(new RegExp(`const\\s+${name}\\s*=\\s*[^;]+;`));
  assert.ok(match, `Expected constant ${name} to be declared in src/main.js`);
  return match[0];
}

function extractFunctionSource(source, fnName) {
  const marker = `function ${fnName}(`;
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
        return source.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unclosed function body for ${fnName}`);
}

function loadPlanetHysteresis() {
  const enterDecl = extractConstDeclaration(mainSource, 'ENTER_PLANET_Z');
  const exitDecl = extractConstDeclaration(mainSource, 'EXIT_PLANET_Z');
  const helperSrc = extractFunctionSource(mainSource, 'shouldBeInPlanetScene');

  const script = new vm.Script(
    `${enterDecl}\n${exitDecl}\n${helperSrc}\n({ ENTER_PLANET_Z, EXIT_PLANET_Z, shouldBeInPlanetScene });`,
    { filename: mainJsPath }
  );
  return script.runInNewContext({});
}

test('defines distinct ENTER_PLANET_Z (160) and EXIT_PLANET_Z (150) thresholds', () => {
  const { ENTER_PLANET_Z, EXIT_PLANET_Z } = loadPlanetHysteresis();
  assert.equal(ENTER_PLANET_Z, 160);
  assert.equal(EXIT_PLANET_Z, 150);
  assert.ok(EXIT_PLANET_Z < ENTER_PLANET_Z, 'Exit threshold must be strictly below enter threshold');
});

test('stays in street scene inside the hysteresis band [150, 160]', () => {
  const { shouldBeInPlanetScene } = loadPlanetHysteresis();
  for (const z of [100, 149, 150, 155, 159.9, 160]) {
    assert.equal(
      shouldBeInPlanetScene(false, z),
      false,
      `Expected street scene to stay active at z=${z}`
    );
  }
});

test('enters planet scene only when crossing above ENTER_PLANET_Z (160)', () => {
  const { shouldBeInPlanetScene } = loadPlanetHysteresis();
  assert.equal(shouldBeInPlanetScene(false, 160.01), true);
  assert.equal(shouldBeInPlanetScene(false, 161), true);
  assert.equal(shouldBeInPlanetScene(false, 200), true);
});

test('stays in planet scene inside the hysteresis band [150, 160]', () => {
  const { shouldBeInPlanetScene } = loadPlanetHysteresis();
  for (const z of [200, 161, 160, 155, 150.1, 150]) {
    assert.equal(
      shouldBeInPlanetScene(true, z),
      true,
      `Expected planet scene to stay active at z=${z}`
    );
  }
});

test('exits planet scene only when crossing below EXIT_PLANET_Z (150)', () => {
  const { shouldBeInPlanetScene } = loadPlanetHysteresis();
  assert.equal(shouldBeInPlanetScene(true, 149.99), false);
  assert.equal(shouldBeInPlanetScene(true, 149), false);
  assert.equal(shouldBeInPlanetScene(true, 0), false);
});

test('prevents rapid toggling when oscillating between 158 and 161', () => {
  const { shouldBeInPlanetScene } = loadPlanetHysteresis();
  const pathZ = [158, 161, 158, 161, 159, 160, 158, 161, 158];
  let inPlanet = false;
  let transitions = 0;

  for (const z of pathZ) {
    const next = shouldBeInPlanetScene(inPlanet, z);
    if (next !== inPlanet) transitions += 1;
    inPlanet = next;
  }

  assert.equal(inPlanet, true, 'Player should remain on planet after crossing 161');
  assert.equal(transitions, 1, 'Expected only one transition into planet scene');
});

test('handles exact boundary values 150 and 160 deterministically', () => {
  const { shouldBeInPlanetScene, ENTER_PLANET_Z, EXIT_PLANET_Z } = loadPlanetHysteresis();
  // On street: exact 150 and exact 160 both remain on street (enter requires strictly > 160).
  assert.equal(shouldBeInPlanetScene(false, EXIT_PLANET_Z), false);
  assert.equal(shouldBeInPlanetScene(false, ENTER_PLANET_Z), false);
  // On planet: exact 150 and exact 160 both remain on planet (exit requires strictly < 150).
  assert.equal(shouldBeInPlanetScene(true, EXIT_PLANET_Z), true);
  assert.equal(shouldBeInPlanetScene(true, ENTER_PLANET_Z), true);
});

test('preserves current scene state for NaN, undefined, and non-finite z values', () => {
  const { shouldBeInPlanetScene } = loadPlanetHysteresis();
  const invalidValues = [NaN, undefined, null, Infinity, -Infinity, '161'];

  for (const value of invalidValues) {
    assert.equal(
      shouldBeInPlanetScene(false, value),
      false,
      `Expected street state preserved for z=${String(value)}`
    );
    assert.equal(
      shouldBeInPlanetScene(true, value),
      true,
      `Expected planet state preserved for z=${String(value)}`
    );
  }
});

test('animate loop delegates transition check to shouldBeInPlanetScene', () => {
  assert.match(
    mainSource,
    /const\s+nextInPlanetScene\s*=\s*shouldBeInPlanetScene\(\s*inPlanetScene\s*,\s*playerZ\s*\);/
  );
  assert.doesNotMatch(mainSource, /playerZ\s*>\s*160|playerZ\s*<=\s*160/);
});
