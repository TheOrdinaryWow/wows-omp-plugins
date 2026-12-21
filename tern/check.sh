#!/usr/bin/env bash
set -euo pipefail

for tool in stylua luau-lsp; do
  if ! command -v "$tool" >/dev/null; then
    printf 'Luau checks require %s on PATH.\n' "$tool" >&2
    exit 1
  fi
done

stylua --check --syntax Luau --glob '**/*.luau' --glob '!**/types/**' tern/
luau-lsp analyze --platform=standard --definitions=@tern=tern/types/tern.d.luau tern/omp-workflows
