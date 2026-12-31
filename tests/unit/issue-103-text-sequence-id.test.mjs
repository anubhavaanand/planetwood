import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      try {
        return nextResolve(specifier, context);
      } catch {
        return { url: 'data:text/javascript,export default {};', shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

function createMockElement(tagName) {
  return {
    tagName,
    id: '',
    textContent: '',
    style: {},
    attributes: {},
    listeners: {},
    children: [],
    parentNode: null,
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    },
    addEventListener(event, handler) {
      this.listeners[event] = handler;
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
  };
}

function createDialogueSystem() {
  const body = createMockElement('body');
  globalThis.document = {
    body,
    createElement: createMockElement,
  };
  return new DialogueSystem(null, null, null);
}

const { DialogueSystem } = await import('../../src/systems/DialogueSystem.js');

describe('DialogueSystem.showTextSequence step id (#103)', () => {
  it('assigns a defined step.id on currentStep', () => {
    const ds = createDialogueSystem();
    const npc = { npcType: 'planet-guardian', questId: 'quest-1' };

    ds.showTextSequence(npc, ['Hello traveler.']);

    assert.equal(typeof ds.currentStep.id, 'string');
    assert.ok(ds.currentStep.id.length > 0);
  });

  it('passes a defined stepId to onStepComplete when advance() finishes', () => {
    const ds = createDialogueSystem();
    const npc = { npcType: 'boss', questId: 'quest-2' };
    const completed = [];
    let sequenceDone = false;

    ds.onStepComplete = (questId, stepId) => completed.push({ questId, stepId });
    ds.showTextSequence(npc, ['Welcome!'], () => {
      sequenceDone = true;
    });

    ds.advance();

    assert.equal(completed.length, 1);
    assert.equal(completed[0].questId, 'quest-2');
    assert.notEqual(completed[0].stepId, undefined);
    assert.equal(completed[0].stepId, 'text-sequence');
    assert.equal(sequenceDone, true);
  });
});
