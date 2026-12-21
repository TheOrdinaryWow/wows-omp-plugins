import { join } from "node:path";

import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

export default function (pi: ExtensionAPI): void {
  pi.registerCommand("late-findings-fixture", {
    description: "Replay late comment-checker findings",
    handler: async (_args, ctx) => {
      const path = join(ctx.cwd, "worker.ts");
      await Bun.write(path, "// Initialize the worker.\nexport const worker = { ready: true };\n");
      const text = "Line 1: This comment repeats what the code already says.";
      const scope = "exact edit snapshot";
      pi.sendMessage({
        customType: "omo-toolkit.comment-checker",
        content: `Comment-checker (${scope}) ${path}:\n${text}`,
        details: [{ target: { path, scope }, text }],
        display: true,
      });
    },
  });
}
