import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      return { url: 'data:text/javascript,export class Frustum {} export class Matrix4 {} export class Vector3 {} export class SpriteMaterial {}', shortCircuit: true };
    }
    if (specifier === 'three/addons/renderers/CSS2DRenderer.js') {
      return { url: 'data:text/javascript,export class CSS2DObject {}', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

function createMockElement(tagName) {
  const listeners = new Map();
  return {
    tagName: tagName.toUpperCase(),
    style: {},
    children: [],
    textContent: '',
    innerHTML: '',
    disabled: false,
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    getListener(type) {
      return listeners.get(type);
    },
  };
}

globalThis.document = {
  createElement(tag) {
    return createMockElement(tag);
  },
};

const { UISystem } = await import('../../src/systems/UISystem.js');

function createShopHarness({ slot = 'top', progressionSys, avatarCustomization } = {}) {
  const grid = createMockElement('div');
  const ui = Object.create(UISystem.prototype);
  ui.progressionSys = progressionSys;
  ui.avatarCustomization = avatarCustomization;
  ui._activeShopSlot = slot;
  ui._shopElements = { itemsGrid: grid };
  ui.shopVisible = true;
  ui.addNotification = () => {};
  ui._renderShopItems();
  return { ui, grid };
}

function getCardParts(card) {
  const [nameRow, reqEl, lockHintEl, btn] = card.children;
  return {
    label: nameRow.children[0].textContent,
    costText: nameRow.children[1].textContent,
    reqText: reqEl.textContent,
    lockHintText: lockHintEl.textContent,
    button: btn,
  };
}

test('unlinked avatarCustomization (null) fails closed for reputation-locked slots', () => {
  const { grid } = createShopHarness({
    slot: 'bottom',
    progressionSys: { level: 20, coins: 1000 },
    avatarCustomization: null,
  });

  assert.ok(grid.children.length > 0, 'expected bottom slot items to render');
  for (const card of grid.children) {
    const { button, lockHintText } = getCardParts(card);
    assert.equal(button.textContent, 'Reputation locked');
    assert.equal(button.disabled, true);
    assert.match(lockHintText, /Reach Friend tier to unlock bottom/);
  }
});

test('missing isSlotUnlocked method on avatarCustomization fails closed without throwing', () => {
  const { grid } = createShopHarness({
    slot: 'top',
    progressionSys: { level: 20, coins: 1000 },
    avatarCustomization: {
      isOwned: () => false,
      getSlotRequirements: () => ({ slot: 'top', minTier: 'Acquaintance', minRep: 10 }),
    },
  });

  assert.ok(grid.children.length > 0, 'expected top slot items to render');
  for (const card of grid.children) {
    const { button, lockHintText } = getCardParts(card);
    assert.equal(button.textContent, 'Reputation locked');
    assert.equal(button.disabled, true);
    assert.match(lockHintText, /Reach Acquaintance tier to unlock top/);
  }
});

test('missing getSlotRequirements method falls back to default tier hint without throwing', () => {
  const { grid } = createShopHarness({
    slot: 'shoes',
    progressionSys: { level: 20, coins: 1000 },
    avatarCustomization: {
      isOwned: () => false,
      isSlotUnlocked: () => false,
    },
  });

  assert.ok(grid.children.length > 0, 'expected shoes slot items to render');
  for (const card of grid.children) {
    const { button, lockHintText } = getCardParts(card);
    assert.equal(button.textContent, 'Reputation locked');
    assert.equal(button.disabled, true);
    assert.match(lockHintText, /Reach Friend tier to unlock shoes/);
  }
});

test('unlinked avatarCustomization (undefined) fails closed for reputation-locked slots', () => {
  const { grid } = createShopHarness({
    slot: 'hair',
    progressionSys: { level: 20, coins: 1000 },
    avatarCustomization: undefined,
  });

  assert.ok(grid.children.length > 0, 'expected hair slot items to render');
  for (const card of grid.children) {
    const { button, lockHintText } = getCardParts(card);
    assert.equal(button.textContent, 'Reputation locked');
    assert.equal(button.disabled, true);
    assert.match(lockHintText, /Reach Friend tier to unlock hair/);
  }
});

test('linked avatarCustomization returning true keeps unlocked items accessible', () => {
  const { grid } = createShopHarness({
    slot: 'hair',
    progressionSys: { level: 2, coins: 40 },
    avatarCustomization: {
      isOwned: (id) => id === 'hair1',
      isSlotUnlocked: () => true,
      getSlotRequirements: () => null,
    },
  });

  const byLabel = new Map(grid.children.map((card) => {
    const parts = getCardParts(card);
    return [parts.label, parts];
  }));

  const freeOwned = byLabel.get('Short Cut');
  assert.equal(freeOwned.lockHintText, '');
  assert.equal(freeOwned.button.textContent, 'Equip');
  assert.equal(freeOwned.costText, 'Owned');

  const affordableItem = byLabel.get('Messy Bun');
  assert.equal(affordableItem.lockHintText, '');
  assert.equal(affordableItem.button.textContent, 'Buy');
  assert.equal(affordableItem.button.disabled, false);

  const lockedByLevelOrCoins = byLabel.get('Mohawk');
  assert.equal(lockedByLevelOrCoins.lockHintText, '');
  assert.equal(lockedByLevelOrCoins.button.textContent, 'Locked');
  assert.equal(lockedByLevelOrCoins.button.disabled, true);
});

test('linked avatarCustomization returning false locks slot with required tier hint', () => {
  const { grid } = createShopHarness({
    slot: 'shoes',
    progressionSys: { level: 20, coins: 1000 },
    avatarCustomization: {
      isOwned: () => false,
      isSlotUnlocked: () => false,
      getSlotRequirements: () => ({ slot: 'shoes', minTier: 'Confidant', minRep: 50 }),
    },
  });

  assert.ok(grid.children.length > 0, 'expected shoes slot items to render');
  for (const card of grid.children) {
    const { button, lockHintText } = getCardParts(card);
    assert.equal(button.textContent, 'Reputation locked');
    assert.equal(button.disabled, true);
    assert.match(lockHintText, /Reach Confidant tier to unlock shoes/);
  }
});

test('non-true isSlotUnlocked return values and non-function value fail closed', () => {
  for (const avatarCustomization of [
    { isOwned: () => false, isSlotUnlocked: () => undefined, getSlotRequirements: () => null },
    { isOwned: () => false, isSlotUnlocked: () => null, getSlotRequirements: () => null },
    { isOwned: () => false, isSlotUnlocked: () => 'unlocked', getSlotRequirements: () => null },
    { isOwned: () => false, isSlotUnlocked: () => 1, getSlotRequirements: () => null },
    { isOwned: () => false, isSlotUnlocked: true, getSlotRequirements: () => null },
  ]) {
    const { grid } = createShopHarness({
      slot: 'top',
      progressionSys: { level: 20, coins: 1000 },
      avatarCustomization,
    });
    assert.ok(grid.children.length > 0);
    for (const card of grid.children) {
      const { button } = getCardParts(card);
      assert.equal(button.textContent, 'Reputation locked');
      assert.equal(button.disabled, true);
    }
  }
});

test('missing isOwned method treats items as unowned without throwing', () => {
  const { grid } = createShopHarness({
    slot: 'hair',
    progressionSys: { level: 20, coins: 1000 },
    avatarCustomization: {
      isSlotUnlocked: () => true,
      getSlotRequirements: () => null,
    },
  });

  assert.ok(grid.children.length > 0);
  const firstItem = getCardParts(grid.children[0]);
  assert.equal(firstItem.costText, '0 coins');
  assert.equal(firstItem.button.textContent, 'Buy');
  assert.equal(firstItem.button.disabled, false);
});
