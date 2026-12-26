import type { WorkflowGraph } from "@jive-sh/workflow-platform";

// Skill refinement: today's definition (skill-sync 0.14.1), the proposed one and the
// proposed Draft sub-workflow, each as @jive-sh/workflow-platform's graph.

export const today: WorkflowGraph = {
  "name": "skillRefinement",
  "endStates": ["installed", "no candidate wins", "no candidate applies", "judge not calibrated", "failed"],
  "events": [
    {
      "id": "arrives",
      "kind": "task",
    },
    {
      "id": "inputsChangeAfterFailed",
      "kind": "change",
      "field": "inputs",
      "resumes": "failed",
    },
    {
      "id": "inputsChangeAfterNoWinner",
      "kind": "change",
      "field": "inputs",
      "resumes": "no candidate wins",
    },
    {
      "id": "inputsChangeAfterNoneApplies",
      "kind": "change",
      "field": "inputs",
      "resumes": "no candidate applies",
    },
    {
      "id": "inputsChangeAfterNotCalibrated",
      "kind": "change",
      "field": "inputs",
      "resumes": "judge not calibrated",
    },
  ],
  "steps": [
    {
      "id": "calibrate",
      "kind": "agent",
      "endStates": ["calibrated", "not calibrated", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "classify",
      "kind": "agent",
      "endStates": ["classified", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "draft",
      "kind": "agent",
      "endStates": ["a candidate applies", "applies, examples chosen", "none applies, a round left", "none applies in the last round", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "choose",
      "kind": "agent",
      "endStates": ["chosen", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "ab",
      "kind": "agent",
      "endStates": ["written", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "judge",
      "kind": "agent",
      "endStates": ["a candidate wins", "no winner, a round left", "no winner in the last round", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "install",
      "kind": "agent",
      "endStates": ["installed", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
  ],
  "lines": [
    {
      "id": "event.arrives>step.calibrate",
      "from": {
        "event": "arrives",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.inputsChangeAfterFailed>step.calibrate",
      "guard": "Inputs changed after failure",
      "from": {
        "event": "inputsChangeAfterFailed",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.inputsChangeAfterNoWinner>step.calibrate",
      "guard": "Inputs changed after no winner",
      "from": {
        "event": "inputsChangeAfterNoWinner",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.inputsChangeAfterNoneApplies>step.calibrate",
      "guard": "Inputs changed after no match",
      "from": {
        "event": "inputsChangeAfterNoneApplies",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.inputsChangeAfterNotCalibrated>step.calibrate",
      "guard": "Inputs changed after failed calibration",
      "from": {
        "event": "inputsChangeAfterNotCalibrated",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "step.calibrate.calibrated>step.classify",
      "from": {
        "step": "calibrate",
        "endState": "calibrated",
      },
      "to": {
        "step": "classify",
      },
    },
    {
      "id": "step.calibrate.not calibrated>end.judge not calibrated",
      "from": {
        "step": "calibrate",
        "endState": "not calibrated",
      },
      "to": {
        "end": "judge not calibrated",
      },
    },
    {
      "id": "step.calibrate.failed>end.failed",
      "from": {
        "step": "calibrate",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.classify.classified>step.draft",
      "from": {
        "step": "classify",
        "endState": "classified",
      },
      "to": {
        "step": "draft",
      },
    },
    {
      "id": "step.classify.failed>end.failed",
      "from": {
        "step": "classify",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.draft.a candidate applies>step.choose",
      "from": {
        "step": "draft",
        "endState": "a candidate applies",
      },
      "to": {
        "step": "choose",
      },
    },
    {
      "id": "step.draft.applies, examples chosen>step.ab",
      "from": {
        "step": "draft",
        "endState": "applies, examples chosen",
      },
      "to": {
        "step": "ab",
      },
    },
    {
      "id": "step.draft.none applies, a round left>step.draft",
      "from": {
        "step": "draft",
        "endState": "none applies, a round left",
      },
      "to": {
        "step": "draft",
      },
    },
    {
      "id": "step.draft.none applies in the last round>end.no candidate applies",
      "from": {
        "step": "draft",
        "endState": "none applies in the last round",
      },
      "to": {
        "end": "no candidate applies",
      },
    },
    {
      "id": "step.draft.failed>end.failed",
      "from": {
        "step": "draft",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.choose.chosen>step.ab",
      "from": {
        "step": "choose",
        "endState": "chosen",
      },
      "to": {
        "step": "ab",
      },
    },
    {
      "id": "step.choose.failed>end.failed",
      "from": {
        "step": "choose",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.ab.written>step.judge",
      "from": {
        "step": "ab",
        "endState": "written",
      },
      "to": {
        "step": "judge",
      },
    },
    {
      "id": "step.ab.failed>end.failed",
      "from": {
        "step": "ab",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.judge.a candidate wins>step.install",
      "from": {
        "step": "judge",
        "endState": "a candidate wins",
      },
      "to": {
        "step": "install",
      },
    },
    {
      "id": "step.judge.no winner, a round left>step.draft",
      "from": {
        "step": "judge",
        "endState": "no winner, a round left",
      },
      "to": {
        "step": "draft",
      },
    },
    {
      "id": "step.judge.no winner in the last round>end.no candidate wins",
      "from": {
        "step": "judge",
        "endState": "no winner in the last round",
      },
      "to": {
        "end": "no candidate wins",
      },
    },
    {
      "id": "step.judge.failed>end.failed",
      "from": {
        "step": "judge",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.install.installed>end.installed",
      "from": {
        "step": "install",
        "endState": "installed",
      },
      "to": {
        "end": "installed",
      },
    },
    {
      "id": "step.install.failed>end.failed",
      "from": {
        "step": "install",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
  ],
  "budgets": {
    "agents": 4,
    "cpu": 1,
  },
};

export const proposed: WorkflowGraph = {
  "name": "skillRefinement",
  "endStates": ["installed", "no candidate wins", "no candidate applies", "judge not calibrated", "revision cap reached", "Jev has no credit", "failed"],
  "events": [
    {
      "id": "arrives",
      "kind": "task",
    },
    {
      "id": "inputsChangeAfterNoCredit",
      "kind": "change",
      "field": "inputs",
      "resumes": "Jev has no credit",
    },
    {
      "id": "inputsChangeAfterNoWinner",
      "kind": "change",
      "field": "inputs",
      "resumes": "no candidate wins",
    },
    {
      "id": "inputsChangeAfterNoneApplies",
      "kind": "change",
      "field": "inputs",
      "resumes": "no candidate applies",
    },
    {
      "id": "inputsChangeAfterNotCalibrated",
      "kind": "change",
      "field": "inputs",
      "resumes": "judge not calibrated",
    },
    {
      "id": "inputsChangeAfterCap",
      "kind": "change",
      "field": "inputs",
      "resumes": "revision cap reached",
    },
    {
      "id": "retryAfterFailed",
      "kind": "change",
      "field": "retryAt",
      "resumes": "failed",
    },
  ],
  "steps": [
    {
      "id": "calibrate",
      "kind": "agent",
      "endStates": ["calibrated", "not calibrated", "Jev has no credit", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "classify",
      "kind": "agent",
      "endStates": ["classified", "Jev has no credit", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "draft",
      "kind": "workflow",
      "endStates": ["case verified", "no candidate applies", "revision cap reached", "Jev has no credit", "failed"],
      "workflow": {
        "name": "draft",
      },
    },
    {
      "id": "choose",
      "kind": "agent",
      "endStates": ["chosen", "Jev has no credit", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "ab",
      "kind": "agent",
      "endStates": ["written", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "judge",
      "kind": "agent",
      "endStates": ["a candidate wins", "no winner, a round left", "no winner in the last round", "Jev has no credit", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "install",
      "kind": "agent",
      "endStates": ["installed", "Jev has no credit", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
  ],
  "lines": [
    {
      "id": "event.arrives>step.calibrate",
      "from": {
        "event": "arrives",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.inputsChangeAfterNoCredit>step.calibrate",
      "guard": "Inputs changed after credit ran out",
      "from": {
        "event": "inputsChangeAfterNoCredit",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.inputsChangeAfterNoWinner>step.calibrate",
      "guard": "Inputs changed after no winner",
      "from": {
        "event": "inputsChangeAfterNoWinner",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.inputsChangeAfterNoneApplies>step.calibrate",
      "guard": "Inputs changed after no match",
      "from": {
        "event": "inputsChangeAfterNoneApplies",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.inputsChangeAfterNotCalibrated>step.calibrate",
      "guard": "Inputs changed after failed calibration",
      "from": {
        "event": "inputsChangeAfterNotCalibrated",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.inputsChangeAfterCap>step.calibrate",
      "guard": "Inputs changed after revision cap",
      "from": {
        "event": "inputsChangeAfterCap",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "event.retryAfterFailed>step.calibrate",
      "guard": "Retry time changed",
      "from": {
        "event": "retryAfterFailed",
      },
      "to": {
        "step": "calibrate",
      },
    },
    {
      "id": "step.calibrate.calibrated>step.classify",
      "from": {
        "step": "calibrate",
        "endState": "calibrated",
      },
      "to": {
        "step": "classify",
      },
    },
    {
      "id": "step.calibrate.not calibrated>end.judge not calibrated",
      "from": {
        "step": "calibrate",
        "endState": "not calibrated",
      },
      "to": {
        "end": "judge not calibrated",
      },
    },
    {
      "id": "step.calibrate.Jev has no credit>end.Jev has no credit",
      "from": {
        "step": "calibrate",
        "endState": "Jev has no credit",
      },
      "to": {
        "end": "Jev has no credit",
      },
    },
    {
      "id": "step.calibrate.failed>end.failed",
      "from": {
        "step": "calibrate",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.classify.classified>step.draft",
      "from": {
        "step": "classify",
        "endState": "classified",
      },
      "to": {
        "step": "draft",
      },
    },
    {
      "id": "step.classify.Jev has no credit>end.Jev has no credit",
      "from": {
        "step": "classify",
        "endState": "Jev has no credit",
      },
      "to": {
        "end": "Jev has no credit",
      },
    },
    {
      "id": "step.classify.failed>end.failed",
      "from": {
        "step": "classify",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.draft.case verified>step.choose",
      "from": {
        "step": "draft",
        "endState": "case verified",
      },
      "to": {
        "step": "choose",
      },
    },
    {
      "id": "step.draft.no candidate applies>end.no candidate applies",
      "from": {
        "step": "draft",
        "endState": "no candidate applies",
      },
      "to": {
        "end": "no candidate applies",
      },
    },
    {
      "id": "step.draft.revision cap reached>end.revision cap reached",
      "from": {
        "step": "draft",
        "endState": "revision cap reached",
      },
      "to": {
        "end": "revision cap reached",
      },
    },
    {
      "id": "step.draft.Jev has no credit>end.Jev has no credit",
      "from": {
        "step": "draft",
        "endState": "Jev has no credit",
      },
      "to": {
        "end": "Jev has no credit",
      },
    },
    {
      "id": "step.draft.failed>end.failed",
      "from": {
        "step": "draft",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.choose.chosen>step.ab",
      "from": {
        "step": "choose",
        "endState": "chosen",
      },
      "to": {
        "step": "ab",
      },
    },
    {
      "id": "step.choose.Jev has no credit>end.Jev has no credit",
      "from": {
        "step": "choose",
        "endState": "Jev has no credit",
      },
      "to": {
        "end": "Jev has no credit",
      },
    },
    {
      "id": "step.choose.failed>end.failed",
      "from": {
        "step": "choose",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.ab.written>step.judge",
      "from": {
        "step": "ab",
        "endState": "written",
      },
      "to": {
        "step": "judge",
      },
    },
    {
      "id": "step.ab.failed>end.failed",
      "from": {
        "step": "ab",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.judge.a candidate wins>step.install",
      "from": {
        "step": "judge",
        "endState": "a candidate wins",
      },
      "to": {
        "step": "install",
      },
    },
    {
      "id": "step.judge.no winner, a round left>step.draft",
      "from": {
        "step": "judge",
        "endState": "no winner, a round left",
      },
      "to": {
        "step": "draft",
      },
    },
    {
      "id": "step.judge.no winner in the last round>end.no candidate wins",
      "from": {
        "step": "judge",
        "endState": "no winner in the last round",
      },
      "to": {
        "end": "no candidate wins",
      },
    },
    {
      "id": "step.judge.Jev has no credit>end.Jev has no credit",
      "from": {
        "step": "judge",
        "endState": "Jev has no credit",
      },
      "to": {
        "end": "Jev has no credit",
      },
    },
    {
      "id": "step.judge.failed>end.failed",
      "from": {
        "step": "judge",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.install.installed>end.installed",
      "from": {
        "step": "install",
        "endState": "installed",
      },
      "to": {
        "end": "installed",
      },
    },
    {
      "id": "step.install.Jev has no credit>end.Jev has no credit",
      "from": {
        "step": "install",
        "endState": "Jev has no credit",
      },
      "to": {
        "end": "Jev has no credit",
      },
    },
    {
      "id": "step.install.failed>end.failed",
      "from": {
        "step": "install",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
  ],
  "budgets": {
    "agents": 4,
    "cpu": 1,
  },
};

export const proposedDraft: WorkflowGraph = {
  "name": "draft",
  "endStates": ["case verified", "no candidate applies", "revision cap reached", "Jev has no credit", "failed"],
  "events": [
    {
      "id": "arrives",
      "kind": "task",
    },
  ],
  "steps": [
    {
      "id": "write",
      "kind": "agent",
      "endStates": ["written", "no candidate applies", "Jev has no credit", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
    {
      "id": "verifyCase",
      "kind": "agent",
      "endStates": ["the current skill fails it", "the current skill passes it", "revision cap reached", "failed"],
      "access": {
        "services": [],
      },
      "retries": {
        "limit": 1,
        "delayMs": 0,
        "giveUp": "failed",
      },
    },
  ],
  "lines": [
    {
      "id": "event.arrives>step.write",
      "from": {
        "event": "arrives",
      },
      "to": {
        "step": "write",
      },
    },
    {
      "id": "step.write.written>step.verifyCase",
      "from": {
        "step": "write",
        "endState": "written",
      },
      "to": {
        "step": "verifyCase",
      },
    },
    {
      "id": "step.write.no candidate applies>end.no candidate applies",
      "from": {
        "step": "write",
        "endState": "no candidate applies",
      },
      "to": {
        "end": "no candidate applies",
      },
    },
    {
      "id": "step.write.Jev has no credit>end.Jev has no credit",
      "from": {
        "step": "write",
        "endState": "Jev has no credit",
      },
      "to": {
        "end": "Jev has no credit",
      },
    },
    {
      "id": "step.write.failed>end.failed",
      "from": {
        "step": "write",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
    {
      "id": "step.verifyCase.the current skill fails it>end.case verified",
      "from": {
        "step": "verifyCase",
        "endState": "the current skill fails it",
      },
      "to": {
        "end": "case verified",
      },
    },
    {
      "id": "step.verifyCase.the current skill passes it>step.write",
      "from": {
        "step": "verifyCase",
        "endState": "the current skill passes it",
      },
      "to": {
        "step": "write",
      },
    },
    {
      "id": "step.verifyCase.revision cap reached>end.revision cap reached",
      "from": {
        "step": "verifyCase",
        "endState": "revision cap reached",
      },
      "to": {
        "end": "revision cap reached",
      },
    },
    {
      "id": "step.verifyCase.failed>end.failed",
      "from": {
        "step": "verifyCase",
        "endState": "failed",
      },
      "to": {
        "end": "failed",
      },
    },
  ],
  "budgets": {
    "agents": 2,
    "cpu": 1,
  },
};
