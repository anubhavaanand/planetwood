import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QuestSystem } from '../../src/systems/QuestSystem.js';
import { ProgressionSystem } from '../../src/systems/ProgressionSystem.js';
import { QUESTS } from '../../src/data/quests.js';

function createMockUI() {
  const calls = [];
  return {
    calls,
    setQuests(quests) {
      calls.push({ type: 'setQuests', size: quests.size });
    },
    onQuestCompleted: null,
  };
}

function createReadyQuestSystem() {
  const ui = createMockUI();
  const progressionSys = new ProgressionSystem();
  const questSys = new QuestSystem(ui, progressionSys);

  // Mark every quest (including quest-planet) as completed.
  for (const q of questSys.quests.values()) {
    q.completed = true;
    q.currentStepIndex = q.steps.length;
    for (const step of q.steps) {
      step.completed = true;
    }
  }
  questSys.questsCompletedThisCycle = questSys.PRESTIGE_THRESHOLD;

  return { questSys, progressionSys, ui };
}

describe('QuestSystem.prestigeResetQuests (#95)', () => {
  it('resets quest-planet along with all street quests by default', () => {
    const { questSys } = createReadyQuestSystem();

    const result = questSys.prestigeResetQuests();

    assert.equal(result.ok, true);
    assert.equal(result.questsReset, QUESTS.length);

    const planet = questSys.quests.get('quest-planet');
    assert.equal(planet.completed, false);
    assert.equal(planet.currentStepIndex, 0);
    assert.ok(planet.steps.every((s) => s.completed === false));
  });

  it('preserves quest-planet when explicitly listed in preserveQuests', () => {
    const { questSys } = createReadyQuestSystem();

    const result = questSys.prestigeResetQuests({ preserveQuests: ['quest-planet'] });

    assert.equal(result.ok, true);
    assert.equal(result.questsReset, QUESTS.length - 1);

    const planet = questSys.quests.get('quest-planet');
    assert.equal(planet.completed, true);
    assert.equal(planet.currentStepIndex, planet.steps.length);
    assert.ok(planet.steps.every((s) => s.completed === true));

    const caveman = questSys.quests.get('quest-caveman');
    assert.equal(caveman.completed, false);
    assert.equal(caveman.currentStepIndex, 0);
  });
});
