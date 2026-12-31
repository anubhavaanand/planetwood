import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Stub `three` when node_modules is not installed in sparse checkouts.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      try {
        return nextResolve(specifier, context);
      } catch {
        return {
          url: 'data:text/javascript,export class Vector3 { copy() { return this; } }; export class Quaternion { copy() { return this; } }; export class Group { constructor() { this.position = { copy() {} }; this.quaternion = { copy() {} }; } add() {} remove() {} }; export class BoxGeometry {}; export class MeshStandardMaterial {}; export class SkinnedMesh { bind() {} }; export class AnimationMixer { clipAction() { return { reset() { return this; }, setEffectiveWeight() { return this; }, play() {} }; } update() {} };',
          shortCircuit: true,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { NPCSystem } = await import('../../src/systems/NPCSystem.js');

function captureWarnings(fn) {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const result = fn();
    return { result, warnings };
  } finally {
    console.warn = origWarn;
  }
}

function createNPCSystem() {
  return new NPCSystem(null, null, null, null);
}

test('_npcNameToType maps known glTF NPC node names without warning', () => {
  const system = createNPCSystem();
  const { warnings } = captureWarnings(() => {
    assert.equal(system._npcNameToType('NPC_office_worker'), 'office-worker');
    assert.equal(system._npcNameToType('NPC_office_worker2'), 'office-worker');
    assert.equal(system._npcNameToType('NPC_flower_lady'), 'young-lady');
    assert.equal(system._npcNameToType('NPC_factory_a'), 'factory-worker-a');
    assert.equal(system._npcNameToType('NPC_boss'), 'boss');
    assert.equal(system._npcNameToType('NPC_alien'), 'alien');
  });

  assert.equal(warnings.length, 0);
});

test('_npcNameToType warns explicitly and returns safe default for unknown glTF node names', () => {
  const system = createNPCSystem();
  const { result, warnings } = captureWarnings(() =>
    system._npcNameToType('NPC_new_type')
  );

  assert.equal(result, 'alien');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /NPCSystem/);
  assert.match(warnings[0], /NPC_new_type/);
});

test('_extractNPCData handles unknown NPC node name safely without throwing', () => {
  const system = createNPCSystem();
  const mockScene = {
    traverse(cb) {
      cb({
        name: 'NPC_mystery_vendor',
        position: { x: 1, y: 2, z: 3 },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
        userData: {},
      });
    },
  };

  const { result, warnings } = captureWarnings(() =>
    system._extractNPCData(mockScene)
  );

  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'NPC_mystery_vendor');
  assert.equal(result[0].npcType, 'alien');
  assert.equal(result[0].displayName, 'Alien');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /NPC_mystery_vendor/);
});
