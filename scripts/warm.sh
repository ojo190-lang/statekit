#!/usr/bin/env bash
set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

run_step() {
    local name="$1"
    shift
    echo "  -> $name"
    if "$@"; then
        echo "     OK"
    else
        echo "     WARN (skipped, continuing)"
    fi
}

echo "==> warm.sh start (root: $ROOT_DIR)"
echo "==> detected Node.js"
[ -d node_modules ] || run_step "npm ci" npm ci
run_step "tsc --noEmit" npx tsc --noEmit
run_step "npm test" npm test
run_step "npm run build" npm run build
echo "==> warm.sh done"
