import { QUESTS, QUEST_LABELS, QUEST_NPC_TYPES } from '../data/quests.js';
import { ProgressionSystem } from './ProgressionSystem.js';

// Default quest IDs preserved across prestige resets.
// Empty by default so bonus encounters like `quest-planet` (the planet guardian)
// can be replayed after prestiging. Callers that want specific quests to stay
// completed across a cycle can pass `{ preserveQuests: [...] }` to
// `prestigeResetQuests()`.
export const DEFAULT_NON_PRESTIGE_QUESTS = Object.freeze([]);

// Tracks messenger-style delivery quest progress. Drives the checklist UI and
// hands out the next dialogue step to the DialogueSystem.
export class QuestSystem {
  constructor(ui, progressionSys) {
    this.ui = ui; // QuestUI instance
    this.progressionSys = progressionSys; // ProgressionSystem instance
    this.quests = new Map();
    this.activeNpcs = new Map(); // npcType -> NPC entity whose quest is active
    this.carriedQuests = new Map(); // modelId -> { stepId, questId } items the player carries
    this.onItemReceived = null;   // (extraData) => void, set by main -> DeliveryItemSystem.receiveItem
    this.onItemDelivered = null;  // (modelId) => void, set by main -> DeliveryItemSystem.deliverItem
    // Branch flags persist per quest: questId -> { branch: tag, ... } so later
    // steps/dialogue can reference which branch the player took.
    this.branchFlags = new Map();
    // Endgame (prestige) state: street quests completed in the current cycle.
    // quest-planet is a narrative bonus and does not count toward the threshold.
    this.questsCompletedThisCycle = 0;
    this.PRESTIGE_THRESHOLD = 5;
    this._initQuestState();
  }

  _initQuestState() {
    for (const q of QUESTS) {
      this.quests.set(q.id, {
        id: q.id,
        description: q.description,
        color: q.color,
        currentStepIndex: 0,
        completed: false,
        steps: q.steps.map((s) => ({
          id: s.id,
          npc: s.npc,
          ordered: s.ordered,
          branch: s.branch,
          texts: s.texts,
          branchTexts: s.branchTexts,
          choices: s.choices,
          extraData: s.extraData,
          completed: false,
          skipped: false,
        })),
      });
    }
    this.ui.setQuests(this.quests);
  }

  // Call once NPCs are loaded; links quest steps to the in-world NPC entities.
  registerNpc(npc) {
    const type = npc.npcType;
    for (const [stepNpcType] of Object.entries(QUEST_NPC_TYPES)) {
      if (stepNpcType === type) {
        // find all quest steps pointing at this npc type
        for (const q of this.quests.values()) {
          for (const step of q.steps) {
            if (step.npc === type && !step.completed && !step.skipped) {
              // mark first uncompleted step of each quest as "available" to this npc
              const existing = this.activeNpcs.get(type);
              if (!existing) {
                this.activeNpcs.set(type, npc);
                break;
              }
            }
          }
        }
      }
    }
  }

  // Resolve a next step after a player choice. Finds the step by id in the
  // given quest, sets it as the NPC's current step, and returns the step data
  // for the DialogueSystem to render. Marks only the answered choice step as
  // completed, records unchosen branch steps distinctly with `skipped = true`
  // (never `completed = true`), persists branch metadata per choice step, and
  // applies branch-specific reputation rewards once per decision.
  selectNextStep(questId, nextStepId, branchTag) {
    const q = this.quests.get(questId);
    if (!q || !nextStepId) return null;
    const targetIndex = q.steps.findIndex((s) => s.id === nextStepId);
    if (targetIndex === -1) return null;
    const step = q.steps[targetIndex];

    // Identify the choice step that owns this branch decision.
    const currentStep = q.steps[q.currentStepIndex];
    const choiceStep = currentStep?.choices?.some((c) => c.nextStep === nextStepId)
      ? currentStep
      : q.steps.find((s) => s.choices?.some((c) => c.nextStep === nextStepId)) || currentStep;

    const matchingChoices = Array.isArray(choiceStep?.choices)
      ? choiceStep.choices.filter((c) => c.nextStep === nextStepId)
      : [];
    // If the choice step defines choices for this target step and the caller
    // passed a mismatched branchTag, reject without mutating state.
    if (
      branchTag &&
      matchingChoices.length > 0 &&
      !matchingChoices.some((c) => c.tag === branchTag)
    ) {
      return null;
    }

    const chosenChoice =
      matchingChoices.find((c) => !branchTag || c.tag === branchTag) || null;
    const resolvedBranchTag = branchTag || chosenChoice?.tag;
    const choiceKey = choiceStep?.id;

    // Guard against repeat selection on the same choice step:
    // - Same branch/step: return the recorded step idempotently (no duplicate rewards).
    // - Different branch: reject so an already-decided choice cannot be overwritten.
    const existingFlags = this.branchFlags.get(questId) || {};
    const existingChoices = existingFlags.choices || {};
    if (choiceKey && existingChoices[choiceKey]) {
      const recorded = existingChoices[choiceKey];
      const recordedStep = q.steps.find((s) => s.id === recorded.chosenStep);
      if (!recordedStep) return null;
      if (
        recorded.chosenStep === nextStepId &&
        (!resolvedBranchTag || recorded.branch === resolvedBranchTag)
      ) {
        return {
          id: recordedStep.id,
          texts: this.getStepTexts(questId, recordedStep),
          choices: recordedStep.choices,
          extraData: recordedStep.extraData,
          questId: q.id,
          npcType: recordedStep.npc,
          branchTag: recorded.branch ?? undefined,
        };
      }
      return null;
    }

    // Handle item receipt/delivery for the choice step, since completeStep
    // is not called for steps with choices (DialogueSystem uses onStepChoice).
    const modelJustReceived = choiceStep?.extraData?.receiveModel;
    if (modelJustReceived && this.onItemReceived) {
      this.onItemReceived(choiceStep.extraData, choiceStep.id, questId);
      this.carriedQuests.set(modelJustReceived, { stepId: choiceStep.id, questId });
    }
    if (this.onItemDelivered) {
      const toDeliver = [];
      for (const [modelId, entry] of this.carriedQuests.entries()) {
        if (entry.questId === questId && modelId !== modelJustReceived) {
          toDeliver.push(modelId);
        }
      }
      for (const modelId of toDeliver) {
        this.onItemDelivered(modelId, this.carriedQuests.get(modelId)?.stepId, questId);
        this.carriedQuests.delete(modelId);
      }
    }

    // Apply branch-specific reputation rewards for the boss quest choice.
    const branchRewards = {
      promote: { npcType: 'boss', amount: 25 },
      apologize: { npcType: 'office-worker', amount: 10 },
      silent: null,
    };
    const reward = branchRewards[resolvedBranchTag];
    if (reward && this.progressionSys) {
      this.progressionSys.addReputation(reward.npcType, reward.amount);
    }

    // Identify unchosen choices/steps for this decision.
    const unchosenChoices = Array.isArray(choiceStep?.choices)
      ? choiceStep.choices.filter((c) => c.nextStep !== nextStepId)
      : [];
    const unchosenChoiceStepIds = unchosenChoices
      .map((c) => c.nextStep)
      .filter(Boolean);
    const unchosenBranchTags = unchosenChoices
      .map((c) => c.tag)
      .filter(Boolean);

    // Mark only the answered choice step as completed. The target step remains
    // uncompleted so DialogueSystem/interact can render it and let the player play it.
    if (choiceStep && choiceStep.id !== step.id) {
      choiceStep.completed = true;
      choiceStep.skipped = false;
    }
    step.completed = false;
    step.skipped = false;

    // Mark unchosen branch steps as `skipped = true` while keeping
    // `completed = false` so they are never falsely reported as completed.
    // Stop untagged continuation scanning at the next downstream choice step
    // (or the terminal step) to preserve multi-choice quests.
    const unchosenStepSet = new Set(unchosenChoiceStepIds);
    const unchosenTagSet = new Set(unchosenBranchTags);
    const choiceStepIndex = choiceStep ? q.steps.indexOf(choiceStep) : -1;
    const terminalIndex = q.steps.length - 1;
    const nextChoiceIndex =
      choiceStepIndex !== -1
        ? q.steps.findIndex(
            (s, i) => i > choiceStepIndex && Array.isArray(s.choices) && s.choices.length > 0
          )
        : -1;
    const branchEndIndex = nextChoiceIndex !== -1 ? nextChoiceIndex : terminalIndex;
    const skippedStepIds = [];
    let inUnchosenRun = false;

    q.steps.forEach((s, i) => {
      if (i === targetIndex || i === terminalIndex || s === choiceStep) {
        if (i === targetIndex) inUnchosenRun = false;
        return;
      }

      const isSameBranch = resolvedBranchTag && s.branch && s.branch === resolvedBranchTag;
      if (isSameBranch) {
        inUnchosenRun = false;
        return;
      }

      const isExplicitUnchosen =
        unchosenStepSet.has(s.id) || (s.branch && unchosenTagSet.has(s.branch));
      const isUnchosenContinuation =
        !s.branch &&
        choiceStepIndex !== -1 &&
        i > choiceStepIndex &&
        i < branchEndIndex &&
        inUnchosenRun;

      if (isExplicitUnchosen || isUnchosenContinuation) {
        inUnchosenRun = true;
        if (!s.completed) {
          s.skipped = true;
          skippedStepIds.push(s.id);
        }
      } else if (choiceStepIndex !== -1 && i > choiceStepIndex && i < branchEndIndex) {
        inUnchosenRun = false;
      }
    });

    // Persist branch tracking flags (plain JSON-serializable values).
    const flags = {
      ...existingFlags,
      choices: {
        ...existingChoices,
      },
    };
    if (resolvedBranchTag) {
      flags.branch = resolvedBranchTag;
      flags.branchStep = step.id;
    }
    if (choiceKey) {
      flags.choices[choiceKey] = {
        branch: resolvedBranchTag ?? null,
        chosenStep: step.id,
        unchosenBranches: [...unchosenBranchTags],
        unchosenSteps: [...new Set([...unchosenChoiceStepIds, ...skippedStepIds])],
      };
    }
    flags.unchosenBranches = [
      ...new Set([...(flags.unchosenBranches || []), ...unchosenBranchTags]),
    ];
    flags.unchosenSteps = [
      ...new Set([...(flags.unchosenSteps || []), ...unchosenChoiceStepIds, ...skippedStepIds]),
    ];
    this.branchFlags.set(questId, flags);

    q.currentStepIndex = targetIndex;

    // Find the NPC associated with this step's npc type
    const npc = this.activeNpcs.get(step.npc);
    if (npc) {
      npc.currentStep = step;
      npc.questId = questId;
      npc.displayName = npc.displayName || step.npc;
    }

    if (this.ui?.setQuests) {
      this.ui.setQuests(this.quests);
    }

    return {
      id: step.id,
      texts: this.getStepTexts(questId, step),
      choices: step.choices,
      extraData: step.extraData,
      questId: q.id,
      npcType: step.npc,
      branchTag: resolvedBranchTag,
    };
  }

  // Query which branch was taken for a quest (e.g. 'promote', 'apologize',
  // 'silent'). Returns undefined if no branch has been recorded.
  getBranch(questId) {
    const flags = this.branchFlags.get(questId);
    return flags ? flags.branch : undefined;
  }

  // Return the dialogue texts to use for a step, applying any branch-specific
  // override defined on the step's branchTexts map based on the recorded branch
  // flag for the given quest. Falls back to step.texts when no override exists
  // for the active branch.
  getStepTexts(questId, step) {
    const branch = this.getBranch(questId);
    if (branch && step.branchTexts && step.branchTexts[branch]) {
      return step.branchTexts[branch];
    }
    return step.texts;
  }

  // Attempt to start/advance dialogue with an NPC. Returns the dialogue step
  // (texts, extraData) or null if this NPC has nothing to say right now.
  interact(npc) {
    const type = npc.npcType;
    // find the quest + step this npc owns that is next-in-line
    for (const q of this.quests.values()) {
      if (q.completed) continue;
      const step = q.steps[q.currentStepIndex];
      if (!step || step.completed || step.skipped) continue;
      if (step.npc !== type) continue;

      // attach quest context to npc for the dialogue system
      npc.questId = q.id;
      npc.currentStep = step;
      npc.displayName = npc.displayName || step.npc;

      return {
        id: step.id,
        texts: this.getStepTexts(q.id, step),
        extraData: step.extraData,
        questId: q.id,
        npcType: step.npc,
      };
    }
    return null;
  }

  // Called by DialogueSystem when a step's dialogue finishes.
  completeStep(questId, stepId) {
    const q = this.quests.get(questId);
    if (!q || q.completed) return;
    const step = q.steps[q.currentStepIndex];
    if (!step || step.id !== stepId) return;

    step.completed = true;
    q.currentStepIndex++;

    const modelJustReceived = step.extraData?.receiveModel;

    // delivery item received on this step? hand it to the DeliveryItemSystem
    if (modelJustReceived && this.onItemReceived) {
      this.onItemReceived(step.extraData, step.id, q.id);
      this.carriedQuests.set(modelJustReceived, { stepId: step.id, questId: q.id });
    }

    // deliver any carried items belonging to this quest, except the one
    // just received above (it will be carried forward to its recipient step).
    if (this.onItemDelivered) {
      const toDeliver = [];
      for (const [modelId, entry] of this.carriedQuests.entries()) {
        if (entry.questId === q.id && modelId !== modelJustReceived) {
          toDeliver.push(modelId);
        }
      }
      for (const modelId of toDeliver) {
        this.onItemDelivered(modelId, this.carriedQuests.get(modelId)?.stepId, q.id);
        this.carriedQuests.delete(modelId);
      }
    }

    if (q.currentStepIndex >= q.steps.length) {
      q.completed = true;
      // Award progression rewards for completed quest
      const npcType = q.steps[q.steps.length - 1]?.npc || 'unknown';
      const reward = this.progressionSys.completeQuest(q.id, npcType);
      // Track endgame cycle progress (street quests only; quest-planet is narrative).
      if (q.id !== 'quest-planet') {
        this.incrementCompletedCycle();
      }
      if (this.ui.onQuestCompleted) {
        this.ui.onQuestCompleted(q.id, reward);
      }
    } else {
      // Skip any steps already completed or skipped (e.g. non-chosen branch
      // steps marked during selectNextStep) so linear progression doesn't get stuck.
      let nextIdx = q.currentStepIndex;
      while (nextIdx < q.steps.length && (q.steps[nextIdx].completed || q.steps[nextIdx].skipped)) {
        nextIdx++;
      }
      if (nextIdx >= q.steps.length) {
        q.completed = true;
        const npcType = q.steps[q.steps.length - 1]?.npc || 'unknown';
        const reward = this.progressionSys.completeQuest(q.id, npcType);
        // Track endgame cycle progress (street quests only; quest-planet is narrative).
        if (q.id !== 'quest-planet') {
          this.incrementCompletedCycle();
        }
        if (this.ui.onQuestCompleted) {
          this.ui.onQuestCompleted(q.id, reward);
        }
      } else {
        q.currentStepIndex = nextIdx;
      }
    }

    this.ui.setQuests(this.quests);
  }

  getProgress(questId) {
    const q = this.quests.get(questId);
    if (!q) return null;
    const done = q.steps.filter((s) => s.completed).length;
    const skipped = q.steps.filter((s) => s.skipped).length;
    return { total: q.steps.length, done, skipped, completed: q.completed };
  }

  getActiveStep(questId) {
    const q = this.quests.get(questId);
    if (!q || q.completed) return null;
    return q.steps[q.currentStepIndex] || null;
  }

  // --- Endgame (prestige) -------------------------------------------------

  // Returns how many street quests are completed in the current cycle, the
  // threshold for unlocking prestige, and whether prestige is available.
  getPrestigeStatus() {
    return {
      questsCompletedThisCycle: this.questsCompletedThisCycle,
      threshold: this.PRESTIGE_THRESHOLD,
      available: this.questsCompletedThisCycle >= this.PRESTIGE_THRESHOLD,
    };
  }

  // Called by ProgressionSystem.completeQuest after each street quest completion.
  // Increments the cycle counter and returns true when the prestige threshold
  // is reached (and prestige has not already been triggered this cycle).
  incrementCompletedCycle() {
    this.questsCompletedThisCycle++;
    return this.getPrestigeStatus().available;
  }

  // Prestige: reset quests so they can be replayed across cycles. Player keeps
  // level, coins, and reputation via ProgressionSystem.
  //
  // Design choice (#95): `quest-planet` is no longer hardcoded out of resets;
  // `DEFAULT_NON_PRESTIGE_QUESTS` is empty so the planet guardian encounter can
  // be replayed after prestiging. Callers may pass `{ preserveQuests }` (any
  // iterable of quest IDs) to keep specific quests completed across a cycle.
  //
  // Returns { ok: false, reason } or { ok: true, questsReset }.
  prestigeResetQuests({ preserveQuests = DEFAULT_NON_PRESTIGE_QUESTS } = {}) {
    if (this.questsCompletedThisCycle < this.PRESTIGE_THRESHOLD) {
      return {
        ok: false,
        reason: `Complete ${this.PRESTIGE_THRESHOLD} quests before prestiging (${this.questsCompletedThisCycle} done).`,
      };
    }

    const excluded = new Set(preserveQuests);
    let reset = 0;
    for (const [id, q] of this.quests) {
      if (excluded.has(id)) continue;
      q.completed = false;
      q.currentStepIndex = 0;
      for (const step of q.steps) {
        step.completed = false;
        step.skipped = false;
      }
      this.branchFlags.delete(id);
      reset++;
    }

    this.questsCompletedThisCycle = 0;
    this.ui.setQuests(this.quests);
    return { ok: true, questsReset: reset };
  }
}
