import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QuestSystem, DEFAULT_NON_PRESTIGE_QUESTS } from '../../src/systems/QuestSystem.js';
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

  it('exports an empty frozen DEFAULT_NON_PRESTIGE_QUESTS constant', () => {
    assert.deepEqual(DEFAULT_NON_PRESTIGE_QUESTS, []);
    assert.equal(Object.isFrozen(DEFAULT_NON_PRESTIGE_QUESTS), true);
  });

  it('rejects prestige reset below threshold without altering quests or notifying UI', () => {
    const { questSys, ui } = createReadyQuestSystem();
    questSys.questsCompletedThisCycle = questSys.PRESTIGE_THRESHOLD - 1;
    ui.calls.length = 0;

    const result = questSys.prestigeResetQuests();

    assert.equal(result.ok, false);
    assert.match(result.reason, /Complete 5 quests before prestiging \(4 done\)/);
    assert.equal(questSys.questsCompletedThisCycle, 4);
    assert.equal(questSys.quests.get('quest-planet').completed, true);
    assert.equal(ui.calls.length, 0);
  });

  it('clears cycle counter, notifies UI, and makes planet-guardian interactable again', () => {
    const { questSys, ui } = createReadyQuestSystem();
    const planetGuardian = { npcType: 'planet-guardian' };
    assert.equal(questSys.interact(planetGuardian), null);

    ui.calls.length = 0;
    const result = questSys.prestigeResetQuests();

    assert.equal(result.ok, true);
    assert.equal(questSys.questsCompletedThisCycle, 0);
    assert.equal(ui.calls.length, 1);
    assert.equal(ui.calls[0].type, 'setQuests');

    for (const q of questSys.quests.values()) {
      assert.equal(q.completed, false, `expected ${q.id} to be uncompleted`);
      assert.equal(q.currentStepIndex, 0, `expected ${q.id} currentStepIndex to reset`);
      assert.ok(
        q.steps.every((s) => s.completed === false),
        `expected all steps in ${q.id} to be reset`
      );
    }

    const step = questSys.interact(planetGuardian);
    assert.ok(step, 'expected planet-guardian to offer quest-planet step after prestige');
    assert.equal(step.questId, 'quest-planet');
    assert.equal(step.id, 'planet-arrival');
  });

  it('pairs with ProgressionSystem.prestige() to increment prestigeLevel while resetting all quests', () => {
    const { questSys, progressionSys } = createReadyQuestSystem();
    progressionSys.coins = 150;
    progressionSys.level = 3;
    progressionSys.reputation.set('boss', 40);

    const prestigeResult = progressionSys.prestige();
    const resetResult = questSys.prestigeResetQuests();

    assert.equal(prestigeResult.prestigeLevel, 1);
    assert.equal(progressionSys.prestigeLevel, 1);
    assert.equal(prestigeResult.stardustAwarded, 10);
    assert.equal(progressionSys.stardust, 10);
    assert.equal(prestigeResult.multiplier, 1.2);

    assert.equal(resetResult.ok, true);
    assert.equal(resetResult.questsReset, QUESTS.length);
    assert.equal(questSys.questsCompletedThisCycle, 0);
    assert.equal(questSys.quests.get('quest-planet').completed, false);

    // Player keeps progression stats across prestige reset.
    assert.equal(progressionSys.coins, 150);
    assert.equal(progressionSys.level, 3);
    assert.equal(progressionSys.getReputation('boss'), 40);
  });

  it('supports custom preserveQuests iterables (Set, multiple IDs, unknown IDs)', () => {
    const { questSys } = createReadyQuestSystem();
    const preserveQuests = new Set(['quest-planet', 'quest-temple', 'nonexistent-quest']);

    const result = questSys.prestigeResetQuests({ preserveQuests });

    assert.equal(result.ok, true);
    assert.equal(result.questsReset, QUESTS.length - 2);
    assert.equal(questSys.quests.get('quest-planet').completed, true);
    assert.equal(questSys.quests.get('quest-temple').completed, true);
    assert.equal(questSys.quests.get('quest-musician').completed, false);
    assert.equal(questSys.quests.get('quest-scientists').completed, false);
  });

  it('still excludes quest-planet completion from the street-quest cycle counter', () => {
    const ui = createMockUI();
    const progressionSys = new ProgressionSystem();
    const questSys = new QuestSystem(ui, progressionSys);

    questSys.completeStep('quest-planet', 'planet-arrival');

    assert.equal(questSys.quests.get('quest-planet').completed, true);
    assert.equal(questSys.questsCompletedThisCycle, 0);
  });
});
