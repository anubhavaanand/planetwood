import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Stub bare 'three' imports so QuestUI.js can be imported directly without node_modules.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      return { url: 'data:text/javascript,export default {};', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

function createMockElement(tagName) {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  let textContent = '';
  let innerHTML = '';

  const el = {
    tagName: tagName.toUpperCase(),
    id: '',
    type: '',
    style: {},
    parentNode: null,
    children,
    focused: false,
    get textContent() {
      return textContent;
    },
    set textContent(value) {
      textContent = String(value);
      children.length = 0;
    },
    get innerHTML() {
      return innerHTML;
    },
    set innerHTML(value) {
      innerHTML = String(value);
      if (innerHTML === '') children.length = 0;
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = el;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx !== -1) {
        children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    remove() {
      if (el.parentNode) el.parentNode.removeChild(el);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const handlers = listeners.get(event.type) || [];
      for (const fn of handlers) fn(event);
    },
    click() {
      el.dispatchEvent({
        type: 'click',
        preventDefault() {},
        stopPropagation() {},
      });
    },
    focus() {
      el.focused = true;
    },
    querySelector(selector) {
      if (selector.startsWith('#')) {
        const targetId = selector.slice(1);
        const search = (node) => {
          for (const child of node.children) {
            if (child.id === targetId) return child;
            const found = search(child);
            if (found) return found;
          }
          return null;
        };
        return search(el);
      }
      return null;
    },
  };
  return el;
}

function setupMockDocument() {
  const body = createMockElement('body');
  const prevDocument = globalThis.document;
  const prevConfirm = globalThis.confirm;
  globalThis.document = {
    body,
    createElement: (tag) => createMockElement(tag),
  };
  return {
    body,
    restore() {
      globalThis.document = prevDocument;
      globalThis.confirm = prevConfirm;
    },
  };
}

const { QuestUI } = await import('../../src/systems/QuestUI.js');

test('first click on prestige button opens inline confirmation without activating or calling global confirm', () => {
  const env = setupMockDocument();
  let confirmCalled = false;
  globalThis.confirm = () => {
    confirmCalled = true;
    return true;
  };

  try {
    const ui = new QuestUI({}, {}, {});
    let activated = 0;
    ui.onPrestigeActivate = () => {
      activated++;
    };
    ui._prestigeAvailable = true;
    ui.showPanel();

    const prestigeBtn = ui.panel.querySelector('#checklist-prestige');
    assert.ok(prestigeBtn, 'prestige button should exist');

    prestigeBtn.click();

    assert.equal(confirmCalled, false, 'should not rely on blocking window.confirm()');
    assert.equal(activated, 0, 'first click must not activate prestige');

    const confirmBar = ui.panel.querySelector('#checklist-prestige-confirm');
    assert.ok(confirmBar, 'inline confirmation dialog should exist');
    assert.equal(confirmBar.style.display, '', 'inline confirmation dialog should be visible');
    assert.equal(prestigeBtn.getAttribute('aria-expanded'), 'true');
  } finally {
    env.restore();
  }
});

test('canceling inline confirmation aborts cleanly without activating prestige', () => {
  const env = setupMockDocument();
  try {
    const ui = new QuestUI({}, {}, {});
    let activated = 0;
    ui.onPrestigeActivate = () => {
      activated++;
    };
    ui._prestigeAvailable = true;
    ui.showPanel();

    const prestigeBtn = ui.panel.querySelector('#checklist-prestige');
    prestigeBtn.click();

    const confirmBar = ui.panel.querySelector('#checklist-prestige-confirm');
    const cancelBtn = ui.panel.querySelector('#checklist-prestige-cancel');
    assert.ok(confirmBar && cancelBtn, 'confirmation dialog and cancel button should exist');

    cancelBtn.click();

    assert.equal(activated, 0, 'canceling must not activate prestige');
    assert.equal(confirmBar.style.display, 'none', 'confirmation dialog should hide after cancel');
    assert.equal(prestigeBtn.getAttribute('aria-expanded'), 'false');
  } finally {
    env.restore();
  }
});
