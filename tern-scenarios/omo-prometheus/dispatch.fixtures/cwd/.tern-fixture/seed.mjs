import { join } from "node:path";

import { AtlasStore } from "../.omp/dev-marketplace/plugins/omo-prometheus/src/atlas-store.ts";

const cwd = process.cwd();
const fixtureDir = join(cwd, ".tern-fixture");
const store = new AtlasStore(fixtureDir);
const timestamp = "2026-01-15T10:00:00.000Z";
const content = `# Checkout recovery\n\n## Tasks\n- [ ] T1. Preserve saved order references during a checkout restart\n  - Agent: task\n  - Depends on: none\n  - Tier basis: module-local failures appear in acceptance\n  - Acceptance: The interrupted checkout retains saved order bytes.\n- [ ] T2. Exercise dependent recovery after the process restarts\n  - Agent: deep-low\n  - Depends on: T1\n  - Tier basis: evidence-only work\n  - Acceptance: The restarted process reads and validates the saved order.\n\n## Final gates\n- [ ] F1. Plan compliance review\n- [ ] F2. Code quality review\n- [ ] F3. Real-surface QA\n- [ ] F4. Success-criteria fidelity\n`;
const plan = await store.create({
  name: "Checkout recovery",
  content,
  cwd,
  sourcePlanPath: "local://checkout-plan.md",
  sourceSessionId: "fixture-origin",
  proposedByToolCallId: "fixture-proposal",
  availableAgents: ["task", "deep-low", "reviewer"],
});
await store.create({
  name: "Receipt formatting",
  content,
  cwd,
  sourcePlanPath: "local://receipt-plan.md",
  sourceSessionId: "fixture-origin",
  proposedByToolCallId: "fixture-receipt",
  availableAgents: ["task", "deep-low", "reviewer"],
});
const session = (id) => ({ type: "session", version: 3, id, timestamp, cwd });
await Bun.write(join(fixtureDir, "dispatch.jsonl"), `${JSON.stringify(session("atlas-fixture-dispatch"))}\n`);
await Bun.write(
  join(fixtureDir, "active.jsonl"),
  `${[
    session("atlas-fixture-active"),
    {
      type: "custom",
      id: "atlas-state",
      parentId: null,
      timestamp,
      customType: "wows-omp-omo-prometheus.state",
      data: {
        version: 3,
        phase: "executing",
        atlasPlanId: plan.id,
        sourceSessionId: plan.sourceSessionId,
        proposedByToolCallId: plan.proposedByToolCallId,
        planFilePath: plan.planFilePath,
        planSha256: plan.planSha256,
        ledgerPath: plan.ledgerPath,
      },
    },
  ]
    .map((entry) => JSON.stringify(entry))
    .join("\n")}\n`,
);
