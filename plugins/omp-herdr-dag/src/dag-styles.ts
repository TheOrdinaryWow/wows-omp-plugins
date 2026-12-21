import { installNativeStylesheet } from "@oh-my-pi/pi-tui/native/stylesheets";

installNativeStylesheet(
  "omp-herdr-dag",
  `
.omp-herdr-dag-view {
  container: omp-herdr-dag / inline-size;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(100%, 1240px);
  margin-inline: auto;
  padding: 16px;
  min-width: 0;
  min-height: 0;
  color: var(--t1);
}
.omp-herdr-dag-heading { font-size: 1.45em; font-weight: 650; }
.omp-herdr-dag-toolbar, .omp-herdr-dag-options, .omp-herdr-dag-tabs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.omp-herdr-dag-toolbar { justify-content: space-between; }
.omp-herdr-dag-board {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
  max-height: 68vh;
  overflow: auto;
  padding: 1px 1px 8px;
}
.omp-herdr-dag-layer {
  flex: 1 0 190px;
  min-width: 0;
  max-width: 300px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.omp-herdr-dag-layer-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 2px;
  border-bottom: 1px solid var(--line);
}
.omp-herdr-dag-layer-title, .omp-herdr-dag-section-title { font-weight: 650; }
.omp-herdr-dag-node, .omp-herdr-dag-folded, .omp-herdr-dag-task-detail {
  background: color-mix(in srgb, var(--t1) 4%, transparent);
  border: 1px solid color-mix(in srgb, var(--t1) 17%, transparent);
  border-radius: 10px;
}
.omp-herdr-dag-node {
  --dag-state: var(--sf-c-muted);
  padding: 12px;
  min-height: 62px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  text-align: start;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.omp-herdr-dag-node[data-state='accent'] { --dag-state: var(--sf-c-accent); }
.omp-herdr-dag-node[data-state='warning'] { --dag-state: var(--sf-c-warning); }
.omp-herdr-dag-node[data-state='success'] { --dag-state: var(--sf-c-success); }
.omp-herdr-dag-node[data-state='error'] { --dag-state: var(--sf-c-error); }
.omp-herdr-dag-node[data-state='dim'] { --dag-state: var(--sf-c-dim); }
.omp-herdr-dag-node:hover, .omp-herdr-dag-node:focus-visible, .omp-herdr-dag-node[aria-pressed='true'] {
  border-color: var(--sf-c-accent);
  background: color-mix(in srgb, var(--sf-c-accent) 8%, transparent);
}
.omp-herdr-dag-node:active { background: color-mix(in srgb, var(--sf-c-accent) 18%, transparent); }
.omp-herdr-dag-node[data-followed='true'] { border-color: var(--dag-state); }
.omp-herdr-dag-status { color: var(--dag-state); font-size: 0.92em; font-weight: 600; }
.omp-herdr-dag-card[data-critical='true'] .omp-herdr-dag-node { border-inline-start: 3px solid var(--sf-c-warning); }
.omp-herdr-dag-critical-label { color: var(--sf-c-warning); font-size: 0.88em; }
.omp-herdr-dag-marks { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.omp-herdr-dag-node-title { font-weight: 650; }
.omp-herdr-dag-dependencies { display: flex; flex-wrap: wrap; gap: 4px; padding: 5px 2px 0; }
.omp-herdr-dag-dependency {
  border-radius: 5px;
  background: color-mix(in srgb, var(--t1) 6%, transparent);
  color: var(--sf-c-muted);
  padding: 3px 6px;
  font-size: 0.9em;
  overflow-wrap: anywhere;
}
.omp-herdr-dag-folded { padding: 10px; color: var(--sf-c-muted); }
.omp-herdr-dag-muted { color: var(--sf-c-muted); overflow-wrap: anywhere; }
.omp-herdr-dag-task-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px; }
.omp-herdr-dag-detail {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-height: 72vh;
  overflow: auto;
  min-width: 0;
  padding: 1px 1px 8px;
}
.omp-herdr-dag-detail-block { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; min-width: 0; }
.omp-herdr-dag-task-detail { padding: 14px; }
.omp-herdr-dag-detail-title { font-size: 1.28em; font-weight: 650; overflow-wrap: anywhere; }
.omp-herdr-dag-body, .omp-herdr-dag-transcript-body { white-space: pre-wrap; overflow-wrap: anywhere; }
.omp-herdr-dag-transcript-body { margin: 0; }
.omp-herdr-dag-related { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
@container omp-herdr-dag (width < 600px) {
  .omp-herdr-dag-board { flex-direction: column; align-items: stretch; max-height: 66vh; }
  .omp-herdr-dag-layer { flex: 0 0 auto; width: 100%; max-width: none; }
  .omp-herdr-dag-task-grid { grid-template-columns: 1fr; }
  .omp-herdr-dag-view .sf-button { min-height: 44px; }
}
`,
);
