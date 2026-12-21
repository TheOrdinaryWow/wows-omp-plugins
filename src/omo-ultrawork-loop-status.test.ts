import { expect, test } from "bun:test";

import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { onCleanup, signal, type UiNode } from "@oh-my-pi/pi-tui";
import { createTestTerminal } from "@oh-my-pi/pi-tui/testing/terminal";

import { showLoopInspection } from "../plugins/omo-ultrawork/src/loop-status.ts";
import { appendGoal, createLoop } from "../plugins/omo-ultrawork/src/ulw-loop-state.ts";

test("terminal status restores parent selections, ignores key releases, and disposes size readers on close", async () => {
  const state = createLoop("terminal", "/fixture", "Verify checkout recovery");
  state.status = "active";
  appendGoal(state, {
    title: "Initial checkout",
    objective: "Start checkout",
    shape: "delivery",
    tier: "LIGHT",
    criteria: [{ scenario: "Add an order", expectedEvidence: "An order is visible" }],
  });
  const goal = appendGoal(state, {
    title: "Checkout recovery",
    objective: "Retain order data across a restart",
    shape: "delivery",
    tier: "LIGHT",
    criteria: [
      { scenario: "Restart with one order", expectedEvidence: "The first order is present" },
      { scenario: "Restart with two orders", expectedEvidence: "Both orders are present" },
    ],
  });
  state.activeGoalId = goal.id;
  goal.status = "in_progress";
  goal.attempt = 1;
  state.status = "paused";
  goal.criteria[1]?.evidenceHistory.push({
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
  const size = signal({ columns, rows });
  let activeSizeReaders = 0;
  let term: ReturnType<typeof createTestTerminal> | undefined;
  const context = {
    mode: "tui",
    ui: {
      custom: (
        factory: (ui: { size: () => { columns: number; rows: number } }, theme: undefined, keys: undefined, done: () => void) => UiNode,
      ) => {
        const { promise, resolve } = Promise.withResolvers<void>();
        const root = factory(
          {
            size: () => {
              activeSizeReaders++;
              onCleanup(() => {
                activeSizeReaders--;
              });
              return size();
            },
          },
          undefined,
          undefined,
          resolve,
        );
        term = createTestTerminal(() => ({ layer: root }), { columns, rows });
        term.focus(root);
        return promise;
      },
    },
  } as unknown as ExtensionContext;
  for (let mount = 0; mount < 2; mount++) {
    const closed = showLoopInspection(context, { state, fresh: new Map(), actions: [] }, {});
    const terminal = term;
    if (!terminal) throw new Error("Missing terminal status surface");
    try {
      const frame = () => {
        terminal.render();
        return terminal.screen().join("\n");
      };
      const tap = (key: string) => {
        terminal.press(key);
        terminal.press(key, { kind: "release" });
      };
      expect(frame()).toContain("paused · Goals");
      expect(activeSizeReaders).toBeGreaterThan(0);
      terminal.press("down");
      tap("enter");
      expect(frame()).toContain("› C001 Restart with one order");
      terminal.press("down");
      tap("enter");
      expect(frame()).toContain("The restarted process lost the second order.");
      tap("escape");
      expect(frame()).toContain("› C002 Restart with two orders");
      tap("enter");
      expect(frame()).toContain("paused · G002 / C002");
      tap("escape");
      tap("escape");
      expect(frame()).toContain("› G002 Checkout recovery");
      tap("enter");
      expect(frame()).toContain("› C001 Restart with one order");
      tap("escape");
      tap("escape");
      await closed;
      size.set({ columns: columns + mount + 1, rows });
      expect(activeSizeReaders).toBe(0);
      expect(state.status).toBe("paused");
    } finally {
      terminal.dispose();
    }
  }
});
