import { expect, test } from "bun:test";

import type { ExtensionContext, ExtensionCustomFactory } from "@oh-my-pi/pi-coding-agent";
import { isUiNode, onCleanup, setNativeRenderingForTest, signal, type UiNode } from "@oh-my-pi/pi-tui";
import { createTestTerminal, type TestTerminal } from "@oh-my-pi/pi-tui/testing/terminal";

import { type LoopTarget, showLoopInspection } from "../plugins/omo-ultrawork/src/loop-status.ts";
import { appendGoal, createLoop } from "../plugins/omo-ultrawork/src/ulw-loop-state.ts";

function pausedLoop() {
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
  return state;
}

test("terminal status restores parent selections, ignores key releases, and disposes size readers on close", async () => {
  const state = pausedLoop();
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

function nodes(root: UiNode): UiNode[] {
  return [root, ...root.children().flatMap(nodes)];
}

async function nativeStatus(
  target: LoopTarget,
  inspect: (view: {
    control: (role: string) => UiNode | undefined;
    content: () => string;
    terminal: TestTerminal;
    closed: () => boolean;
  }) => void,
) {
  const size = { columns: 100, rows: 40 };
  const context = {
    mode: "tui",
    ui: {
      async custom(factory: ExtensionCustomFactory<void>) {
        let closed = false;
        const root = await factory(
          { size: () => size } as Parameters<typeof factory>[0],
          {} as Parameters<typeof factory>[1],
          {} as Parameters<typeof factory>[2],
          () => {
            closed = true;
          },
        );
        if (!isUiNode(root)) throw new Error("Missing native status sheet");
        const terminal = createTestTerminal(() => ({ layer: root }), size);
        try {
          terminal.focus(root);
          inspect({
            control: (role) => nodes(root).find((node) => node.props().role === `omo-ultrawork.${role}`),
            content: () => JSON.stringify(nodes(root).map((node) => node.props())),
            terminal,
            closed: () => closed,
          });
        } finally {
          terminal.dispose();
        }
      },
    },
  } as unknown as ExtensionContext;
  setNativeRenderingForTest(true);
  try {
    await showLoopInspection(context, { state: pausedLoop(), fresh: new Map(), actions: [] }, target);
  } finally {
    setNativeRenderingForTest(false);
  }
}

test("native criteria progress includes failed criteria and shows each criterion with its status", async () => {
  await nativeStatus({ goalId: "G002" }, ({ content, control }) => {
    expect(content()).toContain("Criteria 0/2");
    expect(content()).toContain('"text":"fail"');
    expect(content()).toContain("Restart with two orders");
    expect(control("criterion.C002")).toBeDefined();
  });
});

test("native Escape hint follows Back until the root, where Escape closes", async () => {
  await nativeStatus({ goalId: "G002", criterionId: "C002" }, ({ control, terminal, closed }) => {
    expect(control("back")?.props()).toMatchObject({ text: "Back to criteria", keys: ["escape"] });
    expect(control("close")?.props()).not.toMatchObject({ keys: ["escape"] });
    terminal.press("escape");
    expect(control("back")?.props()).toMatchObject({ text: "Back to goals", keys: ["escape"] });
    expect(closed()).toBe(false);
    terminal.press("escape");
    expect(control("back")).toBeUndefined();
    expect(control("close")?.props()).toMatchObject({ keys: ["escape"] });
    expect(closed()).toBe(false);
    terminal.press("escape");
    expect(closed()).toBe(true);
  });
});

test("native arrows reveal the selected goal and criterion and Enter opens them", async () => {
  await nativeStatus({}, ({ control, content, terminal }) => {
    expect(control("goal.G001")?.props()).toMatchObject({ variant: "primary" });
    terminal.press("down");
    expect(control("goal.G002")?.props()).toMatchObject({ variant: "primary", keys: ["enter"] });
    expect(control("goal.G002")?.reveal()).toMatchObject({ at: "nearest" });
    terminal.press("enter");
    expect(control("criterion.C001")?.props()).toMatchObject({ variant: "primary" });
    terminal.press("down");
    expect(control("criterion.C002")?.props()).toMatchObject({ variant: "primary" });
    expect(control("criterion.C002")?.reveal()).toMatchObject({ at: "nearest" });
    terminal.press("enter");
    expect(content()).toContain("The restarted process lost the second order.");
    terminal.press("escape");
    expect(control("criterion.C002")?.props()).toMatchObject({ variant: "primary" });
    terminal.press("escape");
    expect(control("goal.G002")?.props()).toMatchObject({ variant: "primary" });
  });
});
