import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QuestSystem } from '../../src/systems/QuestSystem.js';
import { ProgressionSystem } from '../../src/systems/ProgressionSystem.js';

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

function createQuestSystem() {
  const ui = createMockUI();
  const progressionSys = new ProgressionSystem();
  const questSys = new QuestSystem(ui, progressionSys);
  return { questSys, progressionSys, ui };
}

function getStep(questSys, questId, stepId) {
  return questSys.quests.get(questId).steps.find((s) => s.id === stepId);
}

describe('QuestSystem branch completion (#94)', () => {
  it('marks only the answered choice step completed and skips unchosen branches distinctly', () => {
    const { questSys, progressionSys } = createQuestSystem();

    // Advance normally to the boss choice step (index 1).
    questSys.completeStep('quest-employee', 'office-worker-2');
    assert.equal(questSys.getActiveStep('quest-employee').id, 'boss');

    const result = questSys.selectNextStep(
      'quest-employee',
      'office-worker-promoted',
      'promote'
    );

    assert.ok(result);
    assert.equal(result.id, 'office-worker-promoted');
    assert.equal(result.branchTag, 'promote');
    assert.equal(questSys.getBranch('quest-employee'), 'promote');
    assert.equal(progressionSys.getReputation('boss'), 25);

    // Prior step and answered choice step are completed, not skipped.
    const intro = getStep(questSys, 'quest-employee', 'office-worker-2');
    const boss = getStep(questSys, 'quest-employee', 'boss');
    assert.equal(intro.completed, true);
    assert.equal(intro.skipped, false);
    assert.equal(boss.completed, true);
    assert.equal(boss.skipped, false);

    // Target step of the chosen branch is active (not completed, not skipped).
    const promoted = getStep(questSys, 'quest-employee', 'office-worker-promoted');
    assert.equal(promoted.completed, false);
    assert.equal(promoted.skipped, false);
    assert.equal(questSys.getActiveStep('quest-employee').id, 'office-worker-promoted');

    // Unchosen branch steps MUST NOT be marked completed; they are marked skipped.
    for (const unchosenId of ['office-worker-demoted', 'boss-silent', 'office-worker-silent']) {
      const step = getStep(questSys, 'quest-employee', unchosenId);
      assert.equal(step.completed, false, `${unchosenId} should not be marked completed`);
      assert.equal(step.skipped, true, `${unchosenId} should be marked skipped`);
    }

    // Terminal step stays uncompleted and unskipped until reached.
    const terminal = getStep(questSys, 'quest-employee', 'office-worker-completed');
    assert.equal(terminal.completed, false);
    assert.equal(terminal.skipped, false);

    // Branch metadata records chosen and unchosen branches distinctly.
    const flags = questSys.branchFlags.get('quest-employee');
    assert.equal(flags.branch, 'promote');
    assert.equal(flags.branchStep, 'office-worker-promoted');
    assert.deepEqual(flags.choices.boss.branch, 'promote');
    assert.deepEqual(flags.choices.boss.chosenStep, 'office-worker-promoted');
    assert.deepEqual(flags.choices.boss.unchosenBranches, ['apologize', 'silent']);
    assert.deepEqual(flags.choices.boss.unchosenSteps, [
      'office-worker-demoted',
      'boss-silent',
      'office-worker-silent',
    ]);

    // Progress counts only actually completed steps, not skipped branches.
    assert.deepEqual(questSys.getProgress('quest-employee'), {
      total: 7,
      done: 2,
      skipped: 3,
      completed: false,
    });
  });

  it('completes the chosen branch path linearly without marking unchosen branches completed', () => {
    const { questSys } = createQuestSystem();
    questSys.completeStep('quest-employee', 'office-worker-2');
    questSys.selectNextStep('quest-employee', 'office-worker-promoted', 'promote');

    // Player reads and completes the chosen branch step.
    const officeWorker = { npcType: 'office-worker' };
    const nextDialogue = questSys.interact(officeWorker);
    assert.equal(nextDialogue.id, 'office-worker-promoted');

    questSys.completeStep('quest-employee', 'office-worker-promoted');
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-promoted').completed, true);
    // Skips over the unchosen branch steps to reach the terminal step.
    assert.equal(questSys.getActiveStep('quest-employee').id, 'office-worker-completed');

    questSys.completeStep('quest-employee', 'office-worker-completed');
    assert.equal(questSys.quests.get('quest-employee').completed, true);

    for (const unchosenId of ['office-worker-demoted', 'boss-silent', 'office-worker-silent']) {
      const step = getStep(questSys, 'quest-employee', unchosenId);
      assert.equal(step.completed, false, `${unchosenId} must remain uncompleted after quest finishes`);
      assert.equal(step.skipped, true, `${unchosenId} must remain skipped after quest finishes`);
    }

    assert.deepEqual(questSys.getProgress('quest-employee'), {
      total: 7,
      done: 4,
      skipped: 3,
      completed: true,
    });
  });

  it('keeps the silent follow-up step playable when selecting the silent branch', () => {
    const { questSys, progressionSys } = createQuestSystem();
    questSys.completeStep('quest-employee', 'office-worker-2');
    questSys.selectNextStep('quest-employee', 'boss-silent', 'silent');

    assert.equal(progressionSys.getReputation('boss'), 0);
    assert.equal(progressionSys.getReputation('office-worker'), 0);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-promoted').completed, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-promoted').skipped, true);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-demoted').completed, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-demoted').skipped, true);
    assert.equal(getStep(questSys, 'quest-employee', 'boss-silent').completed, false);
    assert.equal(getStep(questSys, 'quest-employee', 'boss-silent').skipped, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-silent').completed, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-silent').skipped, false);

    questSys.completeStep('quest-employee', 'boss-silent');
    assert.equal(questSys.getActiveStep('quest-employee').id, 'office-worker-silent');
  });

  it('clears skipped flags and branch history on prestige reset so other branches can be played', () => {
    const { questSys } = createQuestSystem();
    questSys.completeStep('quest-employee', 'office-worker-2');
    questSys.selectNextStep('quest-employee', 'office-worker-promoted', 'promote');
    questSys.completeStep('quest-employee', 'office-worker-promoted');
    questSys.completeStep('quest-employee', 'office-worker-completed');

    questSys.questsCompletedThisCycle = questSys.PRESTIGE_THRESHOLD;
    const reset = questSys.prestigeResetQuests();
    assert.equal(reset.ok, true);
    assert.equal(questSys.getBranch('quest-employee'), undefined);
    assert.equal(questSys.branchFlags.has('quest-employee'), false);

    for (const step of questSys.quests.get('quest-employee').steps) {
      assert.equal(step.completed, false, `${step.id} completed should reset`);
      assert.equal(step.skipped, false, `${step.id} skipped should reset`);
    }

    // Replay and take a different branch in the new cycle.
    questSys.completeStep('quest-employee', 'office-worker-2');
    const secondRun = questSys.selectNextStep(
      'quest-employee',
      'office-worker-demoted',
      'apologize'
    );
    assert.equal(secondRun.id, 'office-worker-demoted');
    assert.equal(questSys.getBranch('quest-employee'), 'apologize');
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-promoted').skipped, true);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-promoted').completed, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-demoted').skipped, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-demoted').completed, false);
  });
});
