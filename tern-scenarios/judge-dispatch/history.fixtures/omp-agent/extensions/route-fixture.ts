import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

export default function (pi: ExtensionAPI): void {
  pi.registerCommand("legacy-route-fixture", {
    description: "Replay a historical route record",
    handler: async () => {
      pi.sendMessage({
        customType: "wows-omp-judge-dispatch.route",
        content: "judge-dispatch  #1 task → scout (0.99) ; #2 task · effort default → hi (0.95)",
        display: true,
      });
    },
  });
}
