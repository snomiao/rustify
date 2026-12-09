#!/usr/bin/env bash
# templates/cli on its two examples, tests/e2e/cli/cli.json (a program with
# commands) and single.json (one without). For each, the parity cases that
# cli-spec.mjs writes are run with templates/parity/parity.mjs:
#
#   1. the TypeScript half against itself (the cases are deterministic),
#   2. the TypeScript half (args.ts under bun) against the Rust half (args.rs,
#      clap), which must give the same bytes and exit code in every case,
#   3. under bun against under node, where node runs TypeScript (22.18 on).
#
# First it checks that src/cli_spec.rs and src/single_spec.rs are what the
# two files give. Needs bun, node and cargo; cargo fetches clap. Nothing is
# installed anywhere: the build goes to a temp directory (or
# CARGO_TARGET_DIR), which is removed at the end.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
SPEC="$REPO/templates/cli/cli-spec.mjs"
PARITY="$REPO/templates/parity/parity.mjs"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
TARGET="${CARGO_TARGET_DIR:-$WORK/target}"

node "$SPEC" rust "$HERE/cli.json" --out "$HERE/src/cli_spec.rs" --check
node "$SPEC" rust "$HERE/single.json" --out "$HERE/src/single_spec.rs" --check
node "$SPEC" cases "$HERE/cli.json" > "$WORK/multi.json"
node "$SPEC" cases "$HERE/single.json" > "$WORK/single.json"

CARGO_TARGET_DIR="$TARGET" cargo build --release --quiet --manifest-path "$HERE/Cargo.toml"
BIN="$TARGET/release/hello"

cd "$HERE"
# A node that runs TypeScript as it is (23 on; 22.18 on with a warning
# that --no-warnings keeps off stderr) runs the TypeScript half too: its
# util.parseArgs is node's own, not bun's.
NODE_RUNS_TS=""
if node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)'; then NODE_RUNS_TS=1; fi

# The runner passes no variable of its own environment on; a leading env does.
for spec in multi single; do
  TS="env CLI_SPEC=$spec bun $HERE/hello.ts"
  node "$PARITY" --cases "$WORK/$spec.json" --ts "$TS" --rs "$TS"
  node "$PARITY" --cases "$WORK/$spec.json" --ts "$TS" --rs "env CLI_SPEC=$spec $BIN"
  if [ -n "$NODE_RUNS_TS" ]; then
    node "$PARITY" --cases "$WORK/$spec.json" --ts "$TS" --rs "env CLI_SPEC=$spec node --no-warnings $HERE/hello.ts"
  else
    echo "node $(node --version) runs no TypeScript: the TypeScript half was not run under node"
  fi
done
