#!/usr/bin/env bash
set -euo pipefail

scenarios=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd -- "$scenarios/../.." && pwd)
out=${TERN_SHOT_OUT:-$repo/.tern-shots/omp-workflows}
scratch=$(mktemp -d "${TMPDIR:-/tmp}/tern-omp-workflows.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
fixtures="$scratch/app/tern-plugins/fixtures"
root="$scratch/runtime/wows-omp-plugins"
mkdir -p "$scratch/app/tern" "$fixtures" "$root/plugin-state/dashboard" "$scratch/terminal-integration"
ln -s "$repo/tern/omp-workflows" "$fixtures/omp-workflows"

jq -rc '
  .["omo-prometheus"].atlas.rows |= (
    [range(1; 107) | {id: "T\(.)", title: "Release task \(.)", status: (if . <= 5 then "done" else "open" end), kind: "task"}] + .
  ) | to_entries[] | {
  schema: "wows-omp-plugins/plugin-state", version: 1, plugin: .key,
  sessionId: "dashboard", seq: 1, updatedAt: "2026-12-21T00:00:00.000Z",
  tern: {pane: "2"}, state: .value
}' "$scenarios/dashboard.json" | while IFS= read -r envelope; do
  plugin=$(jq -r .plugin <<< "$envelope")
  printf '%s\n' "$envelope" > "$root/plugin-state/dashboard/$plugin.json"
done

export XDG_RUNTIME_DIR="$scratch/runtime"
export XDG_CONFIG_HOME="$scratch/config" XDG_STATE_HOME="$scratch/state" XDG_DATA_HOME="$scratch/data" XDG_CACHE_HOME="$scratch/cache"
export TERN_CONFIG_DIR="$scratch/tern-config" STENCIL_LOG_DIR="$scratch/logs" STENCIL_FIXTURE_ROOT="$scratch/app/tern"
export OMP_WORKFLOWS_SNAPSHOT_ROOT="$root" SHELL=/bin/sh
cd "$scratch/terminal-integration"

devices=(desktop phone)
if (($#)); then
  devices=("$@")
fi
for device in "${devices[@]}"; do
  case "$device" in
    desktop) dimensions=1000x760@1 ;;
    phone) dimensions=390x844@2 ;;
    *) printf 'Unknown device: %s\n' "$device" >&2; exit 2 ;;
  esac
  cp "$scenarios/$device.scenario" "$scratch/$device.txt"
  tern shot "$scratch/$device.txt" --out "$out/$device" --flat --size "$dimensions" --theme both "$scratch/terminal-integration"
done
