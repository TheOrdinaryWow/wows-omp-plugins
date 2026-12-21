import type { JSXNode } from "@oh-my-pi/pi-tui";
import { installNativeStylesheet } from "@oh-my-pi/pi-tui/native/stylesheets";

import { h } from "./tsp.ts";

interface TernLayoutOptions {
  list: JSXNode;
  detail: JSXNode;
  showDetail: boolean;
  onBack: () => void;
  actions?: JSXNode;
  detailActions?: JSXNode;
}

export function createTernLayout(prefix: string) {
  const root = `${prefix}-console-layout`;
  const panes = `${root}-panes`;
  const list = `${root}-list`;
  const detail = `${root}-detail`;
  const selected = `${root}-show-detail`;
  const back = `${root}-back`;
  const actions = `${root}-actions`;
  const detailActions = `${root}-detail-actions`;
  installNativeStylesheet(
    root,
    `
.${root} { container: ${root} / inline-size; display: flex; flex-direction: column; gap: 12px; min-width: 0; min-height: 0; }
.${panes} { display: flex; gap: 16px; min-height: 0; max-height: 54vh; }
.${list}, .${detail} { display: flex; flex-direction: column; gap: 8px; min-height: 0; min-width: 0; }
.${list} { flex: 0 0 36%; }
.${detail} { flex: 1; }
.${back} { display: none; }
.${actions}, .${detailActions} { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.${actions} .sf-menu { align-self: center; }
:is(.${actions}, .${detailActions}) > :is(.sf-button[data-variant="primary"], :has(:is(.sf-button, .sf-menu-trigger)[data-variant="primary"])) {
  order: 1;
  margin-left: auto;
}
@container ${root} (width >= 560px) {
  .${panes} { height: min(54vh, 36rem); }
}
@container ${root} (width < 560px) {
  .${list}, .${detail} { flex: 1 1 auto; width: 100%; }
  .${panes}:not(.${selected}) > .${detail}, .${panes}.${selected} > .${list},
  .${actions}:not(.${selected}) > .${detailActions} { display: none; }
  .${back} { display: flex; align-self: flex-start; }
  .${actions} { flex: none; margin-top: auto; }
}
.sf-overlay.ph .${root} :is(.sf-button, .sf-menu-trigger, .sf-input, .sf-item),
.sf-overlay.ph :has(> .${root}) :is(.sf-tabs.seg, .sf-tab) {
  min-height: var(--tp-ctl, 44px);
}
.sf-overlay.ph .${root} :is(.sf-button, .sf-menu-trigger),
.sf-overlay.ph :has(> .${root}) .sf-tab {
  min-width: var(--tp-ctl, 44px);
}
.sf-overlay.ph:is(.ph-lg, .ph-up) .sf-ov-body > :has(.${root}),
.sf-overlay.ph:is(.ph-lg, .ph-up) .sf-ov-body > :has(.${root}) > :has(> .${root}),
.sf-overlay.ph:is(.ph-lg, .ph-up) .${root} {
  flex: 1;
  min-height: 0;
}
`,
  );

  return (options: TernLayoutOptions) => {
    const page = options.showDetail ? ` ${selected}` : "";
    return h(
      "el",
      { key: "layout", class: root },
      h(
        "el",
        { key: "panes", class: panes + page },
        h("el", { key: "list-pane", class: list }, options.list),
        h(
          "el",
          { key: "detail-pane", class: detail },
          h("el", { key: "back-row", class: back }, h("button", { key: "back", text: "Back", variant: "quiet", onAction: options.onBack })),
          options.detail,
        ),
      ),
      options.actions || options.detailActions
        ? h(
            "el",
            { key: "actions", class: actions + page },
            options.actions,
            options.detailActions ? h("el", { key: "detail-actions", class: detailActions }, options.detailActions) : undefined,
          )
        : undefined,
    );
  };
}
