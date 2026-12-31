import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const threeStub = `
export class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  distanceTo(v) {
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    const dz = this.z - v.z;
    return Math.hypot(dx, dy, dz);
  }
}
export class Object3D {
  constructor() {
    this.position = new Vector3();
    this.scale = new Vector3(1, 1, 1);
    this.matrix = {};
    this.visible = true;
    this.children = [];
  }
  add(child) { this.children.push(child); }
  updateMatrix() {}
  traverse(fn) {
    fn(this);
    for (const child of this.children) {
      if (typeof child.traverse === 'function') child.traverse(fn);
      else fn(child);
    }
  }
}
export class Group extends Object3D {}
export class BoxGeometry { dispose() {} }
export class MeshStandardMaterial { constructor(opts = {}) { Object.assign(this, opts); } dispose() {} }
export class MeshBasicMaterial { constructor(opts = {}) { Object.assign(this, opts); } dispose() {} }
export class Mesh extends Object3D {
  constructor(geometry, material) {
    super();
    this.isMesh = true;
    this.geometry = geometry;
    this.material = material;
  }
}
export class InstancedMesh extends Mesh {
  constructor(geometry, material, count) {
    super(geometry, material);
    this.count = count;
    this.instanceMatrix = { needsUpdate: false };
    this.matrices = [];
  }
  setMatrixAt(i, m) { this.matrices[i] = m; }
}
`;

const dracoStub = `
export class DRACOLoader {
  setDecoderPath(p) { this.decoderPath = p; }
  load(url, onLoad, _onProgress, onError) {
    const fn = globalThis.__planetTestLoaders?.dracoLoad;
    if (fn) {
      fn(url, onLoad, onError);
    } else {
      onLoad({ dispose() {} });
    }
  }
}
`;

const gltfStub = `
export class GLTFLoader {
  async loadAsync(url) {
    const fn = globalThis.__planetTestLoaders?.gltfLoadAsync;
    if (fn) return fn(url);
    return { scene: { children: [{ geometry: { dispose() {} } }] } };
  }
}
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      return { url: `data:text/javascript,${encodeURIComponent(threeStub)}`, shortCircuit: true };
    }
    if (specifier === 'three/addons/loaders/DRACOLoader.js') {
      return { url: `data:text/javascript,${encodeURIComponent(dracoStub)}`, shortCircuit: true };
    }
    if (specifier === 'three/addons/loaders/GLTFLoader.js') {
      return { url: `data:text/javascript,${encodeURIComponent(gltfStub)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { PlanetSystem } = await import('../../src/systems/PlanetSystem.js');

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

function createSceneStub() {
  return {
    children: [],
    add(child) {
      this.children.push(child);
    },
  };
}

function createCameraStub(x = 0, y = 0, z = 220) {
  return {
    position: {
      x,
      y,
      z,
      distanceTo(v) {
        return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z);
      },
    },
  };
}

test('planetSys.show() and guarded update() behave safely when planetSysReady is false', () => {
  const planetSys = new PlanetSystem(createSceneStub());
  const planetSysReady = false;
  const camera = createCameraStub(0, 0, 220);

  assert.equal(planetSys.currentLod, -1);
  assert.equal(planetSys.lodMeshes.length, 0);
  assert.equal(planetSys.waterInstanced, null);
  assert.equal(planetSys.grassInstanced, null);
  assert.equal(planetSys.treeInstanced, null);
  assert.equal(planetSys.butterflyInstanced, null);

  // hide() and show() must not throw even when init() has not run.
  assert.doesNotThrow(() => planetSys.hide());
  assert.equal(planetSys.group.visible, false);

  assert.doesNotThrow(() => planetSys.show());
  assert.equal(planetSys.group.visible, true);
  assert.equal(planetSys.currentLod, -1, 'show() before init() must keep currentLod at -1');

  // With the animate() planetSysReady guard, update() is skipped so currentLod is not mutated.
  if (planetSysReady) planetSys.update(camera);
  assert.equal(planetSys.currentLod, -1, 'guarded update() must not mutate currentLod when not ready');
});

test('calling planetSys.update() unguarded before init() mutates currentLod on empty lodMeshes', () => {
  const planetSys = new PlanetSystem(createSceneStub());
  planetSys.show();

  // Confirms why the planetSysReady guard in animate() is necessary before init() succeeds.
  planetSys.update(createCameraStub(0, 0, 220));
  assert.equal(planetSys.lodMeshes.length, 0);
  assert.equal(planetSys.currentLod, 0);
});

test('planetSys.show(), hide(), and update() manage LOD and instanced meshes when planetSysReady is true', async () => {
  const loadedUrls = [];
  globalThis.__planetTestLoaders = {
    async gltfLoadAsync(url) {
      loadedUrls.push(url);
      return { scene: { children: [{ geometry: { dispose() {} } }] } };
    },
    dracoLoad(url, onLoad) {
      loadedUrls.push(url);
      onLoad({ dispose() {} });
    },
  };

  try {
    const planetSys = new PlanetSystem(createSceneStub());
    let planetSysReady = false;
    await planetSys.init();
    planetSysReady = true;

    assert.equal(planetSysReady, true);
    assert.equal(planetSys.lodMeshes.length, 10, 'Expected all 10 LOD meshes to be loaded');
    assert.ok(planetSys.hitmesh, 'Expected hitmesh to be loaded');
    assert.ok(planetSys.waterInstanced, 'Expected water instanced mesh');
    assert.ok(planetSys.grassInstanced, 'Expected grass instanced mesh');
    assert.ok(planetSys.treeInstanced, 'Expected tree instanced mesh');
    assert.ok(planetSys.butterflyInstanced, 'Expected butterfly instanced mesh');
    assert.equal(planetSys.currentLod, 0);
    assert.equal(loadedUrls.filter((u) => /full_\d+\.glb$/.test(u)).length, 10);

    // hide() turns off group, all LOD meshes, and all instanced meshes.
    planetSys.hide();
    assert.equal(planetSys.group.visible, false);
    assert.ok(planetSys.lodMeshes.every((l) => !l.mesh.visible));
    assert.equal(planetSys.waterInstanced.visible, false);
    assert.equal(planetSys.grassInstanced.visible, false);
    assert.equal(planetSys.treeInstanced.visible, false);
    assert.equal(planetSys.butterflyInstanced.visible, false);

    // update() is a no-op while group is hidden even when planetSysReady is true.
    const farCamera = createCameraStub(0, 0, 500);
    if (planetSysReady) planetSys.update(farCamera);
    assert.equal(planetSys.currentLod, 0, 'update() must ignore hidden planet group');

    // show() restores group, active LOD mesh, and instanced meshes.
    planetSys.show();
    assert.equal(planetSys.group.visible, true);
    assert.equal(planetSys.lodMeshes[0].mesh.visible, true);
    assert.equal(planetSys.waterInstanced.visible, true);
    assert.equal(planetSys.grassInstanced.visible, true);
    assert.equal(planetSys.treeInstanced.visible, true);
    assert.equal(planetSys.butterflyInstanced.visible, true);

    // update() switches LOD when visible and camera moves farther from PLANET_Z (220).
    if (planetSysReady) planetSys.update(farCamera); // distance = 280 -> LOD 6 (<= 315)
    assert.equal(planetSys.currentLod, 6);
    planetSys.lodMeshes.forEach((lod, idx) => {
      assert.equal(lod.mesh.visible, idx === 6, `Expected only LOD ${6} visible`);
    });
  } finally {
    delete globalThis.__planetTestLoaders;
  }
});

test('init() rejection leaves planetSysReady false and keeps startup safe', async () => {
  globalThis.__planetTestLoaders = {
    async gltfLoadAsync(url) {
      if (url.endsWith('full_0.glb')) {
        throw new Error('404 Not Found: full_0.glb');
      }
      return { scene: { children: [{ geometry: { dispose() {} } }] } };
    },
  };

  try {
    const planetSys = new PlanetSystem(createSceneStub());
    let planetSysReady = false;
    let warned = null;

    try {
      await planetSys.init();
      planetSysReady = true;
    } catch (err) {
      planetSysReady = false;
      warned = err?.message || String(err);
    }

    assert.equal(planetSysReady, false, 'planetSysReady must stay false if init() rejects');
    assert.match(warned, /full_0\.glb/, 'Expected caught error to describe failed model load');

    // Subsequent show() remains safe and guarded update() is skipped.
    assert.doesNotThrow(() => planetSys.show());
    if (planetSysReady) planetSys.update(createCameraStub(0, 0, 220));
    assert.equal(planetSys.currentLod, -1);
  } finally {
    delete globalThis.__planetTestLoaders;
  }
});
