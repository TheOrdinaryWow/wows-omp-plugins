const timestamp = "2026-01-15T10:00:00.000Z";
const round = {
  round: 1,
  critical: 0,
  major: 1,
  minor: 1,
  picky: 0,
  rejected: 0,
  loopInduced: 0,
  auditorModels: ["reviewer-a", "reviewer-b"],
  coverage: "Checkout interruption and restart",
  checks: "Interrupted a checkout and restarted the process twice.",
  findings: [
    {
      id: "checkout-restart",
      severity: "major",
      summary: "The checkout loses its saved order after a restart",
      evidence: "Replayed the checkout interruption and found the saved order missing after the process restarted.",
      origin: "pre-existing",
      status: "open",
    },
    {
      id: "missing-reference",
      severity: "minor",
      summary: "The receipt omits the order reference",
      evidence: "The receipt appeared without its order reference in both restart checks.",
      origin: "pre-existing",
      status: "resolved",
      resolution: "Replayed checkout and confirmed the order reference appeared on the receipt.",
    },
  ],
  resolutions: [],
  rejectedEvidence: [],
};
const entries = [
  { type: "session", version: 3, id: "audit-fixture", timestamp, cwd: process.cwd() },
  {
    type: "custom",
    id: "a1b2c3d4",
    parentId: null,
    timestamp,
    customType: "wows-omp-audit-goal.state",
    data: {
      version: 2,
      status: "active",
      goalId: "audit-fixture-goal",
      target: "Audit the checkout recovery flow",
      intensity: "standard",
      maxRounds: 4,
      laneLimit: null,
      baseline: null,
      rounds: [round],
      capPending: false,
      conclusion: null,
      addedTools: [],
    },
  },
];
await Bun.write(".tern-fixture/audit.jsonl", `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
