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

test('confirming inline dialog activates prestige once and resets confirmation state', () => {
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
    const confirmBar = ui.panel.querySelector('#checklist-prestige-confirm');
    const confirmYesBtn = ui.panel.querySelector('#checklist-prestige-confirm-yes');
    const cancelBtn = ui.panel.querySelector('#checklist-prestige-cancel');

    prestigeBtn.click();
    assert.equal(cancelBtn.focused, true, 'focus should default to Cancel to prevent accidental Enter reset');

    confirmYesBtn.click();
    assert.equal(activated, 1, 'confirming should invoke onPrestigeActivate once');
    assert.equal(confirmBar.style.display, 'none', 'confirmation dialog should hide after confirm');
    assert.equal(prestigeBtn.getAttribute('aria-expanded'), 'false');

    // A stale second click on confirm must not fire prestige again.
    confirmYesBtn.click();
    assert.equal(activated, 1, 'confirm button must be inert when confirmation is closed');
  } finally {
    env.restore();
  }
});

test('confirming without onPrestigeActivate or questSys does not throw', () => {
  const env = setupMockDocument();
  try {
    const ui = new QuestUI({}, {}, {});
    ui._prestigeAvailable = true;
    ui.showPanel();

    const prestigeBtn = ui.panel.querySelector('#checklist-prestige');
    const confirmYesBtn = ui.panel.querySelector('#checklist-prestige-confirm-yes');

    prestigeBtn.click();
    assert.doesNotThrow(() => confirmYesBtn.click());
    assert.equal(ui._prestigeConfirmOpen, false);
  } finally {
    env.restore();
  }
});

test('rapid repeated clicks on prestige button never bypass confirmation', () => {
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
    prestigeBtn.click();
    prestigeBtn.click();

    assert.equal(activated, 0);
    assert.equal(ui._prestigeConfirmOpen, true);
  } finally {
    env.restore();
  }
});

test('Escape key inside confirmation cancels cleanly without activating prestige', () => {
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
    const confirmBar = ui.panel.querySelector('#checklist-prestige-confirm');

    prestigeBtn.click();
    assert.equal(confirmBar.style.display, '');

    let prevented = false;
    let stopped = false;
    confirmBar.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
    });

    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(activated, 0);
    assert.equal(confirmBar.style.display, 'none');
    assert.equal(prestigeBtn.getAttribute('aria-expanded'), 'false');
  } finally {
    env.restore();
  }
});

test('hidePanel resets pending confirmation so reopening requires fresh confirmation', () => {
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
    const confirmBar = ui.panel.querySelector('#checklist-prestige-confirm');
    const confirmYesBtn = ui.panel.querySelector('#checklist-prestige-confirm-yes');

    prestigeBtn.click();
    assert.equal(confirmBar.style.display, '');

    ui.hidePanel();
    assert.equal(confirmBar.style.display, 'none');
    assert.equal(ui._prestigeConfirmOpen, false);

    ui.showPanel();
    assert.equal(confirmBar.style.display, 'none');
    confirmYesBtn.click();
    assert.equal(activated, 0);
  } finally {
    env.restore();
  }
});

test('disabling prestige availability cancels confirmation and ignores requests', () => {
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
    const confirmBar = ui.panel.querySelector('#checklist-prestige-confirm');
    const confirmYesBtn = ui.panel.querySelector('#checklist-prestige-confirm-yes');

    prestigeBtn.click();
    assert.equal(ui._prestigeConfirmOpen, true);

    ui._prestigeAvailable = false;
    ui._renderList();
    assert.equal(prestigeBtn.style.display, 'none');
    assert.equal(confirmBar.style.display, 'none');
    assert.equal(ui._prestigeConfirmOpen, false);

    // Calling confirm or requesting confirmation while unavailable must no-op.
    prestigeBtn.click();
    confirmYesBtn.click();
    assert.equal(ui._prestigeConfirmOpen, false);
    assert.equal(activated, 0);
  } finally {
    env.restore();
  }
});

test('dispose removes panel and confirmation dialog from DOM', () => {
  const env = setupMockDocument();
  try {
    const ui = new QuestUI({}, {}, {});
    assert.equal(env.body.children.length, 2);
    ui.dispose();
    assert.equal(env.body.children.length, 0);
  } finally {
    env.restore();
  }
});
