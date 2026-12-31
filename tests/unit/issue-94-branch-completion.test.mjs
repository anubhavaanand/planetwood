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

describe('QuestSystem branch completion edge cases (#94)', () => {
  it('supports multiple choice steps in a single quest without cross-contaminating branches', () => {
    const { questSys } = createQuestSystem();
    questSys.quests.set('quest-multi-choice', {
      id: 'quest-multi-choice',
      description: 'Multi-choice test quest',
      color: '#123456',
      currentStepIndex: 0,
      completed: false,
      steps: [
        {
          id: 'choice-1',
          npc: 'npc-a',
          ordered: true,
          texts: ['First choice'],
          choices: [
            { label: 'Go A1', tag: 'a1', nextStep: 'step-a1' },
            { label: 'Go B1', tag: 'b1', nextStep: 'step-b1' },
          ],
          completed: false,
          skipped: false,
        },
        { id: 'step-a1', npc: 'npc-a', ordered: true, texts: ['A1'], completed: false, skipped: false },
        { id: 'step-b1', npc: 'npc-a', ordered: true, texts: ['B1'], completed: false, skipped: false },
        {
          id: 'choice-2',
          npc: 'npc-b',
          ordered: true,
          texts: ['Second choice'],
          choices: [
            { label: 'Go A2', tag: 'a2', nextStep: 'step-a2' },
            { label: 'Go B2', tag: 'b2', nextStep: 'step-b2' },
          ],
          completed: false,
          skipped: false,
        },
        { id: 'step-a2', npc: 'npc-b', ordered: true, texts: ['A2'], completed: false, skipped: false },
        { id: 'step-b2', npc: 'npc-b', ordered: true, texts: ['B2'], completed: false, skipped: false },
        { id: 'ending', npc: 'npc-c', ordered: true, texts: ['End'], completed: false, skipped: false },
      ],
    });

    // First decision: choose a1.
    const r1 = questSys.selectNextStep('quest-multi-choice', 'step-a1', 'a1');
    assert.equal(r1.id, 'step-a1');
    assert.equal(getStep(questSys, 'quest-multi-choice', 'choice-1').completed, true);
    assert.equal(getStep(questSys, 'quest-multi-choice', 'step-a1').completed, false);
    assert.equal(getStep(questSys, 'quest-multi-choice', 'step-a1').skipped, false);
    assert.equal(getStep(questSys, 'quest-multi-choice', 'step-b1').completed, false);
    assert.equal(getStep(questSys, 'quest-multi-choice', 'step-b1').skipped, true);

    // Downstream choice-2 and its branches MUST remain untouched.
    for (const id of ['choice-2', 'step-a2', 'step-b2', 'ending']) {
      assert.equal(getStep(questSys, 'quest-multi-choice', id).completed, false, `${id} should not be completed`);
      assert.equal(getStep(questSys, 'quest-multi-choice', id).skipped, false, `${id} should not be skipped`);
    }

    // Complete step-a1 and confirm linear progression lands on choice-2.
    questSys.completeStep('quest-multi-choice', 'step-a1');
    assert.equal(questSys.getActiveStep('quest-multi-choice').id, 'choice-2');

    // Second decision: choose b2.
    const r2 = questSys.selectNextStep('quest-multi-choice', 'step-b2', 'b2');
    assert.equal(r2.id, 'step-b2');
    assert.equal(getStep(questSys, 'quest-multi-choice', 'step-a2').completed, false);
    assert.equal(getStep(questSys, 'quest-multi-choice', 'step-a2').skipped, true);
    assert.equal(getStep(questSys, 'quest-multi-choice', 'step-b2').completed, false);
    assert.equal(getStep(questSys, 'quest-multi-choice', 'step-b2').skipped, false);

    // Both choices are recorded distinctly without losing the first decision.
    const flags = questSys.branchFlags.get('quest-multi-choice');
    assert.deepEqual(flags.choices['choice-1'], {
      branch: 'a1',
      chosenStep: 'step-a1',
      unchosenBranches: ['b1'],
      unchosenSteps: ['step-b1'],
    });
    assert.deepEqual(flags.choices['choice-2'], {
      branch: 'b2',
      chosenStep: 'step-b2',
      unchosenBranches: ['a2'],
      unchosenSteps: ['step-a2'],
    });
    assert.deepEqual(flags.unchosenBranches, ['b1', 'a2']);
    assert.deepEqual(flags.unchosenSteps, ['step-b1', 'step-a2']);

    // Complete step-b2 -> lands on ending -> completes quest.
    questSys.completeStep('quest-multi-choice', 'step-b2');
    assert.equal(questSys.getActiveStep('quest-multi-choice').id, 'ending');
    questSys.completeStep('quest-multi-choice', 'ending');
    assert.equal(questSys.quests.get('quest-multi-choice').completed, true);
    assert.deepEqual(questSys.getProgress('quest-multi-choice'), {
      total: 7,
      done: 5,
      skipped: 2,
      completed: true,
    });
  });

  it('keeps same-branch steps active and skips unchosen explicit branch steps even when interleaved', () => {
    const { questSys } = createQuestSystem();
    questSys.quests.set('quest-interleaved', {
      id: 'quest-interleaved',
      description: 'Interleaved explicit branches',
      color: '#654321',
      currentStepIndex: 0,
      completed: false,
      steps: [
        {
          id: 'start',
          npc: 'npc-a',
          ordered: true,
          texts: ['Choose'],
          choices: [
            { label: 'Alpha', tag: 'alpha', nextStep: 'alpha-1' },
            { label: 'Beta', tag: 'beta', nextStep: 'beta-1' },
          ],
          completed: false,
          skipped: false,
        },
        { id: 'alpha-1', npc: 'npc-a', branch: 'alpha', ordered: true, texts: ['A1'], completed: false, skipped: false },
        { id: 'beta-1', npc: 'npc-a', branch: 'beta', ordered: true, texts: ['B1'], completed: false, skipped: false },
        { id: 'alpha-2', npc: 'npc-b', branch: 'alpha', ordered: true, texts: ['A2'], completed: false, skipped: false },
        { id: 'beta-2', npc: 'npc-b', branch: 'beta', ordered: true, texts: ['B2'], completed: false, skipped: false },
        { id: 'end', npc: 'npc-c', ordered: true, texts: ['End'], completed: false, skipped: false },
      ],
    });

    questSys.selectNextStep('quest-interleaved', 'alpha-1', 'alpha');

    assert.equal(getStep(questSys, 'quest-interleaved', 'alpha-1').skipped, false);
    assert.equal(getStep(questSys, 'quest-interleaved', 'alpha-2').skipped, false);
    assert.equal(getStep(questSys, 'quest-interleaved', 'beta-1').skipped, true);
    assert.equal(getStep(questSys, 'quest-interleaved', 'beta-1').completed, false);
    assert.equal(getStep(questSys, 'quest-interleaved', 'beta-2').skipped, true);
    assert.equal(getStep(questSys, 'quest-interleaved', 'beta-2').completed, false);

    questSys.completeStep('quest-interleaved', 'alpha-1');
    assert.equal(questSys.getActiveStep('quest-interleaved').id, 'alpha-2');
    questSys.completeStep('quest-interleaved', 'alpha-2');
    assert.equal(questSys.getActiveStep('quest-interleaved').id, 'end');
  });

  it('handles repeat selection idempotently for same branch and rejects switching branches', () => {
    const { questSys, progressionSys } = createQuestSystem();
    let receivedCount = 0;
    questSys.onItemReceived = () => {
      receivedCount++;
    };

    questSys.completeStep('quest-employee', 'office-worker-2');

    const first = questSys.selectNextStep('quest-employee', 'office-worker-promoted', 'promote');
    const second = questSys.selectNextStep('quest-employee', 'office-worker-promoted', 'promote');
    const attemptSwitch = questSys.selectNextStep('quest-employee', 'office-worker-demoted', 'apologize');

    assert.equal(first.id, 'office-worker-promoted');
    assert.equal(second.id, 'office-worker-promoted');
    assert.equal(attemptSwitch, null);

    // Rewards and item callbacks must only fire once.
    assert.equal(progressionSys.getReputation('boss'), 25);
    assert.equal(progressionSys.getReputation('office-worker'), 0);
    assert.equal(receivedCount, 1);

    // Branch metadata must stay clean without duplicate entries or overwrite.
    assert.equal(questSys.getBranch('quest-employee'), 'promote');
    const flags = questSys.branchFlags.get('quest-employee');
    assert.deepEqual(flags.choices.boss.unchosenBranches, ['apologize', 'silent']);
    assert.deepEqual(flags.unchosenBranches, ['apologize', 'silent']);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-promoted').completed, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-demoted').completed, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-demoted').skipped, true);
  });

  it('returns null without mutating state for invalid questId, nextStepId, or mismatched branchTag', () => {
    const { questSys, progressionSys, ui } = createQuestSystem();
    questSys.completeStep('quest-employee', 'office-worker-2');
    ui.calls.length = 0;

    assert.equal(questSys.selectNextStep('nonexistent-quest', 'office-worker-promoted', 'promote'), null);
    assert.equal(questSys.selectNextStep('quest-employee', 'nonexistent-step', 'promote'), null);
    assert.equal(questSys.selectNextStep(null, 'office-worker-promoted', 'promote'), null);
    assert.equal(questSys.selectNextStep('quest-employee', null, 'promote'), null);
    assert.equal(questSys.selectNextStep('quest-employee', undefined, 'promote'), null);
    assert.equal(questSys.selectNextStep('quest-employee', 'office-worker-promoted', 'apologize'), null);

    assert.equal(questSys.getBranch('quest-employee'), undefined);
    assert.equal(questSys.branchFlags.size, 0);
    assert.equal(progressionSys.getReputation('boss'), 0);
    assert.equal(progressionSys.getReputation('office-worker'), 0);
    assert.equal(questSys.getActiveStep('quest-employee').id, 'boss');
    assert.equal(ui.calls.length, 0);
    for (const id of ['boss', 'office-worker-promoted', 'office-worker-demoted', 'boss-silent', 'office-worker-silent']) {
      assert.equal(getStep(questSys, 'quest-employee', id).completed, false);
      assert.equal(getStep(questSys, 'quest-employee', id).skipped, false);
    }
  });

  it('infers branchTag from the matching choice entry when omitted', () => {
    const { questSys, progressionSys } = createQuestSystem();
    questSys.completeStep('quest-employee', 'office-worker-2');

    const result = questSys.selectNextStep('quest-employee', 'office-worker-demoted');
    assert.ok(result);
    assert.equal(result.branchTag, 'apologize');
    assert.equal(questSys.getBranch('quest-employee'), 'apologize');
    assert.equal(progressionSys.getReputation('office-worker'), 10);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-promoted').skipped, true);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-promoted').completed, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-demoted').skipped, false);
    assert.equal(getStep(questSys, 'quest-employee', 'office-worker-demoted').completed, false);
  });

  it('produces JSON-serializable branchFlags and step states that round-trip cleanly', () => {
    const { questSys } = createQuestSystem();
    questSys.completeStep('quest-employee', 'office-worker-2');
    questSys.selectNextStep('quest-employee', 'office-worker-promoted', 'promote');

    const q = questSys.quests.get('quest-employee');
    const serialized = JSON.stringify({
      branchFlags: Object.fromEntries(questSys.branchFlags),
      currentStepIndex: q.currentStepIndex,
      completed: q.completed,
      steps: q.steps.map((s) => ({
        id: s.id,
        completed: s.completed,
        skipped: s.skipped,
      })),
    });

    const parsed = JSON.parse(serialized);
    const { questSys: restored } = createQuestSystem();
    restored.branchFlags = new Map(Object.entries(parsed.branchFlags));
    const rq = restored.quests.get('quest-employee');
    rq.currentStepIndex = parsed.currentStepIndex;
    rq.completed = parsed.completed;
    parsed.steps.forEach((savedStep, idx) => {
      rq.steps[idx].completed = savedStep.completed;
      rq.steps[idx].skipped = savedStep.skipped;
    });

    assert.equal(restored.getBranch('quest-employee'), 'promote');
    assert.equal(restored.getActiveStep('quest-employee').id, 'office-worker-promoted');
    assert.deepEqual(restored.getProgress('quest-employee'), {
      total: 7,
      done: 2,
      skipped: 3,
      completed: false,
    });
    assert.deepEqual(
      restored.branchFlags.get('quest-employee'),
      questSys.branchFlags.get('quest-employee')
    );
    // Repeat-selection protection still holds after rehydration.
    assert.equal(restored.selectNextStep('quest-employee', 'office-worker-demoted', 'apologize'), null);
  });
});
