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
          url: 'data:text/javascript,export class TextureLoader {}; export class Color { constructor(v) { this.v = v; } }; export class ShaderMaterial { constructor(o) { Object.assign(this, o); } }; export const DoubleSide = 2;',
          shortCircuit: true,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { MaterialSystem } = await import('../../src/systems/MaterialSystem.js');

function makeMockScene(meshes) {
  return {
    traverse(cb) {
      for (const obj of meshes) cb(obj);
    },
  };
}

function makeMesh(name, initialMaterial = null) {
  return {
    isMesh: true,
    material: initialMaterial ?? { name },
  };
}

function runApplyShaders(meshes) {
  const waterMaterial = { kind: 'water-shader' };
  const grassMaterial = { kind: 'grass-shader' };
  const system = Object.create(MaterialSystem.prototype);
  system.scene = makeMockScene(meshes);
  system.waterMaterial = waterMaterial;
  system.grassMaterial = grassMaterial;
  system.applyShadersToScene();
  return { waterMaterial, grassMaterial };
}

test('applyShadersToScene assigns grass shader to grass and leaves materials', () => {
  const grass = makeMesh('grass_blade');
  const leaves = makeMesh('tree_leaves');
  const { grassMaterial } = runApplyShaders([grass, leaves]);

  assert.equal(grass.material, grassMaterial);
  assert.equal(leaves.material, grassMaterial);
});

test('applyShadersToScene assigns grass shader to grassy terrain but not plain terrain', () => {
  const grassyTerrain = makeMesh('m_terrain_grass');
  const plainTerrain = makeMesh('m_terrain');
  const rockTerrain = makeMesh('m_terrain_rock');
  const sandTerrain = makeMesh('m_terrain_sand');
  const originalPlain = plainTerrain.material;
  const originalRock = rockTerrain.material;
  const originalSand = sandTerrain.material;

  const { grassMaterial } = runApplyShaders([
    grassyTerrain,
    plainTerrain,
    rockTerrain,
    sandTerrain,
  ]);

  assert.equal(grassyTerrain.material, grassMaterial);
  assert.equal(plainTerrain.material, originalPlain);
  assert.equal(rockTerrain.material, originalRock);
  assert.equal(sandTerrain.material, originalSand);
});

test('applyShadersToScene assigns water shader to water, waterfall, and inlet materials', () => {
  const water = makeMesh('m_water_ocean');
  const waterfall = makeMesh('fx_waterfall');
  const inlet = makeMesh('cove_inlet');

  const { waterMaterial } = runApplyShaders([water, waterfall, inlet]);

  assert.equal(water.material, waterMaterial);
  assert.equal(waterfall.material, waterMaterial);
  assert.equal(inlet.material, waterMaterial);
});
