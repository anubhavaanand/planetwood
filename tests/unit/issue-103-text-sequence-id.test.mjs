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

  it('uses a custom stepId when provided', () => {
    const ds = createDialogueSystem();
    const npc = { npcType: 'caveman', questId: 'quest-3' };
    const completed = [];

    ds.onStepComplete = (questId, stepId) => completed.push({ questId, stepId });
    ds.showTextSequence(npc, ['Prestige unlocked!'], null, 'prestige-intro');

    assert.equal(ds.currentStep.id, 'prestige-intro');

    ds.advance();

    assert.deepEqual(completed, [{ questId: 'quest-3', stepId: 'prestige-intro' }]);
  });

  it('falls back to text-sequence when stepId is omitted, undefined, or missing on step', () => {
    const ds = createDialogueSystem();
    const npc = { npcType: 'diver', questId: 'quest-4' };
    const completed = [];

    ds.onStepComplete = (questId, stepId) => completed.push({ questId, stepId });

    ds.showTextSequence(npc, ['Line A'], null, undefined);
    assert.equal(ds.currentStep.id, 'text-sequence');
    ds.advance();

    ds.showTextSequence(npc, ['Line B'], null, '');
    ds.advance();

    ds.showTextSequence(npc, ['Line C']);
    delete ds.currentStep.id;
    ds.advance();

    assert.deepEqual(completed, [
      { questId: 'quest-4', stepId: 'text-sequence' },
      { questId: 'quest-4', stepId: 'text-sequence' },
      { questId: 'quest-4', stepId: 'text-sequence' },
    ]);
  });

  it('handles an empty text sequence with a defined stepId', () => {
    const ds = createDialogueSystem();
    const npc = { npcType: 'musician', questId: 'quest-5' };
    const completed = [];
    let sequenceDone = false;

    ds.onStepComplete = (questId, stepId) => completed.push({ questId, stepId });
    ds.showTextSequence(npc, [], () => {
      sequenceDone = true;
    });

    assert.equal(ds.currentStep.id, 'text-sequence');
    assert.equal(ds.textEl.textContent, '');

    ds.advance();

    assert.deepEqual(completed, [{ questId: 'quest-5', stepId: 'text-sequence' }]);
    assert.equal(sequenceDone, true);
    assert.equal(ds.active, false);
  });

  it('preserves stepId across a multi-line sequence and completes on the final line', () => {
    const ds = createDialogueSystem();
    const npc = { npcType: 'oldwoman', questId: 'quest-6' };
    const completed = [];
    let sequenceDone = false;

    ds.onStepComplete = (questId, stepId) => completed.push({ questId, stepId });
    ds.showTextSequence(
      npc,
      ['First line', 'Second line', 'Third line'],
      () => {
        sequenceDone = true;
      },
      'multi-line-step',
    );

    assert.equal(ds.textEl.textContent, 'First line');
    assert.equal(ds.currentStep.id, 'multi-line-step');

    ds.advance();
    assert.equal(ds.textEl.textContent, 'Second line');
    assert.equal(completed.length, 0);
    assert.equal(sequenceDone, false);

    ds.advance();
    assert.equal(ds.textEl.textContent, 'Third line');
    assert.equal(completed.length, 0);
    assert.equal(sequenceDone, false);

    ds.advance();
    assert.deepEqual(completed, [{ questId: 'quest-6', stepId: 'multi-line-step' }]);
    assert.equal(sequenceDone, true);
    assert.equal(ds.active, false);
  });
});
