import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Stub `three` and `three/addons/*` when node_modules is not installed in sparse checkouts.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three' || specifier.startsWith('three/addons/')) {
      try {
        return nextResolve(specifier, context);
      } catch {
        return {
          url: 'data:text/javascript,export class TextureLoader {}; export class Color { constructor(v) { this.v = v; } }; export class ShaderMaterial { constructor(o) { Object.assign(this, o); } }; export const DoubleSide = 2; export class GLTFLoader {}; export class OrbitControls {}; export class CSS2DRenderer {}; export class EffectComposer {}; export class RenderPass {}; export class UnrealBloomPass {};',
          shortCircuit: true,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  SceneSystem,
  QUALITY_STORAGE_KEY,
  setQualityOverride,
} = await import('../../src/systems/SceneSystem.js');

const STORAGE_KEY = QUALITY_STORAGE_KEY;

function createMockStorage(initial = {}) {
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
    _store: store,
  };
}

function createMockDocument({
  hasWebGL = true,
  renderer = 'NVIDIA GeForce RTX 3080',
  vendor = 'NVIDIA Corporation',
  unmaskedRenderer = null,
  unmaskedVendor = null,
} = {}) {
  return {
    createElement(tag) {
      if (tag !== 'canvas') return {};
      return {
        getContext(type) {
          if (!hasWebGL || (type !== 'webgl' && type !== 'experimental-webgl')) return null;
          return {
            RENDERER: 0x1f01,
            VENDOR: 0x1f00,
            getParameter(param) {
              if (param === 0x1f01) return renderer;
              if (param === 0x1f00) return vendor;
              if (param === 0x9246) return unmaskedRenderer;
              if (param === 0x9245) return unmaskedVendor;
              return '';
            },
            getExtension(name) {
              if (name === 'WEBGL_debug_renderer_info' && (unmaskedRenderer || unmaskedVendor)) {
                return {
                  UNMASKED_RENDERER_WEBGL: 0x9246,
                  UNMASKED_VENDOR_WEBGL: 0x9245,
                };
              }
              return null;
            },
          };
        },
      };
    },
  };
}

function defineGlobal(name, descriptor) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {
    configurable: true,
    ...descriptor,
  });
  return () => {
    if (prev) {
      Object.defineProperty(globalThis, name, prev);
    } else {
      delete globalThis[name];
    }
  };
}

function withEnv({ search = '', storage = createMockStorage(), doc = createMockDocument(), navigator = { hardwareConcurrency: 8, deviceMemory: 16 } }, fn) {
  const restorers = [
    defineGlobal('window', {
      value: {
        location: { search },
        localStorage: storage,
      },
      writable: true,
    }),
    defineGlobal('document', { value: doc, writable: true }),
    defineGlobal('navigator', { value: navigator, writable: true }),
  ];
  try {
    return fn();
  } finally {
    for (let i = restorers.length - 1; i >= 0; i--) restorers[i]();
  }
}

function detectLowEnd() {
  const instance = Object.create(SceneSystem.prototype);
  return instance._detectLowEndDevice();
}

test('URL query ?quality=low forces low-end mode even on high-end GPU', () => {
  const result = withEnv(
    {
      search: '?quality=low',
      doc: createMockDocument({ renderer: 'NVIDIA GeForce RTX 4090', vendor: 'NVIDIA' }),
    },
    detectLowEnd
  );
  assert.equal(result, true);
});

test('URL query ?quality=high forces high-end mode even on software rasterizer', () => {
  const result = withEnv(
    {
      search: '?quality=high',
      doc: createMockDocument({
        renderer: 'WebKit WebGL',
        vendor: 'WebKit',
        unmaskedRenderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))',
        unmaskedVendor: 'Google Inc. (Google)',
      }),
    },
    detectLowEnd
  );
  assert.equal(result, false);
});

test('localStorage planetwood.forceQuality overrides GPU heuristics', () => {
  const lowResult = withEnv(
    {
      storage: createMockStorage({ [STORAGE_KEY]: 'low' }),
      doc: createMockDocument({ renderer: 'NVIDIA GeForce RTX 4090', vendor: 'NVIDIA' }),
    },
    detectLowEnd
  );
  assert.equal(lowResult, true);

  const highResult = withEnv(
    {
      storage: createMockStorage({ [STORAGE_KEY]: 'high' }),
      doc: createMockDocument({
        unmaskedRenderer: 'llvmpipe (LLVM 15.0.7, 256 bits)',
        unmaskedVendor: 'Mesa',
      }),
    },
    detectLowEnd
  );
  assert.equal(highResult, false);
});

test('URL query override takes precedence over localStorage override', () => {
  const lowWins = withEnv(
    {
      search: '?quality=low',
      storage: createMockStorage({ [STORAGE_KEY]: 'high' }),
    },
    detectLowEnd
  );
  assert.equal(lowWins, true);

  const highWins = withEnv(
    {
      search: '?quality=high',
      storage: createMockStorage({ [STORAGE_KEY]: 'low' }),
    },
    detectLowEnd
  );
  assert.equal(highWins, false);
});

test('falls back to WebGL and hardware heuristics when no override is set', () => {
  assert.equal(
    withEnv(
      { doc: createMockDocument({ renderer: 'NVIDIA GeForce RTX 3080', vendor: 'NVIDIA' }) },
      detectLowEnd
    ),
    false
  );

  assert.equal(
    withEnv(
      {
        doc: createMockDocument({
          renderer: 'WebKit WebGL',
          vendor: 'WebKit',
          unmaskedRenderer: 'Google SwiftShader',
          unmaskedVendor: 'Google',
        }),
      },
      detectLowEnd
    ),
    true
  );

  assert.equal(
    withEnv(
      { doc: createMockDocument({ renderer: 'Intel(R) UHD Graphics 630', vendor: 'Intel' }) },
      detectLowEnd
    ),
    true
  );

  assert.equal(
    withEnv(
      { doc: createMockDocument({ hasWebGL: false }) },
      detectLowEnd
    ),
    true
  );

  assert.equal(
    withEnv(
      { navigator: { hardwareConcurrency: 2, deviceMemory: 16 } },
      detectLowEnd
    ),
    true
  );

  assert.equal(
    withEnv(
      { navigator: { hardwareConcurrency: 8, deviceMemory: 4 } },
      detectLowEnd
    ),
    true
  );
});

test('invalid query param falls through to valid localStorage override', () => {
  const result = withEnv(
    {
      search: '?quality=ultra',
      storage: createMockStorage({ [STORAGE_KEY]: 'low' }),
      doc: createMockDocument({ renderer: 'NVIDIA GeForce RTX 4090', vendor: 'NVIDIA' }),
    },
    detectLowEnd
  );
  assert.equal(result, true);
});

test('invalid localStorage value falls through to heuristics', () => {
  const highEndResult = withEnv(
    {
      storage: createMockStorage({ [STORAGE_KEY]: 'medium' }),
      doc: createMockDocument({ renderer: 'NVIDIA GeForce RTX 4090', vendor: 'NVIDIA' }),
    },
    detectLowEnd
  );
  assert.equal(highEndResult, false);

  const softwareResult = withEnv(
    {
      storage: createMockStorage({ [STORAGE_KEY]: 'invalid' }),
      doc: createMockDocument({ unmaskedRenderer: 'Google SwiftShader', unmaskedVendor: 'Google' }),
    },
    detectLowEnd
  );
  assert.equal(softwareResult, true);
});

test('override values are trimmed and matched case-insensitively', () => {
  const queryResult = withEnv(
    {
      search: '?quality=%20HIGH%20',
      doc: createMockDocument({ unmaskedRenderer: 'Google SwiftShader', unmaskedVendor: 'Google' }),
    },
    detectLowEnd
  );
  assert.equal(queryResult, false);

  const storageResult = withEnv(
    {
      storage: createMockStorage({ [STORAGE_KEY]: '  Low  ' }),
      doc: createMockDocument({ renderer: 'NVIDIA GeForce RTX 4090', vendor: 'NVIDIA' }),
    },
    detectLowEnd
  );
  assert.equal(storageResult, true);
});

test('throwing localStorage.getItem falls back safely to heuristics', () => {
  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError: access denied');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
    removeItem() {
      throw new Error('SecurityError: access denied');
    },
  };

  assert.equal(
    withEnv(
      {
        storage: throwingStorage,
        doc: createMockDocument({ renderer: 'NVIDIA GeForce RTX 3080', vendor: 'NVIDIA' }),
      },
      detectLowEnd
    ),
    false
  );

  assert.equal(
    withEnv(
      {
        storage: throwingStorage,
        doc: createMockDocument({ unmaskedRenderer: 'llvmpipe', unmaskedVendor: 'Mesa' }),
      },
      detectLowEnd
    ),
    true
  );
});

test('throwing window.localStorage getter still honors URL query override', () => {
  const win = { location: { search: '?quality=high' } };
  Object.defineProperty(win, 'localStorage', {
    get() {
      throw new Error('SecurityError: localStorage blocked');
    },
  });

  const restorers = [
    defineGlobal('window', { value: win, writable: true }),
    defineGlobal('document', {
      value: createMockDocument({ unmaskedRenderer: 'Google SwiftShader', unmaskedVendor: 'Google' }),
      writable: true,
    }),
    defineGlobal('navigator', { value: { hardwareConcurrency: 2, deviceMemory: 2 }, writable: true }),
  ];
  try {
    assert.equal(detectLowEnd(), false);
    assert.equal(setQualityOverride('low'), false);
  } finally {
    for (let i = restorers.length - 1; i >= 0; i--) restorers[i]();
  }
});

test('missing navigator.deviceMemory and missing navigator do not throw', () => {
  assert.equal(
    withEnv(
      { navigator: { hardwareConcurrency: 8 } },
      detectLowEnd
    ),
    false
  );

  assert.equal(
    withEnv(
      { navigator: { hardwareConcurrency: 2 } },
      detectLowEnd
    ),
    true
  );

  assert.equal(
    withEnv(
      { navigator: undefined },
      detectLowEnd
    ),
    false
  );
});

test('missing document falls back safely to hardware heuristics', () => {
  assert.equal(
    withEnv(
      { doc: undefined, navigator: { hardwareConcurrency: 8, deviceMemory: 16 } },
      detectLowEnd
    ),
    false
  );

  assert.equal(
    withEnv(
      { doc: undefined, navigator: { hardwareConcurrency: 2, deviceMemory: 16 } },
      detectLowEnd
    ),
    true
  );
});

test('setQualityOverride persists, normalizes, clears, and rejects invalid modes', () => {
  const storage = createMockStorage();
  withEnv({ storage }, () => {
    const instance = Object.create(SceneSystem.prototype);

    assert.equal(setQualityOverride('LOW'), true);
    assert.equal(storage.getItem(STORAGE_KEY), 'low');
    assert.equal(detectLowEnd(), true);

    assert.equal(instance.setQualityOverride('  High '), true);
    assert.equal(storage.getItem(STORAGE_KEY), 'high');
    assert.equal(detectLowEnd(), false);

    assert.equal(setQualityOverride('ultra'), false);
    assert.equal(setQualityOverride(123), false);
    assert.equal(storage.getItem(STORAGE_KEY), 'high');

    assert.equal(setQualityOverride('auto'), true);
    assert.equal(storage.getItem(STORAGE_KEY), null);

    setQualityOverride('low');
    assert.equal(setQualityOverride(null), true);
    assert.equal(storage.getItem(STORAGE_KEY), null);

    setQualityOverride('low');
    assert.equal(setQualityOverride(undefined), true);
    assert.equal(storage.getItem(STORAGE_KEY), null);

    setQualityOverride('low');
    assert.equal(setQualityOverride(''), true);
    assert.equal(storage.getItem(STORAGE_KEY), null);
  });
});
