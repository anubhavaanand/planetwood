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
