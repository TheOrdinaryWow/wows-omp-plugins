import { join } from "node:path";

import { acquireGoal, appendGoal, createLoop } from "../.omp/dev-marketplace/plugins/omo-ultrawork/src/ulw-loop-state.ts";

const cwd = process.cwd();
const fixtureDir = join(cwd, ".tern-fixture");
const id = "loop-fixture";
const timestamp = "2026-01-15T10:00:00.000Z";
const state = createLoop(id, cwd, "Verify checkout recovery after an interrupted process");
state.status = "active";
state.createdAt = timestamp;
state.updatedAt = timestamp;
const goal = appendGoal(state, {
  title: "Verify the retained order survives a checkout restart",
  objective: "Follow the order from the interrupted checkout through restart and verify the saved bytes.",
  shape: "delivery",
  tier: "LIGHT",
  criteria: [
    {
      scenario: "The restarted process reads the order bytes that had already been saved before the checkout interruption",
      expectedEvidence: "Capture the order bytes printed by the restarted process.",
    },
    { scenario: "The restart reports an unreadable saved order", expectedEvidence: "Capture the error message from the restarted CLI." },
    { scenario: "Receipt includes the recovered order reference", expectedEvidence: "Capture the receipt after checkout completes." },
  ],
});
acquireGoal(state, false);
state.status = "paused";
state.pauseReason = "Paused by the owner while the receipt evidence is collected.";
const capture = {
  id: "capture-restart",
  goalAttempt: goal.attempt,
  criterionRevision: 1,
  status: "fail",
  capturedAt: timestamp,
  evidence: "The restarted process printed the retained bytes for one order but lost the second order reference.",
  notes: "The frozen fixture represents the interrupted attempt.",
  artifacts: [],
  binding: { kind: "artifacts" },
};
goal.criteria[0].evidenceHistory.push(capture);
goal.criteria[1].evidenceHistory.push({
  ...capture,
  id: "capture-error",
  status: "blocked",
  evidence: "The fixture lacks a malformed saved order.",
});
await Bun.write(join(fixtureDir, "loop.jsonl"), `${JSON.stringify({ type: "session", version: 3, id, timestamp, cwd })}\n`);
await Bun.write(join(fixtureDir, "ulw-loop", id, "state.json"), `${JSON.stringify(state, null, 2)}\n`);
