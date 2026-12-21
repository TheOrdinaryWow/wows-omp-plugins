import { afterEach, describe, expect, test } from "bun:test";

import { setNativeRenderingForTest } from "@oh-my-pi/pi-tui";
import { staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { renderBlock } from "@oh-my-pi/pi-tui/term/render";
import { describeTree } from "@oh-my-pi/pi-tui/testing/corpus";
import { PLAIN_THEME } from "@oh-my-pi/pi-tui/theme/plain";

import { modelTextNodes as audit } from "../plugins/audit-goal/src/model-text.ts";
import { modelTextNodes as prometheus } from "../plugins/omo-prometheus/src/model-text.ts";
import { modelTextNodes as toolkit } from "../plugins/omo-toolkit/src/model-text.ts";
import { modelTextNodes as ultrawork } from "../plugins/omo-ultrawork/src/model-text.ts";
import { modelTextNodes as roadmap } from "../plugins/roadmap/src/model-text.ts";

afterEach(() => setNativeRenderingForTest(false));

for (const [name, render] of Object.entries({ audit, prometheus, toolkit, ultrawork, roadmap })) {
  describe(name, () => {
    test("opens structured JSON and preserves the original source for copying", () => {
      const raw = '[\n  { "path": "checkout.ts", "details": [1, 2] }\n]';
      setNativeRenderingForTest(true);
      const trees = render(`\`\`\`json\n${raw}\n\`\`\``).map((node) => describeTree(node, staticEnvironment(PLAIN_THEME)));
      expect(trees).toMatchObject([
        { k: "json", p: { value: [{ path: "checkout.ts", details: [1, 2] }] } },
        { k: "section", p: { head: "Raw source", collapsible: true, collapsed: true }, c: [{ k: "code", p: { text: raw } }] },
      ]);
      setNativeRenderingForTest(false);
      const rows = render(raw).flatMap((node) => renderBlock(node, 70, { theme: PLAIN_THEME }).rows);
      expect(rows.join("\n")).toContain('"path": "checkout.ts"');
    });

    test("keeps a later verdict and evidence ahead of secondary table columns in Tern", () => {
      const input =
        "| Name | Timestamp | Verdict | Evidence |\n| --- | --- | --- | --- |\n| Checkout | today | failed | Restart lost the order |";
      setNativeRenderingForTest(true);
      const [node] = render(input);
      if (!node) throw new Error("Expected a table");
      expect(describeTree(node, staticEnvironment(PLAIN_THEME))).toMatchObject({
        k: "table",
        p: {
          cols: [
            { head: "Name", priority: 4 },
            { head: "Timestamp", priority: 3 },
            { head: "Verdict", priority: 6 },
            { head: "Evidence", priority: 5, grow: 1 },
          ],
          rows: [{ cells: { 2: "failed", 3: "Restart lost the order" } }],
        },
      });
    });
  });
}
