import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mainJsPath = path.resolve(__dirname, '../../src/main.js');
const mainSource = fs.readFileSync(mainJsPath, 'utf8');

function extractFunctionSource(source, fnName) {
  const marker = `function ${fnName}()`;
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

function createMockGroup(name = 'tutorialNpcGroup') {
  const group = {
    name,
    children: [],
    add(child) {
      if (!this.children.includes(child)) {
        this.children.push(child);
      }
      child.parent = this;
    },
    remove(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parent = null;
      }
    },
    traverse(callback) {
      callback(this);
      // Copy children so callers can safely collect/remove during or after traversal.
      for (const child of [...this.children]) {
        if (typeof child.traverse === 'function') {
          child.traverse(callback);
        } else {
          callback(child);
        }
      }
    },
  };
  return group;
}

function createMockMarkerElement() {
  const parentNode = {
    removed: [],
    removeChild(node) {
      this.removed.push(node);
      node.parentNode = null;
    },
  };
  const el = {
    textContent: 'TALK TO ME →',
    parentNode,
  };
  return { el, parentNode };
}

function createMockCSS2DObject(element) {
  return {
    isCSS2DObject: true,
    element,
    parent: null,
    children: [],
    traverse(callback) {
      callback(this);
      for (const child of [...this.children]) {
        if (typeof child.traverse === 'function') {
          child.traverse(callback);
        } else {
          callback(child);
        }
      }
    },
  };
}

function createHarness({ npc, marker, markerLabel }) {
  const storage = new Map();
  const notifications = [];
  const announcements = [];
  let dialogueClosed = 0;
  let appearanceUpdated = 0;
  let dailyRewardChecked = 0;

  const completeTutorialSource = extractFunctionSource(mainSource, 'completeTutorial');
  const context = vm.createContext({
    tutorialNpc: npc,
    tutorialMarker: marker,
    tutorialMarkerLabel: markerLabel,
    dialogueSys: {
      close() {
        dialogueClosed += 1;
      },
    },
    localStorage: {
      setItem(k, v) {
        storage.set(k, v);
      },
    },
    TUTORIAL_STORAGE_KEY: 'planetwood.tutorialComplete',
    gameState: 'tutorial',
    ui: {
      addNotification(msg) {
        notifications.push(msg);
      },
    },
    srAnnounce(msg, politeness) {
      announcements.push({ msg, politeness });
    },
    _updateAppearanceButtonVisibility() {
      appearanceUpdated += 1;
    },
    _checkDailyRewardOnLogin() {
      dailyRewardChecked += 1;
    },
  });

  vm.runInContext(completeTutorialSource, context);

  return {
    context,
    completeTutorial: () => vm.runInContext('completeTutorial()', context),
    stats: () => ({
      dialogueClosed,
      appearanceUpdated,
      dailyRewardChecked,
      storage: Object.fromEntries(storage.entries()),
      notifications,
      announcements,
    }),
  };
}

test('completeTutorial removes both DOM element and tracked CSS2DObject from tutorialNpc.group', () => {
  const group = createMockGroup();
  const { el, parentNode } = createMockMarkerElement();
  const label = createMockCSS2DObject(el);
  group.add(label);

  const npc = { group };
  const harness = createHarness({ npc, marker: el, markerLabel: label });

  harness.completeTutorial();

  assert.deepEqual(parentNode.removed, [el], 'DOM element should be removed from parentNode');
  assert.equal(el.parentNode, null);
  assert.deepEqual(group.children, [], 'CSS2DObject should be removed from tutorialNpc.group');
  assert.equal(label.parent, null, 'CSS2DObject parent reference should be cleared');
  assert.equal(harness.context.tutorialMarker, null, 'tutorialMarker ref should be nulled');
  assert.equal(harness.context.tutorialMarkerLabel, null, 'tutorialMarkerLabel ref should be nulled');
  assert.equal(harness.context.tutorialNpc, null, 'tutorialNpc ref should be nulled');
  assert.equal(harness.context.gameState, 'playing');
  assert.equal(harness.stats().storage['planetwood.tutorialComplete'], '1');
});

test('completeTutorial removes CSS2DObject found via group.traverse when markerLabel ref is missing', () => {
  const group = createMockGroup();
  const { el, parentNode } = createMockMarkerElement();
  const label = createMockCSS2DObject(el);
  const unrelatedChild = { name: 'mesh', parent: null };
  group.add(unrelatedChild);
  group.add(label);

  const npc = { group };
  const harness = createHarness({ npc, marker: el, markerLabel: null });

  harness.completeTutorial();

  assert.deepEqual(parentNode.removed, [el], 'DOM element should be removed from parentNode');
  assert.deepEqual(
    group.children,
    [unrelatedChild],
    'only the matching CSS2DObject should be removed from tutorialNpc.group',
  );
  assert.equal(label.parent, null);
  assert.equal(harness.context.tutorialMarker, null);
  assert.equal(harness.context.tutorialMarkerLabel, null);
  assert.equal(harness.context.tutorialNpc, null);
});

test('completeTutorial is safe when called twice', () => {
  const group = createMockGroup();
  const { el, parentNode } = createMockMarkerElement();
  const label = createMockCSS2DObject(el);
  group.add(label);

  const npc = { group };
  const harness = createHarness({ npc, marker: el, markerLabel: label });

  harness.completeTutorial();
  assert.doesNotThrow(() => harness.completeTutorial());

  assert.deepEqual(parentNode.removed, [el], 'DOM element should only be removed once');
  assert.deepEqual(group.children, [], 'group should remain empty');
  assert.equal(harness.context.tutorialMarker, null);
  assert.equal(harness.context.tutorialMarkerLabel, null);
  assert.equal(harness.context.tutorialNpc, null);
});

test('completeTutorial handles missing tutorialNpc safely when marker and label exist', () => {
  const detachedParent = createMockGroup('detachedParent');
  const { el, parentNode } = createMockMarkerElement();
  const label = createMockCSS2DObject(el);
  detachedParent.add(label);

  const harness = createHarness({ npc: null, marker: el, markerLabel: label });

  assert.doesNotThrow(() => harness.completeTutorial());
  assert.deepEqual(detachedParent.children, [], 'label should still be removed from its parent');
  assert.deepEqual(parentNode.removed, [el], 'DOM element should still be removed');
  assert.equal(harness.context.tutorialMarker, null);
  assert.equal(harness.context.tutorialMarkerLabel, null);
  assert.equal(harness.context.tutorialNpc, null);
  assert.equal(harness.context.gameState, 'playing');

  assert.doesNotThrow(() => harness.completeTutorial());
});

test('completeTutorial handles missing tutorialNpc, tutorialMarker, and markerLabel safely', () => {
  const harness = createHarness({ npc: null, marker: null, markerLabel: null });

  assert.doesNotThrow(() => harness.completeTutorial());
  assert.doesNotThrow(() => harness.completeTutorial());

  assert.equal(harness.context.tutorialMarker, null);
  assert.equal(harness.context.tutorialMarkerLabel, null);
  assert.equal(harness.context.tutorialNpc, null);
  assert.equal(harness.context.gameState, 'playing');
  assert.equal(harness.stats().dialogueClosed, 2);
});

test('completeTutorial handles tutorialNpc without group.traverse when markerLabel is missing', () => {
  const { el, parentNode } = createMockMarkerElement();
  const harness = createHarness({ npc: { group: null }, marker: el, markerLabel: null });

  assert.doesNotThrow(() => harness.completeTutorial());
  assert.deepEqual(parentNode.removed, [el], 'DOM element should still be removed');
  assert.equal(harness.context.tutorialMarker, null);
  assert.equal(harness.context.tutorialMarkerLabel, null);
  assert.equal(harness.context.tutorialNpc, null);
});

test('completeTutorial removes nested CSS2DObject via traverse when markerLabel ref is missing', () => {
  const group = createMockGroup('root');
  const childContainer = createMockGroup('headSocket');
  const { el, parentNode } = createMockMarkerElement();
  const label = createMockCSS2DObject(el);
  const sibling = { name: 'hat', parent: null };
  childContainer.add(sibling);
  childContainer.add(label);
  group.add(childContainer);

  const harness = createHarness({ npc: { group }, marker: el, markerLabel: null });

  harness.completeTutorial();

  assert.deepEqual(childContainer.children, [sibling], 'nested CSS2DObject should be removed from its parent');
  assert.deepEqual(parentNode.removed, [el]);
  assert.equal(label.parent, null);
});

test('completeTutorial falls back to tutorialNpc.group.remove when label.parent is null', () => {
  const group = createMockGroup();
  const { el, parentNode } = createMockMarkerElement();
  const label = createMockCSS2DObject(el);
  group.add(label);
  label.parent = null;

  const harness = createHarness({ npc: { group }, marker: el, markerLabel: label });

  harness.completeTutorial();

  assert.deepEqual(group.children, [], 'fallback remove should clear CSS2DObject from tutorialNpc.group');
  assert.deepEqual(parentNode.removed, [el]);
  assert.equal(harness.context.tutorialMarkerLabel, null);
});
