import { expect, test } from "bun:test";

import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { UiNode } from "@oh-my-pi/pi-tui";
import { createTestTerminal } from "@oh-my-pi/pi-tui/testing/terminal";

import { showLoopInspection } from "../plugins/omo-ultrawork/src/loop-status.ts";
import { acquireGoal, appendGoal, createLoop } from "../plugins/omo-ultrawork/src/ulw-loop-state.ts";

test("terminal status keeps the loop paused while keyboard navigation opens and leaves the recorded evidence", async () => {
  const state = createLoop("terminal", "/fixture", "Verify checkout recovery");
  state.status = "active";
  appendGoal(state, {
    title: "Checkout recovery",
    objective: "Retain order data across a restart",
    shape: "delivery",
    tier: "LIGHT",
    criteria: [{ scenario: "Restart with two orders", expectedEvidence: "Both orders are present" }],
  });
  const { goal } = acquireGoal(state, false);
  state.status = "paused";
  goal?.criteria[0]?.evidenceHistory.push({
    id: "capture",
    goalAttempt: 1,
    criterionRevision: 1,
    status: "fail",
    capturedAt: state.updatedAt,
    evidence: "The restarted process lost the second order.",
    artifacts: [],
    binding: { kind: "artifacts" },
  });
  const columns = 72;
  const rows = 30;
  let root: UiNode | undefined;
  let closed = false;
  const context = {
    mode: "tui",
    ui: {
      custom: (
        factory: (ui: { size: () => { columns: number; rows: number } }, theme: undefined, keys: undefined, done: () => void) => UiNode,
      ) => {
        root = factory({ size: () => ({ columns, rows }) }, undefined, undefined, () => {
          closed = true;
        });
      },
    },
  } as unknown as ExtensionContext;
  await showLoopInspection(context, { state, fresh: new Map(), actions: [] }, {});
  if (!root) throw new Error("Missing terminal status surface");
  const term = createTestTerminal(() => ({ layer: root }), { columns, rows });
  try {
    term.focus(root);
    term.render();
    expect(term.screen().join("\n")).toContain("paused · Goals");
    term.press("enter");
    await Promise.resolve();
    term.render();
    expect(term.screen().join("\n")).toContain("Restart with two orders");
    term.press("enter");
    await Promise.resolve();
    term.render();
    expect(term.screen().join("\n")).toContain("The restarted process lost the second order.");
    term.press("escape");
    term.press("escape");
    term.press("escape");
    expect(closed).toBe(true);
    expect(state.status).toBe("paused");
  } finally {
    term.dispose();
  }
});
