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

const { NPCSystem, NPC_NAME_MAP } = await import('../../src/systems/NPCSystem.js');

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

test('_npcNameToType maps all 20 known NPC node names without warning', () => {
  const expected = {
    'NPC_office_worker': 'office-worker',
    'NPC_office_worker2': 'office-worker',
    'NPC_chef': 'chef',
    'NPC_caveman': 'caveman',
    'NPC_boss': 'boss',
    'NPC_flower_lady': 'young-lady',
    'NPC_scout': 'scout',
    'NPC_threekid': 'threekid',
    'NPC_factory_a': 'factory-worker-a',
    'NPC_factory_b': 'factory-worker-b',
    'NPC_alien': 'alien',
    'NPC_diver': 'diver',
    'NPC_factory_c': 'factory-worker-c',
    'NPC_female_scientist': 'female-scientist',
    'NPC_fox': 'fox',
    'NPC_male_scientist': 'male-scientist',
    'NPC_mountainman': 'mountainman',
    'NPC_musician': 'musician',
    'NPC_oldwoman': 'oldwoman',
    'NPC_owl': 'owl',
  };

  assert.deepEqual(NPC_NAME_MAP, expected);

  const system = createNPCSystem();
  const { warnings } = captureWarnings(() => {
    for (const [nodeName, expectedType] of Object.entries(expected)) {
      assert.equal(system._npcNameToType(nodeName), expectedType, nodeName);
    }
  });

  assert.equal(warnings.length, 0);
});

test('_npcNameToType warns only once per repeated unknown name on an instance', () => {
  const system = createNPCSystem();
  const { warnings } = captureWarnings(() => {
    assert.equal(system._npcNameToType('NPC_ghost'), 'alien');
    assert.equal(system._npcNameToType('NPC_ghost'), 'alien');
    assert.equal(system._npcNameToType('NPC_ghost'), 'alien');
    assert.equal(system._npcNameToType('NPC_robot'), 'alien');
    assert.equal(system._npcNameToType('NPC_robot'), 'alien');
  });

  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /NPC_ghost/);
  assert.match(warnings[1], /NPC_robot/);
});

test('_npcNameToType deduplicates warnings independently per NPCSystem instance', () => {
  const first = createNPCSystem();
  const second = createNPCSystem();
  const { warnings } = captureWarnings(() => {
    assert.equal(first._npcNameToType('NPC_wizard'), 'alien');
    assert.equal(first._npcNameToType('NPC_wizard'), 'alien');
    assert.equal(second._npcNameToType('NPC_wizard'), 'alien');
  });

  assert.equal(warnings.length, 2);
});

test('_npcNameToType handles empty, null, undefined, and non-string names safely', () => {
  const system = createNPCSystem();
  const { warnings } = captureWarnings(() => {
    assert.equal(system._npcNameToType(''), 'alien');
    assert.equal(system._npcNameToType(''), 'alien');
    assert.equal(system._npcNameToType(null), 'alien');
    assert.equal(system._npcNameToType(null), 'alien');
    assert.equal(system._npcNameToType(undefined), 'alien');
    assert.equal(system._npcNameToType(42), 'alien');
  });

  assert.equal(warnings.length, 4);
  for (const warning of warnings) {
    assert.match(warning, /NPCSystem/);
  }
});

test('_npcNameToType rejects prototype property names as unknown', () => {
  const system = createNPCSystem();
  const protoKeys = ['toString', 'constructor', '__proto__', 'hasOwnProperty'];
  const { warnings } = captureWarnings(() => {
    for (const key of protoKeys) {
      assert.equal(system._npcNameToType(key), 'alien', key);
    }
  });

  assert.equal(warnings.length, protoKeys.length);
});

test('_extractNPCData prefers userData.npcType without warning and handles lowercase npc_ prefix', () => {
  const system = createNPCSystem();
  const mockScene = {
    traverse(cb) {
      cb({
        name: 'NPC_custom_override',
        position: { x: 0, y: 0, z: 0 },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
        userData: { npcType: 'chef', displayName: 'Master Chef' },
      });
      cb({
        name: 'npc_stranger',
        position: { x: 4, y: 5, z: 6 },
        quaternion: { x: 0, y: 0, z: 0, w: 1 },
        userData: {},
      });
    },
  };

  const { result, warnings } = captureWarnings(() =>
    system._extractNPCData(mockScene)
  );

  assert.equal(result.length, 2);
  assert.equal(result[0].npcType, 'chef');
  assert.equal(result[0].displayName, 'Master Chef');
  assert.equal(result[1].npcType, 'alien');
  assert.equal(result[1].displayName, 'Alien');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /npc_stranger/);
});

test('_npcNameToType works on Object.create(NPCSystem.prototype) instances', () => {
  const bare = Object.create(NPCSystem.prototype);
  const { warnings } = captureWarnings(() => {
    assert.equal(bare._npcNameToType('NPC_bare_unknown'), 'alien');
    assert.equal(bare._npcNameToType('NPC_bare_unknown'), 'alien');
    assert.equal(bare._npcNameToType('NPC_chef'), 'chef');
  });

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /NPC_bare_unknown/);
});
