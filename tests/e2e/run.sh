#!/usr/bin/env bash
# End-to-end rehearsal of the npm delivery in templates/npm, on this machine:
#
#   build a toy Rust binary → pack it → publish to a throwaway local registry
#   → install it globally with bun and with npm → check that the installed
#   command is the native binary, that it survives an upgrade, and how fast
#   it starts. Then the same for a package that still ships JavaScript: what
#   the binary hands back, what it answers itself, what smoke.mjs makes of
#   both, and what runs where there is no binary to start (the package's
#   own JavaScript, or for a native package the error that says so).
#
# Nothing touches the real registry or your real global installs: every
# install goes to a temp directory that is removed at the end. So does the
# cache in which launcher v5 keeps commands under pnpm (RUSTIFY_CACHE_DIR is
# set for everything started here).
#
#   tests/e2e/run.sh            launchers use bun (the default)
#   RUNTIME=node tests/e2e/run.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
PACK="$REPO/templates/npm/pack.mjs"
SMOKE="$REPO/templates/npm/smoke.mjs"
RUNTIME="${RUNTIME:-bun}"
# `toy node-path` answers only where this is not set, as a careful port does.
unset NODE_PATH
NAME="rustify-e2e-toy"
# Resolved, because macOS hands out temp directories behind a symlink.
WORK="$(cd "$(mktemp -d)" && pwd -P)"
REG_PID=""
cleanup() {
  [ -n "${KEEP:-}" ] && { echo "kept: $WORK"; [ -n "$REG_PID" ] && kill "$REG_PID" 2>/dev/null; return; }
  [ -n "$REG_PID" ] && kill "$REG_PID" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT
# Where the launcher keeps commands outside the package manager's tree (see
# "The commands directory" in templates/npm/launcher.cjs): not in your cache.
export RUSTIFY_CACHE_DIR="$WORK/cache"

pass() { printf '  ok    %s\n' "$1"; }
die() { printf '  FAIL  %s\n' "$1"; exit 1; }
is_script() { [ "$(head -c 2 "$1")" = '#!' ]; }
# Milliseconds per run, averaged over 30 runs.
bench() {
  local start end i
  start=$(date +%s%N)
  for i in $(seq 30); do "$@" >/dev/null; done
  end=$(date +%s%N)
  awk -v ns=$((end - start)) 'BEGIN { printf "%.1f", ns / 30 / 1000000 }'
}

KEY="$(node -p '(process.platform === "android" ? "linux" : process.platform) + "-" + process.arch')"
case "$KEY" in
  linux-x64) FOREIGN=darwin-arm64 ;;
  *) FOREIGN=linux-x64 ;;
esac
EXT=""; case "$KEY" in win32-*) EXT=".exe" ;; esac
TRIPLE="$(node -p 'require(process.argv[1])[process.argv[2]].triple' "$REPO/templates/npm/platforms.json" "$KEY")"

echo "== build (host platform: $KEY, launcher runtime: $RUNTIME)"
build() { # $1 = version
  TOY_VERSION="$1" cargo build --release --quiet --manifest-path "$HERE/toy/Cargo.toml" --target-dir "$WORK/target"
  mkdir -p "$WORK/artifacts-$1/$KEY" "$WORK/artifacts-$1/$FOREIGN"
  cp "$WORK/target/release/toy$EXT" "$WORK/artifacts-$1/$KEY/toy$EXT"
  # A second binary, without the hand-back helper.
  cp "$WORK/target/release/toy-helper$EXT" "$WORK/artifacts-$1/$KEY/toy-helper$EXT"
  # And the toy with the hand-back helper as ported projects carry it today (v6).
  cp "$WORK/target/release/toy-v6$EXT" "$WORK/artifacts-$1/$KEY/toy-v6$EXT"
  # The notices of the crates in them, as the build job writes them
  # (rust-npm-build.yml). The stand-in for $FOREIGN has none.
  node "$REPO/templates/npm/notices.mjs" --manifest "$HERE/toy/Cargo.toml" --bins "toy toy-helper toy-v6" \
    --target "$TRIPLE" --out "$WORK/artifacts-$1/$KEY/THIRD-PARTY-NOTICES" >/dev/null
  # A build for some other platform, to prove it is NOT installed here.
  FEXT=""; case "$FOREIGN" in win32-*) FEXT=".exe" ;; esac
  echo "not for this machine" > "$WORK/artifacts-$1/$FOREIGN/toy$FEXT"
}

mkdir -p "$WORK/project"
cat > "$WORK/project/package.json" <<EOF
{
  "name": "$NAME",
  "version": "0.0.0",
  "description": "rustify end-to-end fixture",
  "license": "MIT",
  "rustify": {
    "bins": { "toy": "toy", "toy-alias": "toy" },
    "runtime": "$RUNTIME"
  }
}
EOF
printf 'MIT License\n\nCopyright (c) rustify end-to-end fixture\n' > "$WORK/project/LICENSE"

echo "== local registry"
# With no upstream: what was not published here is not looked for on the
# real registry either (the toy packages depend on nothing else).
export RUSTIFY_UPSTREAM_REGISTRY=""
node "$REPO/templates/npm/registry.mjs" "$WORK/registry" > "$WORK/registry.url" &
REG_PID=$!
for _ in $(seq 50); do [ -s "$WORK/registry.url" ] && break; sleep 0.1; done
REGISTRY="$(cat "$WORK/registry.url")"
[ -n "$REGISTRY" ] || die "registry did not start"
echo "//${REGISTRY#http://}/:_authToken=e2e" > "$WORK/npmrc"
export NPM_CONFIG_USERCONFIG="$WORK/npmrc" NPM_CONFIG_TOKEN=e2e

release() { # $1 = version
  build "$1"
  node "$PACK" pack --package "$WORK/project/package.json" --artifacts "$WORK/artifacts-$1" \
    --version "$1" --out "$WORK/npm-dist-$1" --allow-missing >/dev/null
  node "$PACK" publish --out "$WORK/npm-dist-$1" --registry "$REGISTRY" >/dev/null
}
release 1.2.3
pass "packed and published $NAME@1.2.3 (+ $KEY and $FOREIGN builds)"
# The packer reads the hand-back helper out of the binaries, and the builds of
# all platforms count. The stand-in for $FOREIGN's build has no helper in it,
# so the answer for the toy's binary is "none" here; the hybrid package below,
# packed from this machine's build alone, shows the helper itself.
[ "$(node -p 'const r = require(process.argv[1]).rustify; [r.launcher, r.mode, r.helper.toy].join(" ")' "$WORK/npm-dist-1.2.3/main/package.json")" = "6 native 0" ] \
  && pass "the packed package.json says launcher 6, native, and the least helper among the builds of the toy's binary" \
  || die "the packed rustify block is $(node -p 'JSON.stringify(require(process.argv[1]).rustify)' "$WORK/npm-dist-1.2.3/main/package.json")"
node "$PACK" publish --out "$WORK/npm-dist-1.2.3" --registry "$REGISTRY" | grep -q "already published" \
  && pass "publishing the same release again is a no-op" || die "re-publish was not tolerated"
# The platform package carries the project's LICENSE and the notices of the
# crates in its binaries: cfg-if everywhere, scopeguard on Windows only.
PLATFORM_DIST="$WORK/npm-dist-1.2.3/$KEY"
[ "$(node -p 'JSON.stringify(require(process.argv[1]).files)' "$PLATFORM_DIST/package.json")" = '["bin","LICENSE","THIRD-PARTY-NOTICES"]' ] \
  && cmp -s "$WORK/project/LICENSE" "$PLATFORM_DIST/LICENSE" && cmp -s "$WORK/project/LICENSE" "$WORK/npm-dist-1.2.3/main/LICENSE" \
  && pass "the $KEY package names LICENSE and THIRD-PARTY-NOTICES in its files, and both packages carry the project's LICENSE" \
  || die "the $KEY package: $(cat "$PLATFORM_DIST/package.json"; ls "$PLATFORM_DIST" "$WORK/npm-dist-1.2.3/main")"
NOTICES="$(cat "$PLATFORM_DIST/THIRD-PARTY-NOTICES")"
case "$KEY" in win32-*) want_scopeguard=yes ;; *) want_scopeguard=no ;; esac
has_scopeguard=no; [[ "$NOTICES" == *$'\nscopeguard 1.'* ]] && has_scopeguard=yes
[[ "$(tr '\n' ' ' <<< "$NOTICES")" == *" built for $TRIPLE. "* && "$NOTICES" == *$'\ncfg-if 1.'*$'\n  License: MIT OR Apache-2.0\n'* \
  && "$NOTICES" == *"Apache License"* && "$NOTICES" == *"Permission is hereby granted"* && "$has_scopeguard" = "$want_scopeguard" ]] \
  && pass "its THIRD-PARTY-NOTICES lists cfg-if with its license texts$( [ "$want_scopeguard" = yes ] && echo ", and scopeguard" || echo ", and not the Windows-only scopeguard")" \
  || die "THIRD-PARTY-NOTICES for $KEY: $NOTICES"

check_install() { # $1 = label, $2 = bin dir, $3 = node_modules dir
  local label="$1" bin="$2/toy" mods="$3" out
  [ -e "$bin" ] || die "$label: no toy command in $2"
  [ ! -e "$mods/$NAME-$FOREIGN" ] && pass "$label: $FOREIGN build was not installed" \
    || die "$label: installed a build for another platform"
  is_script "$bin" && pass "$label: fresh install starts through the launcher" \
    || die "$label: expected a launcher before the first run"
  out="$("$bin" hello)"
  [[ "$out" == *"version=1.2.3"* && "$out" == *'args=["hello"]'* ]] && pass "$label: first run works ($RUNTIME launcher)" \
    || die "$label: first run printed: $out"
  if is_script "$bin"; then die "$label: the command is still a script after the first run"; fi
  pass "$label: after the first run the command is the native binary"
  out="$("$bin" again)"
  # Linux reports the resolved file; macOS reports the path it was started through.
  [[ "$out" == *"exe=$(realpath "$bin") "* || "$out" == *"exe=$bin "* ]] \
    && pass "$label: second run is native, with no launcher in between" \
    || die "$label: second run printed: $out"
  is_script "$2/toy-alias" && die "$label: the second command was not linked" || true
  out="$("$2/toy-alias")"
  [[ "$out" == *"/toy-alias "* ]] && pass "$label: a second command of the same binary keeps its own name" \
    || die "$label: alias printed: $out"
  set +e; "$bin" exit 7 >/dev/null; local code=$?; set -e
  [ "$code" = 7 ] && pass "$label: exit code is passed through" || die "$label: exit code was $code"
  cmp -s "$mods/$NAME-$KEY/LICENSE" "$WORK/project/LICENSE" && cmp -s "$mods/$NAME-$KEY/THIRD-PARTY-NOTICES" "$PLATFORM_DIST/THIRD-PARTY-NOTICES" \
    && pass "$label: the installed $KEY package has the LICENSE and THIRD-PARTY-NOTICES" \
    || die "$label: the installed $KEY package holds: $(ls -A "$mods/$NAME-$KEY" 2>&1)"
}

echo "== bun i -g"
export BUN_INSTALL="$WORK/bun" BUN_INSTALL_CACHE_DIR="$WORK/bun-cache"
BUN_MODS="$BUN_INSTALL/install/global/node_modules"
bun i -g "$NAME" --registry "$REGISTRY" >"$WORK/bun-install.log" 2>&1 || { cat "$WORK/bun-install.log"; die "bun i -g failed"; }
# bun runs no untrusted install script: it blocks rustify's postinstall
# (where the launchers name bun), which bun needs not, and the launchers stay
# as packed.
if [ "$RUNTIME" = bun ]; then
  grep -qi "Blocked 1 postinstall" "$WORK/bun-install.log" \
    && cmp -s "$WORK/npm-dist-1.2.3/main/rustify/toy" "$BUN_MODS/$NAME/rustify/toy" \
    && pass "bun: it blocked rustify's postinstall (\"Blocked 1 postinstall\"), and the launcher is byte for byte as packed" \
    || die "bun: $(cat "$WORK/bun-install.log")"
else
  grep -qi "blocked" "$WORK/bun-install.log" && die "bun reported a blocked install script" \
    || pass "bun: no install script involved"
fi
check_install bun "$BUN_INSTALL/bin" "$BUN_MODS"

echo "== npm i -g"
if command -v npm >/dev/null 2>&1; then
  NPM_PREFIX="$WORK/npm"
  npm i -g --prefix "$NPM_PREFIX" "$NAME" --registry "$REGISTRY" >"$WORK/npm-install.log" 2>&1 || { cat "$WORK/npm-install.log"; die "npm i -g failed"; }
  check_install npm "$NPM_PREFIX/bin" "$NPM_PREFIX/lib/node_modules/$NAME/node_modules"
else
  echo "  skip  npm is not installed on this machine"
fi
echo "== rustify's postinstall: npm i -g with bun found, and with none"
if command -v npm >/dev/null 2>&1 && [ "$RUNTIME" = bun ]; then
  PACKED="$WORK/npm-dist-1.2.3/main/rustify/toy"
  # With bun in PATH: the launchers are as packed (before any first run,
  # which puts the binary in their place).
  npm i -g --prefix "$WORK/npm-withbun" "$NAME@1.2.3" --registry "$REGISTRY" >/dev/null 2>&1 || die "npm i -g with bun failed"
  cmp -s "$PACKED" "$WORK/npm-withbun/lib/node_modules/$NAME/rustify/toy" && cmp -s "$PACKED" "$WORK/npm-withbun/lib/node_modules/$NAME/rustify/toy-alias" \
    && pass "npm, bun found: the postinstall changed nothing, the launchers are byte for byte as packed" \
    || die "npm, bun found: an installed launcher differs from the packed one"
  # A PATH without any directory that holds bun.
  NOBUN_PATH=""
  IFS=: read -ra DIRS <<< "$PATH"
  for d in "${DIRS[@]}"; do [ -n "$d" ] && [ ! -x "$d/bun" ] && NOBUN_PATH="${NOBUN_PATH:+$NOBUN_PATH:}$d"; done
  # (In a shell of its own: this one remembers where it found bun before.)
  /usr/bin/env PATH="$NOBUN_PATH" sh -c 'command -v bun' >/dev/null 2>&1 && die "bun is still in the PATH made without it: $(/usr/bin/env PATH="$NOBUN_PATH" sh -c 'command -v bun')"
  PATH="$NOBUN_PATH" npm i -g --prefix "$WORK/npm-nobun" "$NAME@1.2.3" --registry "$REGISTRY" >"$WORK/npm-nobun.log" 2>&1 \
    || { cat "$WORK/npm-nobun.log"; die "npm i -g without bun failed"; }
  LAUNCHER="$WORK/npm-nobun/lib/node_modules/$NAME/rustify/toy"
  [ "$(head -1 "$LAUNCHER")" = "#!/usr/bin/env node" ] && cmp -s <(tail -n +2 "$LAUNCHER") <(tail -n +2 "$PACKED") \
    && pass "npm, no bun: the postinstall gave the launcher #!/usr/bin/env node, the rest as packed" \
    || die "npm, no bun: the launcher begins $(head -1 "$LAUNCHER")"
  out="$(PATH="$NOBUN_PATH" "$WORK/npm-nobun/bin/toy" hello 2>&1)"
  [[ "$out" == *"version=1.2.3"* ]] && pass "npm, no bun: the first run works, on node" || die "npm, no bun: the first run printed: $out"
  is_script "$WORK/npm-nobun/bin/toy" && die "npm, no bun: the command is still a script after the first run" \
    || pass "npm, no bun: and the command is the native binary afterwards"
  # --ignore-scripts: no postinstall, so the launcher keeps bun's line.
  PATH="$NOBUN_PATH" npm i -g --ignore-scripts --prefix "$WORK/npm-noscripts" "$NAME@1.2.3" --registry "$REGISTRY" >/dev/null 2>&1 || die "npm i -g --ignore-scripts failed"
  [ "$(head -1 "$WORK/npm-noscripts/lib/node_modules/$NAME/rustify/toy")" = "#!/usr/bin/env bun" ] \
    && pass "npm --ignore-scripts: the launcher keeps #!/usr/bin/env bun (without bun the command does not start: a known gap)" \
    || die "npm --ignore-scripts changed the launcher"
else
  echo "  skip  npm is not installed, or the launchers name $RUNTIME"
fi

# Under bun and npm on Linux and macOS the command is the binary itself, inside
# the package: a commands directory is for pnpm, and for Windows.
case "$KEY" in
  win32-*) ;;
  *) [ ! -e "$RUSTIFY_CACHE_DIR" ] && pass "bun and npm made no commands directory" || die "a commands directory was made: $(find "$RUSTIFY_CACHE_DIR")" ;;
esac

echo "== upgrade"
release 1.2.4
# bun keeps registry answers for a few minutes; drop them to stand in for time passing.
rm -f "$BUN_INSTALL_CACHE_DIR"/*.npm
bun i -g "$NAME@latest" --registry "$REGISTRY" >"$WORK/bun-upgrade.log" 2>&1 || { cat "$WORK/bun-upgrade.log"; die "bun upgrade failed"; }
out="$("$BUN_INSTALL/bin/toy")"
[[ "$out" == *"version=1.2.4"* ]] && pass "bun: upgrade runs the new binary, not a stale link" || die "after upgrade: $out"
out="$("$BUN_INSTALL/bin/toy")"
[[ "$out" == *"version=1.2.4"* ]] && ! is_script "$BUN_INSTALL/bin/toy" && pass "bun: upgraded command is native again" \
  || die "after upgrade, second run: $out"

echo "== opt out"
export BUN_INSTALL="$WORK/bun-nolink"
bun i -g "$NAME" --registry "$REGISTRY" >/dev/null 2>&1
out="$(RUSTIFY_NO_LINK=1 "$BUN_INSTALL/bin/toy")"
is_script "$BUN_INSTALL/bin/toy" && [[ "$out" == *"root=$BUN_INSTALL/install/global/node_modules/$NAME "* ]] \
  && pass "RUSTIFY_NO_LINK=1 leaves the package untouched and tells the binary where the package is" \
  || die "opt out: $out"

echo "== pnpm add -g"
# pnpm writes its commands as sh scripts, and the package sits in its store,
# which other installs share. The launcher leaves the store alone: it gives
# every command a file of its own name in the commands directory and pnpm's
# scripts a short cut to it.
# $1 = one of pnpm's scripts: the directory of the file its short cut starts.
commands_dir() { sed -n "s|^  exec '\(.*\)/[^/]*' \"\$@\"\$|\1|p" "$1" | head -1; }
# $1 = a script, $2 = the command, $3 = the version, $4 = the cache it is in
# (default: this run's), $5 = the package (default: the toy): whether the
# first thing the script starts is that command's file in a commands
# directory, and the script is one the launcher rewrote, without pnpm's line.
starts_command() {
  local cache="${4:-$RUSTIFY_CACHE_DIR}" package="${5:-$NAME}"
  grep -m1 '^ *exec ' "$1" | grep -q "^  exec '$cache/$package/bin/$3/commands-[0-9a-f]\{12\}/$2' \"\$@\"\$" \
    && ! grep -q 'cmd-shim-target=' "$1" && grep -q "rustify-launcher=.*/rustify/$2\$" "$1"
}
if command -v pnpm >/dev/null 2>&1; then
  PNPM_ENV=(env "PNPM_HOME=$WORK/pnpm" "PATH=$WORK/pnpm/bin:$WORK/pnpm:$PATH")
  PNPM_OPTS=(--registry "$REGISTRY" --store-dir "$WORK/pnpm-store" --cache-dir "$WORK/pnpm-cache")
  mkdir -p "$WORK/pnpm"
  "${PNPM_ENV[@]}" pnpm add -g "$NAME@1.2.3" "${PNPM_OPTS[@]}" >"$WORK/pnpm-install.log" 2>&1 \
    || { cat "$WORK/pnpm-install.log"; die "pnpm add -g failed"; }
  PNPM_BIN="$WORK/pnpm/bin"; [ -e "$PNPM_BIN/toy" ] || PNPM_BIN="$WORK/pnpm"
  [ -f "$PNPM_BIN/toy" ] && ! [ -L "$PNPM_BIN/toy" ] && is_script "$PNPM_BIN/toy" \
    && pass "pnpm $("${PNPM_ENV[@]}" pnpm --version): the command is a script of pnpm's" || die "pnpm: no script at $PNPM_BIN/toy"
  # The launcher as it is in pnpm's store (pnpm 11: its global virtual store;
  # before: global/5/.pnpm), and every file beside it.
  store_launcher="$(find "$WORK/pnpm-store" "$WORK/pnpm" -path "*/node_modules/$NAME/rustify/toy" -type f 2>/dev/null | head -1)"
  [ -n "$store_launcher" ] || die "pnpm: the launcher was not found in pnpm's store"
  # Every file of pnpm's store and of its global directory, the platform
  # package's binary among them (the commands are hard links to it): content,
  # and which of them may be run.
  store_files() {
    local dirs=("$WORK/pnpm-store"); [ -d "$WORK/pnpm/global" ] && dirs+=("$WORK/pnpm/global")
    { find "${dirs[@]}" -type f -exec cksum {} +
      find "${dirs[@]}" -type f -perm -100 -exec echo executable {} ';'; } 2>/dev/null | sort
  }
  store_before="$(store_files)"; cp "$store_launcher" "$WORK/pnpm-launcher.before"
  out="$("${PNPM_ENV[@]}" "$PNPM_BIN/toy" hello)"
  [[ "$out" == *"version=1.2.3"* && "$out" == *'args=["hello"]'* ]] && pass "pnpm: first run works ($RUNTIME launcher)" \
    || die "pnpm: first run printed: $out"
  starts_command "$PNPM_BIN/toy" toy 1.2.3 \
    && pass "pnpm: after the first run its script starts the command's file in the commands directory" \
    || die "pnpm: the script is now: $(cat "$PNPM_BIN/toy")"
  CMDS="$(commands_dir "$PNPM_BIN/toy")"
  # The platform package in pnpm's store: .pnpm/<name>@<version>-<key>/… up to
  # pnpm 10, <store>/v11/links/@/<name>/<version>-<key>/… from pnpm 11.
  store_root="$(realpath "$(dirname "$store_launcher")/..")"
  store_binary="$(realpath "$(dirname "$store_launcher")/../../$NAME-$KEY/bin/toy")"
  [ "$(cat "$CMDS/package-root")" = "$store_root" ] && [ "$CMDS/toy" -ef "$store_binary" ] && [ "$CMDS/toy-alias" -ef "$store_binary" ] \
    && [ "$(ls "$CMDS" | sort | tr '\n' ' ')" = "package-root toy toy-alias " ] \
    && pass "pnpm: the commands directory holds the record of the package and a hard link to the binary under each command's name" \
    || die "pnpm: the commands directory $CMDS: $(ls -la "$CMDS"; cat "$CMDS/package-root")"
  out="$("${PNPM_ENV[@]}" "$PNPM_BIN/toy" again)"
  [[ "$out" == *"exe=$CMDS/toy "* && "$out" == *"argv0=$CMDS/toy "* && "$out" == *"root=$store_root "* ]] \
    && pass "pnpm: second run is native, with no launcher in between, and the binary knows its package" \
    || die "pnpm: second run printed: $out"
  # The first run of `toy` rewired every command of the package. One that is
  # named otherwise than its binary starts it directly too, under its own name
  # (launcher v4 kept such a command on the launcher).
  starts_command "$PNPM_BIN/toy-alias" toy-alias 1.2.3 || die "pnpm: toy-alias's script is: $(cat "$PNPM_BIN/toy-alias")"
  out="$("${PNPM_ENV[@]}" "$PNPM_BIN/toy-alias")"
  [[ "$out" == *"exe=$CMDS/toy-alias "* && "$out" == *"argv0=$CMDS/toy-alias "* && "$out" == *"root=$store_root "* ]] \
    && pass "pnpm: a second command of the same binary is native too, under its own name" || die "pnpm: alias printed: $out"
  set +e; "${PNPM_ENV[@]}" "$PNPM_BIN/toy" exit 7 >/dev/null; code=$?; set -e
  [ "$code" = 7 ] && pass "pnpm: exit code is passed through" || die "pnpm: exit code was $code"
  cmp -s "$store_launcher" "$WORK/pnpm-launcher.before" && [ "$(store_files)" = "$store_before" ] \
    && pass "pnpm: nothing in pnpm's store was written" || die "pnpm: the store changed: $(store_files)"
  # A cache is cleared now and then. pnpm's own script, which the launcher
  # kept below the short cut, then starts the launcher, which puts the file back.
  rm -rf "$RUSTIFY_CACHE_DIR"
  out="$("${PNPM_ENV[@]}" "$PNPM_BIN/toy-alias" after the cache was cleared)"
  [[ "$out" == *"version=1.2.3"* && "$out" == *"exe=$CMDS/toy-alias "* ]] && [ -x "$CMDS/toy" ] && [ -f "$CMDS/package-root" ] \
    && pass "pnpm: with the cache cleared the command still works, and its file is back" \
    || die "pnpm: after the cache was cleared: $out"
  out="$("${PNPM_ENV[@]}" "$PNPM_BIN/toy-alias")"
  [[ "$out" == *"exe=$CMDS/toy-alias "* ]] && pass "pnpm: and the next run is native again" || die "pnpm: after the cache was cleared, second run: $out"
  "${PNPM_ENV[@]}" pnpm add -g "$NAME@1.2.4" "${PNPM_OPTS[@]}" >"$WORK/pnpm-upgrade.log" 2>&1 \
    || { cat "$WORK/pnpm-upgrade.log"; die "pnpm upgrade failed"; }
  out="$("${PNPM_ENV[@]}" "$PNPM_BIN/toy")"
  [[ "$out" == *"version=1.2.4"* ]] && pass "pnpm: upgrade runs the new binary, not the old one" || die "pnpm: after upgrade: $out"
  out="$("${PNPM_ENV[@]}" "$PNPM_BIN/toy")"
  [[ "$out" == *"version=1.2.4"* ]] && starts_command "$PNPM_BIN/toy" toy 1.2.4 \
    && pass "pnpm: upgraded command is native again" || die "pnpm: after upgrade, second run: $out"
  # The old version's commands directory goes when no install uses it any
  # more, and stays while one does: pnpm 10 and before remove the old package,
  # pnpm 11 and later keep it in the global virtual store until it is pruned.
  if [ -f "$store_root/package.json" ]; then
    [ -x "$CMDS/toy" ] && pass "pnpm: the old version's commands directory stays while pnpm keeps that version's package" \
      || die "pnpm: $CMDS was removed although $store_root is still there"
  else
    [ ! -e "$CMDS" ] && [ ! -e "$(dirname "$CMDS")" ] && pass "pnpm: the old version's commands directory was removed with its package" \
      || die "pnpm: $CMDS is still there although its package is gone: $(ls -la "$CMDS")"
  fi
  # A project's own install, its command started from the project's directory
  # (`pnpm exec` and package scripts put node_modules/.bin in PATH instead).
  # Its user names no cache: the commands go to HOME/.cache.
  # pnpm 11 and later stop a project's install at a dependency's install
  # script nobody approved (the launcher's postinstall), whatever runtimes the
  # machine has: a known gap, written in docs/npm-distribution.md. Approved,
  # the install goes on.
  pnpm_project_add() {
    (cd "$1" && "${PNPM_ENV[@]}" pnpm add "$NAME@1.2.4" "${PNPM_OPTS[@]}" >"$1.log" 2>&1) && return 0
    grep -q ERR_PNPM_IGNORED_BUILDS "$1.log" || return 1
    pass "pnpm: adding the package to a project stops at ERR_PNPM_IGNORED_BUILDS until its postinstall is approved (a known gap)"
    (cd "$1" && "${PNPM_ENV[@]}" pnpm add "$NAME@1.2.4" "${PNPM_OPTS[@]}" "--allow-build=$NAME" >"$1.log" 2>&1)
  }
  mkdir -p "$WORK/pnpm-project" "$WORK/pnpm-user"
  printf '{ "name": "pnpm-project", "version": "1.0.0", "private": true }\n' > "$WORK/pnpm-project/package.json"
  pnpm_project_add "$WORK/pnpm-project" || { cat "$WORK/pnpm-project.log"; die "pnpm add in a project failed"; }
  out="$(cd "$WORK/pnpm-project" && env -u RUSTIFY_CACHE_DIR -u XDG_CACHE_HOME "HOME=$WORK/pnpm-user" "${PNPM_ENV[@]:1}" ./node_modules/.bin/toy hello)"
  [[ "$out" == *"version=1.2.4"* ]] && starts_command "$WORK/pnpm-project/node_modules/.bin/toy" toy 1.2.4 "$WORK/pnpm-user/.cache" \
    && pass "pnpm: a project's node_modules/.bin/toy gets its short cut too, to a commands directory in the user's own cache" \
    || die "pnpm: in a project: $out / $(cat "$WORK/pnpm-project/node_modules/.bin/toy")"
  # The project is deleted. Its commands directory is no install's any more,
  # and goes when the next one of the package is made in that cache: here by
  # the first run in a second project.
  PROJECT_CMDS="$(commands_dir "$WORK/pnpm-project/node_modules/.bin/toy")"
  project_root="$(cat "$PROJECT_CMDS/package-root")"
  rm -rf "$WORK/pnpm-project"
  mkdir -p "$WORK/pnpm-project-2"
  printf '{ "name": "pnpm-project-2", "version": "1.0.0", "private": true }\n' > "$WORK/pnpm-project-2/package.json"
  pnpm_project_add "$WORK/pnpm-project-2" || { cat "$WORK/pnpm-project-2.log"; die "pnpm add in a second project failed"; }
  out="$(cd "$WORK/pnpm-project-2" && env -u RUSTIFY_CACHE_DIR -u XDG_CACHE_HOME "HOME=$WORK/pnpm-user" "${PNPM_ENV[@]:1}" ./node_modules/.bin/toy hello)"
  SECOND_CMDS="$(commands_dir "$WORK/pnpm-project-2/node_modules/.bin/toy")"
  [[ "$out" == *"version=1.2.4"* && "$out" == *"exe=$SECOND_CMDS/toy "* ]] || die "pnpm: in a second project: $out"
  if [ -e "$project_root/package.json" ]; then
    # (A pnpm that keeps a project's packages in a store all projects share.)
    echo "  note  pnpm kept the deleted project's package ($project_root), so its commands directory stays in use"
  else
    [ ! -e "$PROJECT_CMDS" ] && [ -x "$SECOND_CMDS/toy" ] \
      && pass "pnpm: the commands directory of an install that is gone was removed when the next one was made" \
      || die "pnpm: $PROJECT_CMDS is still there although $project_root is gone: $(ls -la "$PROJECT_CMDS")"
  fi
  # (pnpm remove takes no --registry.)
  "${PNPM_ENV[@]}" pnpm remove -g "$NAME" --store-dir "$WORK/pnpm-store" --cache-dir "$WORK/pnpm-cache" >"$WORK/pnpm-remove.log" 2>&1 \
    || { cat "$WORK/pnpm-remove.log"; die "pnpm remove -g failed"; }
  [ ! -e "$PNPM_BIN/toy" ] && [ ! -e "$PNPM_BIN/toy-alias" ] && pass "pnpm: \`pnpm remove -g\` takes the rewritten command away" \
    || die "pnpm: remove left $(ls "$PNPM_BIN")"
else
  echo "  skip  pnpm is not installed on this machine"
fi

echo "== the binary's environment, in a directory with .env files"
# The launcher's bun loads them into process.env. The binary has to start with
# what the shell gave the command instead, byte for byte, and the root
# variable: \`toy env\` writes the environment as the system holds it.
mkdir -p "$WORK/dotenv"
printf 'FROM_DOTENV=yes\nSHARED=from-dotenv\nNODE_ENV=production\n' > "$WORK/dotenv/.env"
printf 'FROM_LOCAL=yes\n' > "$WORK/dotenv/.env.local"
printf 'FROM_PRODUCTION=yes\n' > "$WORK/dotenv/.env.production"
printf 'FROM_DEVELOPMENT=yes\n' > "$WORK/dotenv/.env.development"
# On macOS node (CoreFoundation, as it starts) puts __CF_USER_TEXT_ENCODING
# into its own environment when it is missing (an SSH session, env -i) or
# names another user, and a node launcher passes its process.env on, as v2
# did: the binary would have one entry more than the shell. A Terminal window
# has it already; it is set here as there, "0x<uid>:0x0:0x0", which
# CoreFoundation keeps.
terminal_text_encoding() {
  if [ "$RUNTIME" = node ] && [ "$(uname -s)" = Darwin ]; then
    local own; own="$(printf '0x%X' "$(id -u)")"
    case "${__CF_USER_TEXT_ENCODING-}" in "$own":*) ;; *) export __CF_USER_TEXT_ENCODING="$own:0x0:0x0" ;; esac
  fi
}
# $1 = label, $2 = an installed command that has not run yet, $3 = the working
# directory, $4 = the runtime that starts the command (empty: the command's
# own #! line), then the arguments for /usr/bin/env that make the environment.
env_exact() {
  local label="$1" cmd="$2" dir="$3" runner="$4"
  shift 4
  is_script "$cmd" || die "$label: expected a launcher before the first run"
  # env starts both, with one environment (bash would give each its own \`_\`).
  # The \`true\` keeps bash from starting the last one in place of the
  # subshell, which it does with SHLVL one lower.
  (cd "$dir" && terminal_text_encoding && /usr/bin/env "$@" "$WORK/target/release/toy$EXT" env "$WORK/env-direct.txt" \
    && /usr/bin/env "$@" ${runner:+"$runner"} "$cmd" env "$WORK/env-first.txt"; true)
  grep -v '^RUSTIFY_PACKAGE_ROOT=' "$WORK/env-first.txt" > "$WORK/env-first-own.txt" || true
  # From nothing at all (env -i), node on macOS has put __CF_USER_TEXT_ENCODING
  # into its own environment (see terminal_text_encoding), and a node launcher
  # passes its process.env on.
  if [ -n "$runner" ] && [ "$RUNTIME" = node ] && [ "$(uname -s)" = Darwin ]; then
    grep -v '^__CF_USER_TEXT_ENCODING=' "$WORK/env-first-own.txt" > "$WORK/env-first-own-cf.txt" || true
    mv "$WORK/env-first-own-cf.txt" "$WORK/env-first-own.txt"
  fi
  if cmp -s "$WORK/env-direct.txt" "$WORK/env-first-own.txt" && grep -q '^RUSTIFY_PACKAGE_ROOT=' "$WORK/env-first.txt"; then
    pass "$label: on the first run the binary gets the shell's environment byte for byte ($(wc -l < "$WORK/env-direct.txt" | tr -d ' ') entries) and the root variable, none of .env"
  else
    die "$label: the binary's environment on the first run is not the shell's:
$(diff "$WORK/env-direct.txt" "$WORK/env-first-own.txt" | sed -E 's/=.*/=…/' | head -20)"
  fi
}
env_check() { # $1 = label, $2 = an installed command that has not run yet
  env_exact "$1" "$2" "$WORK/dotenv" "" SHARED=mine
}
BUN_INSTALL="$WORK/bun-env" bun i -g "$NAME" --registry "$REGISTRY" >/dev/null 2>&1 || die "bun i -g into bun-env failed"
env_check bun "$WORK/bun-env/bin/toy"
if command -v npm >/dev/null 2>&1; then
  npm i -g --prefix "$WORK/npm-env" "$NAME" --registry "$REGISTRY" >/dev/null 2>&1 || die "npm i -g into npm-env failed"
  env_check npm "$WORK/npm-env/bin/toy"
fi

echo "== the binary's environment, after a preload that deletes a variable of the user's, and from an empty one"
# The launcher's bun runs a preload of the working directory's bunfig.toml, or
# one in BUN_OPTIONS, before the launcher. On Linux and macOS what it deletes
# or sets in process.env stays there: the binary gets the shell's environment
# byte for byte all the same. From \`env -i\` it gets nothing but the root
# variable, while bun's process.env holds the .env files. (A node launcher
# runs no preload; it gets the same.)
cat > "$WORK/preload.cjs" <<EOF
require("fs").appendFileSync("$WORK/preload.log", "ran in " + require("path").basename(process.argv[1]) + "\n");
delete process.env.DROP_ME;
process.env.SET_BY_PRELOAD = "set";
process.env.NODE_ENV = "test";
EOF
mkdir -p "$WORK/dotenv-bunfig"
cp "$WORK/dotenv"/.env* "$WORK/dotenv-bunfig/"
printf 'preload = ["%s"]\n' "$WORK/preload.cjs" > "$WORK/dotenv-bunfig/bunfig.toml"
RUNNER="$(command -v "$RUNTIME")"
ran=0
preload_ran() { # $1 = label
  [ "$RUNTIME" = bun ] || return 0
  ran=$((ran + 1))
  [ "$(grep -c '^ran in toy$' "$WORK/preload.log" 2>/dev/null)" = "$ran" ] && pass "$1: and the preload did run in the launcher" \
    || die "$1: the preload did not run in the launcher: $(cat "$WORK/preload.log" 2>/dev/null)"
}
for installer in bun npm; do
  command -v "$installer" >/dev/null 2>&1 || continue
  for how in bunfig options empty; do
    if [ "$installer" = bun ]; then
      BUN_INSTALL="$WORK/env-bun-$how" bun i -g "$NAME" --registry "$REGISTRY" >/dev/null 2>&1 || die "bun i -g into env-bun-$how failed"
      cmd="$WORK/env-bun-$how/bin/toy"
    else
      npm i -g --prefix "$WORK/env-npm-$how" "$NAME" --registry "$REGISTRY" >/dev/null 2>&1 || die "npm i -g into env-npm-$how failed"
      cmd="$WORK/env-npm-$how/bin/toy"
    fi
    case "$how" in
      bunfig)
        env_exact "$installer: a bunfig.toml preload that deletes DROP_ME" "$cmd" "$WORK/dotenv-bunfig" "" SHARED=mine DROP_ME=exported
        preload_ran "$installer: bunfig.toml" ;;
      options)
        env_exact "$installer: a BUN_OPTIONS preload that deletes DROP_ME" "$cmd" "$WORK/dotenv" "" SHARED=mine DROP_ME=exported "BUN_OPTIONS=--preload $WORK/preload.cjs"
        preload_ran "$installer: BUN_OPTIONS" ;;
      empty)
        env_exact "$installer: env -i, $RUNTIME by its path" "$cmd" "$WORK/dotenv" "$RUNNER" -i ;;
    esac
  done
done

echo "== hybrid: a package that still ships JavaScript"
HYBRID="rustify-e2e-hybrid"
mkdir -p "$WORK/hybrid/dist"
printf '%s\n' \
  '{' \
  "  \"name\": \"$HYBRID\"," \
  '  "version": "2.0.0",' \
  '  "type": "module",' \
  '  "license": "MIT",' \
  '  "bin": { "toy": "dist/cli.js", "legacy": "dist/cli.js" },' \
  '  "files": ["dist"],' \
  '  "scripts": { "prepublishOnly": "exit 1" },' \
  '  "devDependencies": { "typescript": "^5" },' \
  '  "engines": { "node": ">=18" },' \
  "  \"rustify\": { \"mode\": \"hybrid\", \"bins\": { \"toy\": \"toy\", \"toy-alias\": \"toy\", \"toy-v6\": \"toy-v6\", \"plain\": \"toy-helper\" }, \"runtime\": \"$RUNTIME\" }" \
  '}' > "$WORK/hybrid/package.json"
# The JavaScript prints its arguments. `which-runtime`, `homedir`, `trace` and
# `root` are answered with the runtime it runs on, the home directory it sees,
# and the values of RUSTIFY_HANDBACK_TRACE and RUSTIFY_PACKAGE_ROOT.
# `exit-with <n>` ends it with that exit code.
printf '%s\n' \
  "#!/usr/bin/env $RUNTIME" \
  'import os from "node:os";' \
  'const answers = { "which-runtime": typeof Bun === "undefined" ? "node" : "bun", homedir: os.homedir(), trace: process.env.RUSTIFY_HANDBACK_TRACE ?? "unset", root: process.env.RUSTIFY_PACKAGE_ROOT ?? "unset" };' \
  'console.log("js cli:", process.argv.slice(2).map((arg) => (Object.hasOwn(answers, arg) ? answers[arg] : arg)).join(" "));' \
  'if (process.argv[2] === "exit-with") process.exit(Number(process.argv[3]));' \
  > "$WORK/hybrid/dist/cli.js"
chmod +x "$WORK/hybrid/dist/cli.js"
node "$PACK" pack --package "$WORK/hybrid/package.json" --artifacts "$WORK/artifacts-1.2.4" \
  --out "$WORK/npm-dist-hybrid" --allow-missing > "$WORK/pack-hybrid.log"
# `toy` carries the template's helper; `toy-v6` the helper as ported projects
# carry it today; `toy-helper`, behind `plain`, none. In a package that still
# ships JavaScript, only the first may be started from the commands directory
# by bun's shim on Windows, and the packer says so, from a release build.
[ "$(node -p 'const r = require(process.argv[1]).rustify; [r.mode, r.helper.toy, r.helper["toy-v6"], r.helper["toy-helper"]].join(" ")' "$WORK/npm-dist-hybrid/main/package.json")" = "hybrid 8 5 0" ] \
  && grep -q "hand-back helper: toy v8 or later; toy-v6 v5 or v6; toy-helper none" "$WORK/pack-hybrid.log" \
  && grep -q "note: under bun on Windows, toy-v6 will run from inside the package: its helper cannot find the package" "$WORK/pack-hybrid.log" \
  && grep -q "note: under bun on Windows, toy-helper will run from inside the package: a binary without the helper" "$WORK/pack-hybrid.log" \
  && pass "the packer names the helper of each binary: v8 in toy, v5 or v6 in toy-v6, none in toy-helper; the last two stay inside a hybrid package under bun on Windows" \
  || die "the packer said: $(cat "$WORK/pack-hybrid.log")"
node "$PACK" publish --out "$WORK/npm-dist-hybrid" --registry "$REGISTRY" >/dev/null
export BUN_INSTALL="$WORK/bun-hybrid"
bun i -g "$HYBRID" --registry "$REGISTRY" >/dev/null 2>&1 || die "bun i -g $HYBRID failed"
[ "$("$BUN_INSTALL/bin/legacy" still here)" = "js cli: still here" ] \
  && pass "a command that is still JavaScript keeps working" || die "the JavaScript command broke"
out="$(RUSTIFY_NO_LINK=1 "$BUN_INSTALL/bin/toy" js one)"
[ "$out" = "js cli: js one" ] && pass "native command hands an unported command to the JavaScript (through the launcher)" \
  || die "fallback through the launcher printed: $out"
"$BUN_INSTALL/bin/toy" native >/dev/null
if is_script "$BUN_INSTALL/bin/toy"; then die "hybrid: the command was not linked"; fi
out="$("$BUN_INSTALL/bin/toy" js two)"
[ "$out" = "js cli: js two" ] && pass "and still does once the command is the native binary itself" \
  || die "fallback from the linked binary printed: $out"
out="$("$BUN_INSTALL/bin/toy" js which-runtime)"
[ "$out" = "js cli: js $RUNTIME" ] && pass "the JavaScript runs on the runtime its own first line names ($RUNTIME)" \
  || die "the hand-back ran: $out (expected $RUNTIME)"
# The entry starts with `#!/usr/bin/env $RUNTIME`. Without that runtime on
# PATH the other one runs it (helper v8): bun for node, and node for bun, as
# the package's engines name node. With neither, one line says which the
# command needs, exit 127, where env would have said `No such file or
# directory` (as it still does for the script itself).
OTHER="$([ "$RUNTIME" = bun ] && echo node || echo bun)"
case "$RUNTIME" in node) WHERE=https://nodejs.org ;; *) WHERE=https://bun.sh ;; esac
mkdir -p "$WORK/no-runtime" "$WORK/only-$OTHER"
ln -s "$(command -v "$OTHER")" "$WORK/only-$OTHER/$OTHER"
out="$(PATH="$WORK/only-$OTHER" "$BUN_INSTALL/bin/toy" js which-runtime 2>&1)"
[ "$out" = "js cli: js $OTHER" ] && pass "with no $RUNTIME on PATH, $OTHER runs the JavaScript its first line gives to $RUNTIME" \
  || die "with only $OTHER on PATH the hand-back printed: $out"
ENTRY="$BUN_INSTALL/install/global/node_modules/$HYBRID/dist/cli.js"
set +e
direct="$(PATH="$WORK/no-runtime" "$ENTRY" js gone 2>&1)"; direct_code=$?
out="$(PATH="$WORK/no-runtime" "$BUN_INSTALL/bin/toy" js gone 2>&1)"; code=$?
set -e
[[ "$code" = 127 && "$direct_code" = 127 && "$direct" == "env: "* && "$out" == "toy needs $RUNTIME for js: $WHERE" ]] \
  && pass "with neither on PATH, the hand-back says in one line that toy needs $RUNTIME, exit $code (the script itself: env's words)" \
  || die "with no runtime on PATH the hand-back exited $code and printed: $out (the script itself: $direct_code, $direct)"
# RUSTIFY_PACKAGE_ROOT naming this package is the launcher's, and the
# JavaScript does not see it; a value of the user's naming something else stays.
out="$(RUSTIFY_PACKAGE_ROOT="$BUN_INSTALL/install/global/node_modules/$HYBRID" "$BUN_INSTALL/bin/toy" js root)"
[ "$out" = "js cli: js unset" ] && pass "the JavaScript does not see a RUSTIFY_PACKAGE_ROOT that names its package" \
  || die "RUSTIFY_PACKAGE_ROOT naming the package reached the JavaScript: $out"
out="$(RUSTIFY_PACKAGE_ROOT="$WORK/elsewhere" "$BUN_INSTALL/bin/toy" js root)"
[ "$out" = "js cli: js $WORK/elsewhere" ] && pass "and sees one that names another directory" \
  || die "RUSTIFY_PACKAGE_ROOT naming another directory did not reach the JavaScript: $out"

echo "== hybrid: a ported command that declines, and one that panics"
TOY="$BUN_INSTALL/bin/toy"
TRACE="rustify: handed back to the JavaScript"
[ "$("$TOY" answer 2>&1)" = "toy answers natively" ] && pass "a ported command prints the answer it worked out" \
  || die "toy answer printed: $("$TOY" answer 2>&1)"
out="$("$TOY" decline politely 2>&1)"
[ "$out" = "js cli: decline politely" ] && pass "a command that declines is handed back" || die "toy decline printed: $out"
out="$("$TOY" panic quietly 2>&1)"
[ "$out" = "js cli: panic quietly" ] && pass "a panic before anything was printed is handed back, and nothing else shows" \
  || die "toy panic printed: $out"
out="$("$TOY" panic-thread 2>&1)"
[ "$out" = "js cli: panic-thread" ] && pass "so is a panic in a worker thread the command started" \
  || die "toy panic-thread printed: $out"
set +e; out="$("$TOY" panic-late 2>&1)"; code=$?; set -e
[[ "$code" = 101 && "$out" == "toy began to answer"* && "$out" == *"a bug after the first output"* && "$out" != *"js cli"* ]] \
  && pass "a panic after commit() is reported and ends the command (exit 101); the JavaScript is not started" \
  || die "toy panic-late exited $code and printed: $out"
out="$(RUSTIFY_HANDBACK_TRACE=1 "$TOY" js trace 2>&1)"
[ "$out" = "$TRACE"$'\n'"js cli: js unset" ] \
  && pass "RUSTIFY_HANDBACK_TRACE=1: the hand-back says so on stderr, before the JavaScript starts, which does not get the variable" \
  || die "traced hand-back printed: $out"
out="$(RUSTIFY_HANDBACK_TRACE=1 "$TOY" check 2>&1)"
[[ "$out" == "toy version="* && "$out" != *"$TRACE"* ]] && pass "and a native answer stays as it is" || die "traced native answer printed: $out"
out="$(RUSTIFY_HANDBACK_TRACE=1 "$TOY" panic loudly 2>&1)"
[[ "$out" == *"a bug in a ported command"*"$TRACE"*"js cli: panic loudly" ]] \
  && pass "with the trace on, a swallowed panic is reported before the hand-back" || die "traced panic printed: $out"

echo "== hybrid under pnpm: a command named otherwise than its cargo bin"
# `toy-alias` is the cargo bin `toy` under another name, as `onenote` is
# `onenote-cli` and `dede` is `dotenvdotenc`. Launcher v4 could not make such a
# command native under pnpm: it stayed on pnpm's own script, which starts the
# launcher on every run and sets NODE_PATH before it does, and a binary that
# hands back whatever a runtime would read then answers nothing itself.
if command -v pnpm >/dev/null 2>&1; then
  "${PNPM_ENV[@]}" pnpm add -g "$HYBRID@2.0.0" "${PNPM_OPTS[@]}" >"$WORK/pnpm-hybrid.log" 2>&1 \
    || { cat "$WORK/pnpm-hybrid.log"; die "pnpm add -g $HYBRID failed"; }
  ALIAS="$PNPM_BIN/toy-alias"
  [ -f "$ALIAS" ] && is_script "$ALIAS" || die "pnpm: no script at $ALIAS"
  # The first run goes through pnpm's script as pnpm wrote it.
  if grep -q NODE_PATH "$ALIAS"; then
    out="$(RUSTIFY_HANDBACK_TRACE=1 "${PNPM_ENV[@]}" "$ALIAS" node-path 2>&1)"
    [ "$out" = "$TRACE"$'\n'"js cli: node-path" ] \
      && pass "pnpm: behind pnpm's own script, which sets NODE_PATH, the binary hands \`toy-alias node-path\` back (the first run; under v4, every run)" \
      || die "pnpm: the first run of toy-alias node-path printed: $out"
  else
    "${PNPM_ENV[@]}" "$ALIAS" check >/dev/null || die "pnpm: the first run of toy-alias failed"
    echo "  note  this pnpm's script sets no NODE_PATH"
  fi
  starts_command "$ALIAS" toy-alias 2.0.0 "" "$HYBRID" \
    && pass "pnpm: after the first run the script of a command named otherwise than its binary starts that command's own file" \
    || die "pnpm: toy-alias's script is: $(cat "$ALIAS")"
  CMDS="$(commands_dir "$ALIAS")"
  out="$(RUSTIFY_HANDBACK_TRACE=1 "${PNPM_ENV[@]}" "$ALIAS" node-path 2>&1)"
  [ "$out" = "toy answers without NODE_PATH" ] \
    && pass "pnpm: and the binary answers \`toy-alias node-path\` itself: it is started before pnpm's NODE_PATH is set" \
    || die "pnpm: toy-alias node-path printed: $out"
  out="$("${PNPM_ENV[@]}" "$ALIAS" check)"
  [[ "$out" == *"exe=$CMDS/toy-alias "* && "$out" == *"argv0=$CMDS/toy-alias "* ]] \
    && pass "pnpm: under its own name, with no launcher in between" || die "pnpm: toy-alias check printed: $out"
  # What is not ported still goes to the JavaScript, which does not see the
  # root variable the script set.
  out="$("${PNPM_ENV[@]}" "$ALIAS" js root 2>&1)"
  [ "$out" = "js cli: js unset" ] && pass "pnpm: from the commands directory the binary hands back to the package's JavaScript" \
    || die "pnpm: toy-alias js root printed: $out"
  # With nothing set, as bun's shim on Windows starts a command: the record
  # beside the command names the package (hand-back helper v7).
  out="$(env -u RUSTIFY_PACKAGE_ROOT "$CMDS/toy-alias" js by the record 2>&1)"
  [ "$out" = "js cli: js by the record" ] \
    && pass "the command's file, started with nothing set, finds its package by the record beside it" \
    || die "the command's file alone printed: $out"
  # A binary with the helper as ported projects carry it today (v6) is started
  # from the commands directory as well: pnpm's script sets the root variable,
  # by which that helper finds its package. With nothing set it finds none,
  # which is why bun's shim on Windows, which can set nothing, keeps such a
  # binary beside the launcher (see the tests in tests/unit and ci.yml).
  starts_command "$PNPM_BIN/toy-v6" toy-v6 2.0.0 "" "$HYBRID" || die "pnpm: toy-v6's script is: $(cat "$PNPM_BIN/toy-v6")"
  out="$(RUSTIFY_HANDBACK_TRACE=1 "${PNPM_ENV[@]}" "$PNPM_BIN/toy-v6" js from v6 2>&1)"
  [ "$out" = "$TRACE"$'\n'"js cli: js from v6" ] && [ "$("${PNPM_ENV[@]}" "$PNPM_BIN/toy-v6" answer)" = "toy answers natively" ] \
    && pass "pnpm: a binary with helper v6 answers and hands back from the commands directory, by the root variable the script sets" \
    || die "pnpm: toy-v6 js printed: $out"
  set +e; out="$(env -u RUSTIFY_PACKAGE_ROOT "$CMDS/toy-v6" js alone 2>&1)"; code=$?; set -e
  [[ "$code" = 1 && "$out" == *"not available in the standalone binary yet"* ]] \
    && pass "started with nothing set, a binary with helper v6 finds no package there (helper v7 reads the record)" \
    || die "toy-v6 alone exited $code and printed: $out"
  [ "$("${PNPM_ENV[@]}" "$PNPM_BIN/plain")" = "toy-helper" ] && [ "$("${PNPM_ENV[@]}" "$PNPM_BIN/legacy" still here)" = "js cli: still here" ] \
    && pass "pnpm: a command of another binary and a command that is still JavaScript work beside it" \
    || die "pnpm: plain or legacy broke"
  "${PNPM_ENV[@]}" pnpm remove -g "$HYBRID" --store-dir "$WORK/pnpm-store" --cache-dir "$WORK/pnpm-cache" >"$WORK/pnpm-hybrid-remove.log" 2>&1 \
    || { cat "$WORK/pnpm-hybrid-remove.log"; die "pnpm remove -g $HYBRID failed"; }
  # The check CI runs, with such a command as the one it starts first: every
  # command's script has to start the binary, and the marked line has to be
  # answered by it.
  node "$SMOKE" --dist "$WORK/npm-dist-hybrid" --installer pnpm --run "toy-alias check" --expect "version=1.2.4" \
    --also "[native] toy-alias node-path => toy answers without NODE_PATH" \
    --also "[native] toy node-path => toy answers without NODE_PATH" \
    --also "[handback] toy-alias js handed back => js cli: js handed back" \
    --also "[native] toy-v6 answer => toy answers natively" \
    --also "[handback] toy-v6 js handed back => js cli: js handed back" \
    --also "plain => toy-helper" \
    --also "legacy hello => js cli: hello" \
    | sed 's/^/  /' || die "smoke.mjs failed under pnpm for a command named otherwise than its binary"
else
  echo "  skip  pnpm is not installed on this machine"
fi

echo "== hybrid: where there is no native binary to start, the package's own JavaScript runs"
# The packer wrote down which file each command was before it got its
# launcher (rustify.js, from the project's \`bin\`): \`toy\` was dist/cli.js, and
# \`toy-alias\`, \`toy-v6\` and \`plain\` never were files. Where the platform
# package is not installed, launcher v5 starts that file instead of ending
# with an error; a command without one keeps the error.
[ "$(node -p 'JSON.stringify(require(process.argv[1]).rustify.js)' "$WORK/npm-dist-hybrid/main/package.json")" = '{"toy":"dist/cli.js"}' ] \
  && grep -q "JavaScript where no native binary is installed: toy → dist/cli.js" "$WORK/pack-hybrid.log" \
  && pass "the packer wrote down the file \`toy\` was before it got its launcher" \
  || die "the packed rustify block is $(node -p 'JSON.stringify(require(process.argv[1]).rustify)' "$WORK/npm-dist-hybrid/main/package.json")"
# $1 = label, $2 = the bin directory of an install without the platform
# package, $3 = the installed package, $4 = what the launcher says is missing.
check_no_binary() {
  local label="$1" bin="$2" root="$3" why="$4" out code
  is_script "$bin/toy" || die "$label: expected a launcher"
  out="$("$bin/toy" hello "two words" 2>&1)"
  [ "$out" = "js cli: hello two words" ] && pass "$label: \`toy\` is answered by the package's JavaScript, and nothing else is said" \
    || die "$label: toy printed: $out"
  [ "$("$bin/toy" which-runtime root 2>&1)" = "js cli: $RUNTIME unset" ] \
    && pass "$label: on the runtime its own first line names ($RUNTIME), without the root variable" \
    || die "$label: toy which-runtime root printed: $("$bin/toy" which-runtime root 2>&1)"
  set +e; "$bin/toy" exit-with 7 >/dev/null 2>&1; code=$?; set -e
  [ "$code" = 7 ] && pass "$label: the JavaScript's exit code comes back" || die "$label: exit code was $code"
  out="$(RUSTIFY_HANDBACK_TRACE=1 "$bin/toy" trace 2>&1)"
  [ "$out" = "rustify: $why; the launcher starts $root/dist/cli.js"$'\n'"$TRACE"$'\n'"js cli: unset" ] \
    && pass "$label: RUSTIFY_HANDBACK_TRACE=1: the launcher says why and writes the hand-back line, and the JavaScript starts without the variable" \
    || die "$label: traced, toy printed: $out"
  is_script "$bin/toy" && [ -z "$(find "$root/rustify" -type f ! -name toy ! -name toy-alias ! -name toy-v6 ! -name plain ! -name package.json ! -name postinstall.cjs)" ] \
    && pass "$label: the command is still the launcher, and nothing was written beside it" \
    || die "$label: the launcher's directory holds: $(ls -la "$root/rustify")"
  [ "$("$bin/legacy" still here)" = "js cli: still here" ] || die "$label: the JavaScript command broke"
  # One runtime, as before the native release: the launcher runs the
  # JavaScript in its own process, so a preload runs once.
  printf 'require("fs").appendFileSync(%s, "ran\\n");\n' "\"$WORK/once.log\"" > "$WORK/once.cjs"
  rm -f "$WORK/once.log"
  if [ "$RUNTIME" = bun ]; then
    BUN_OPTIONS="--preload $WORK/once.cjs" "$bin/toy" hello >/dev/null 2>&1 || die "$label: toy failed with a preload"
  else
    NODE_OPTIONS="--require $WORK/once.cjs" "$bin/toy" hello >/dev/null 2>&1 || die "$label: toy failed with a preload"
  fi
  [ "$(grep -c '^ran$' "$WORK/once.log" 2>/dev/null)" = 1 ] \
    && pass "$label: one $RUNTIME runs the launcher and the JavaScript: a preload ran once" \
    || die "$label: the preload ran $(grep -c '^ran$' "$WORK/once.log" 2>/dev/null || echo 0) times"
}
# bun, and the platform package taken away after the install, as when its
# download failed.
export BUN_INSTALL="$WORK/bun-nobinary"
bun i -g "$HYBRID" --registry "$REGISTRY" >/dev/null 2>&1 || die "bun i -g $HYBRID failed"
NOBIN_ROOT="$BUN_INSTALL/install/global/node_modules/$HYBRID"
rm -rf "$BUN_INSTALL/install/global/node_modules/$HYBRID-$KEY"
check_no_binary "bun, the platform package removed" "$BUN_INSTALL/bin" "$NOBIN_ROOT" "the binary package for $KEY is not installed"
set +e; out="$("$BUN_INSTALL/bin/toy-alias" check 2>&1)"; code=$?; set -e
[[ "$code" = 1 && "$out" == "$HYBRID: the binary package for $KEY is not installed."*"Reinstall $HYBRID with optional dependencies enabled." ]] \
  && pass "a command that never was a file of the project's keeps the error that says what is missing" \
  || die "toy-alias without a binary exited $code and printed: $out"
# The platform package is there and its binary is gone (a virus scanner took it).
export BUN_INSTALL="$WORK/bun-nobinary-file"
bun i -g "$HYBRID" --registry "$REGISTRY" >/dev/null 2>&1 || die "bun i -g $HYBRID failed"
rm "$BUN_INSTALL/install/global/node_modules/$HYBRID-$KEY/bin/toy$EXT"
check_no_binary "bun, the binary removed" "$BUN_INSTALL/bin" "$BUN_INSTALL/install/global/node_modules/$HYBRID" \
  "$BUN_INSTALL/install/global/node_modules/$HYBRID-$KEY/bin/toy$EXT is missing"
[ "$("$BUN_INSTALL/bin/plain")" = "toy-helper" ] && pass "and a command whose binary is there starts it" || die "plain broke beside a missing toy"
# The package managers told to leave optional dependencies out, which the
# platform package is one of: bun for a global install, npm in a project
# (npm 11 installs them for a global install whatever --omit=optional says).
export BUN_INSTALL="$WORK/bun-nooptional"
bun i -g "$HYBRID" --omit optional --registry "$REGISTRY" >"$WORK/bun-nooptional.log" 2>&1 \
  || { cat "$WORK/bun-nooptional.log"; die "bun i -g --omit optional failed"; }
if [ -e "$BUN_INSTALL/install/global/node_modules/$HYBRID-$KEY" ]; then
  echo "  note  this bun installs the platform package whatever --omit optional says"
else
  check_no_binary "bun i -g --omit optional" "$BUN_INSTALL/bin" "$BUN_INSTALL/install/global/node_modules/$HYBRID" "the binary package for $KEY is not installed"
fi
if command -v npm >/dev/null 2>&1; then
  mkdir -p "$WORK/npm-project"
  printf '{ "name": "npm-project", "version": "1.0.0", "private": true }\n' > "$WORK/npm-project/package.json"
  (cd "$WORK/npm-project" && npm i --omit=optional "$HYBRID" --registry "$REGISTRY" >"$WORK/npm-nooptional.log" 2>&1) \
    || { cat "$WORK/npm-nooptional.log"; die "npm i --omit=optional failed"; }
  if [ -n "$(find "$WORK/npm-project/node_modules" -maxdepth 4 -type d -name "$HYBRID-$KEY")" ]; then
    echo "  note  this npm installs the platform package in a project whatever --omit=optional says"
  else
    check_no_binary "npm i --omit=optional, in a project" "$WORK/npm-project/node_modules/.bin" "$WORK/npm-project/node_modules/$HYBRID" "the binary package for $KEY is not installed"
  fi
else
  echo "  skip  npm is not installed on this machine"
fi
# A package that has no build for this platform at all (rustify.platforms).
NOBUILD="rustify-e2e-nobuild"
mkdir -p "$WORK/nobuild/dist" "$WORK/nobuild-native" "$WORK/artifacts-foreign/$FOREIGN"
echo "not for this machine" > "$WORK/artifacts-foreign/$FOREIGN/toy$FEXT"
printf '%s\n' \
  '{' \
  "  \"name\": \"$NOBUILD\"," \
  '  "version": "4.0.0",' \
  '  "type": "module",' \
  '  "license": "MIT",' \
  '  "bin": { "toy": "dist/cli.js", "legacy": "dist/cli.js" },' \
  '  "files": ["dist"],' \
  "  \"rustify\": { \"mode\": \"hybrid\", \"bins\": { \"toy\": \"toy\", \"toy-alias\": \"toy\", \"toy-v6\": \"toy\", \"plain\": \"toy\" }, \"platforms\": [\"$FOREIGN\"], \"runtime\": \"$RUNTIME\" }" \
  '}' > "$WORK/nobuild/package.json"
cp "$WORK/hybrid/dist/cli.js" "$WORK/nobuild/dist/cli.js"
printf '{ "name": "%s-native", "version": "4.0.0", "license": "MIT", "rustify": { "bins": { "toy": "toy" }, "platforms": ["%s"], "runtime": "%s" } }\n' \
  "$NOBUILD" "$FOREIGN" "$RUNTIME" > "$WORK/nobuild-native/package.json"
for kind in nobuild nobuild-native; do
  node "$PACK" pack --package "$WORK/$kind/package.json" --artifacts "$WORK/artifacts-foreign" --out "$WORK/npm-dist-$kind" >/dev/null
  node "$PACK" publish --out "$WORK/npm-dist-$kind" --registry "$REGISTRY" >/dev/null
done
export BUN_INSTALL="$WORK/bun-nobuild-native"
bun i -g "$NOBUILD-native" --registry "$REGISTRY" >/dev/null 2>&1 || die "bun i -g $NOBUILD-native failed"
set +e; out="$("$BUN_INSTALL/bin/toy" hello 2>&1)"; code=$?; set -e
[[ "$code" = 1 && "$out" == "$NOBUILD-native: no prebuilt binary for $KEY. Available: $FOREIGN." ]] \
  && pass "a native package without a build for $KEY keeps the error: it has no JavaScript" \
  || die "the native package without a build exited $code and printed: $out"
export BUN_INSTALL="$WORK/bun-nobuild"
bun i -g "$NOBUILD" --registry "$REGISTRY" >/dev/null 2>&1 || die "bun i -g $NOBUILD failed"
[ ! -e "$BUN_INSTALL/install/global/node_modules/$NOBUILD-$FOREIGN" ] || die "bun installed the build for $FOREIGN"
check_no_binary "a hybrid package without a build for $KEY" "$BUN_INSTALL/bin" "$BUN_INSTALL/install/global/node_modules/$NOBUILD" "no build for $KEY"
set +e; out="$("$BUN_INSTALL/bin/toy-alias" check 2>&1)"; code=$?; set -e
[[ "$code" = 1 && "$out" == "$NOBUILD: no prebuilt binary for $KEY. Available: $FOREIGN." ]] \
  && pass "and its command that never was a file keeps the error" || die "toy-alias without a build exited $code and printed: $out"
# The check CI runs for this (smoke.mjs --no-binary), with bun, npm and pnpm:
# the lines say what the JavaScript answers, and what has none.
node "$SMOKE" --dist "$WORK/npm-dist-hybrid" --no-binary --run "toy hello" --expect "js cli: hello" \
  --also "[handback] toy js handed back => js cli: js handed back" \
  --also "toy trace root => js cli: unset unset" \
  --also "[7] toy exit-with 7 => js cli: exit-with 7" \
  --also "legacy hello => js cli: hello" \
  --also "[1] toy-alias check => is not installed" \
  --also "[1] plain => is not installed" \
  | sed 's/^/  /' || die "smoke.mjs --no-binary failed on the hybrid package"
# On a platform without a build smoke.mjs installs a hybrid package all the
# same, holds --run to what the JavaScript answers and runs no --also line;
# a native package it skips there.
out="$(node "$SMOKE" --dist "$WORK/npm-dist-nobuild" --run "toy hello" --expect "js cli: hello" \
  --also "[native] toy hello => not run" 2>&1)" || die "smoke.mjs failed on the platform without a build: $out"
echo "$out" | sed 's/^/  /'
[[ "$out" == *"bun: installed $NOBUILD@4.0.0, which has no build for $KEY"* && "$out" == *"the --also lines are not run on $KEY"* \
  && "$out" == *"bun: the package's own JavaScript answers \`toy\`"* && "$out" == *"a preload in "*" ran once"* ]] \
  && pass "smoke.mjs holds a hybrid package on a platform without a build to its JavaScript" \
  || die "smoke.mjs on the platform without a build printed: $out"
out="$(node "$SMOKE" --dist "$WORK/npm-dist-nobuild-native" --run "toy hello" 2>&1)" || die "smoke.mjs failed on the native package without a build: $out"
[[ "$out" == *"skip  the project does not ship a build for $KEY"* ]] \
  && pass "and skips a native package there" || die "smoke.mjs on the native package without a build printed: $out"
out="$(node "$SMOKE" --dist "$WORK/npm-dist-hybrid" --no-commands-dir --run "toy hello" --expect "js cli: hello" 2>&1)" \
  || die "smoke.mjs --no-commands-dir failed: $out"
[[ "$out" == *"skip  --no-commands-dir is a test for Windows"* ]] \
  && pass "smoke.mjs --no-commands-dir is skipped off Windows" || die "smoke.mjs --no-commands-dir printed: $out"
set +e
out="$(node "$SMOKE" --dist "$WORK/npm-dist-hybrid" --no-binary --installer bun --run "toy hello" --expect "js cli: hello" \
  --also "[native] toy hello => js cli: hello" 2>&1)"; code=$?
set -e
[[ "$code" = 1 && "$out" == *"is marked [native], but the release was installed without its binary"* && "$out" == *"1 check(s) failed"* ]] \
  && pass "smoke.mjs --no-binary refuses a line marked [native]" || die "smoke.mjs --no-binary exited $code and printed: $out"

echo "== panic = \"abort\": nothing can be handed back"
cargo build --release --quiet --manifest-path "$HERE/toy/Cargo.toml" --target-dir "$WORK/target-abort" \
  --config 'profile.release.panic="abort"'
ABORT="$WORK/target-abort/release/toy$EXT"
out="$(RUSTIFY_PACKAGE_ROOT="$WORK/hybrid" "$ABORT" decline politely 2>&1)"
[ "$out" = "js cli: decline politely" ] && pass "declining still hands back" || die "abort build, decline: $out"
# No core file, please.
set +e; out="$( (ulimit -c 0; RUSTIFY_PACKAGE_ROOT="$WORK/hybrid" "$ABORT" panic quietly) 2>&1 )"; code=$?; set -e
[[ "$code" != 0 && "$out" == *"a bug in a ported command"* && "$out" != *"js cli"* ]] \
  && pass "a panic ends the process with its message (exit $code); the JavaScript is not started" \
  || die "abort build, panic: exit $code, printed: $out"

echo "== a package without a files list: the crate stays out of it"
NOFILES="rustify-e2e-nofiles"
mkdir -p "$WORK/nofiles/dist" "$WORK/nofiles/rs/src"
printf '%s\n' \
  '{' \
  "  \"name\": \"$NOFILES\"," \
  '  "version": "3.0.0",' \
  '  "type": "module",' \
  '  "license": "MIT",' \
  '  "bin": { "legacy": "dist/cli.js" },' \
  "  \"rustify\": { \"mode\": \"hybrid\", \"bins\": { \"toy\": \"toy\" }, \"runtime\": \"$RUNTIME\" }" \
  '}' > "$WORK/nofiles/package.json"
cp "$WORK/hybrid/dist/cli.js" "$WORK/nofiles/dist/cli.js"
# Stands for the crate a real project keeps beside its package.json.
printf '[package]\nname = "toy"\nversion = "3.0.0"\n' > "$WORK/nofiles/rs/Cargo.toml"
echo 'fn main() {}' > "$WORK/nofiles/rs/src/main.rs"
echo '{ "cases": [] }' > "$WORK/nofiles/rs/parity.json"
node "$PACK" pack --package "$WORK/nofiles/package.json" --artifacts "$WORK/artifacts-1.2.4" \
  --out "$WORK/npm-dist-nofiles-before" --allow-missing >/dev/null
[ -f "$WORK/npm-dist-nofiles-before/main/rs/Cargo.toml" ] && pass "without --manifest the crate is shipped, as before" \
  || die "pack without --manifest left the crate out"
# The paths are relative, as the workflow passes them.
(cd "$WORK/nofiles" && node "$PACK" pack --manifest rs/Cargo.toml --artifacts "$WORK/artifacts-1.2.4" \
  --out "$WORK/npm-dist-nofiles" --allow-missing) | grep -q "left out: rs/ (the crate, 3 files)" \
  || die "pack --manifest did not report the crate"
[ ! -e "$WORK/npm-dist-nofiles/main/rs" ] && [ -f "$WORK/npm-dist-nofiles/main/dist/cli.js" ] \
  && pass "with --manifest the crate's directory is left out and the JavaScript is kept" \
  || die "pack --manifest: $(cd "$WORK/npm-dist-nofiles/main" && find . -type f | tr '\n' ' ')"
node "$PACK" publish --out "$WORK/npm-dist-nofiles" --registry "$REGISTRY" >/dev/null
export BUN_INSTALL="$WORK/bun-nofiles"
bun i -g "$NOFILES" --registry "$REGISTRY" >/dev/null 2>&1 || die "bun i -g $NOFILES failed"
[ ! -e "$BUN_INSTALL/install/global/node_modules/$NOFILES/rs" ] \
  && [ "$("$BUN_INSTALL/bin/legacy" still here)" = "js cli: still here" ] \
  && [ "$("$BUN_INSTALL/bin/toy" js handed back)" = "js cli: js handed back" ] \
  && pass "installed, the package has no crate, and its JavaScript and its hand-back work" \
  || die "the package without a files list is broken after installing"

echo "== smoke.mjs (the check that CI runs on every OS)"
# The commands under test get a home directory of their own. XDG_CONFIG_HOME
# stands for a variable that points into the real one.
WHERE="toy where rustify-smoke- HOME USERPROFILE XDG_CONFIG_HOME XDG_DATA_HOME XDG_STATE_HOME XDG_CACHE_HOME"
XDG_CONFIG_HOME="$WORK/real-config" node "$SMOKE" --dist "$WORK/npm-dist-1.2.4" --run "toy check" --expect "version=1.2.4" \
  --also "$WHERE => HOME:inside USERPROFILE:inside XDG_CONFIG_HOME:unset XDG_DATA_HOME:unset XDG_STATE_HOME:unset XDG_CACHE_HOME:unset" \
  --also "[real-home] toy where rustify-smoke- HOME XDG_CONFIG_HOME => HOME:outside XDG_CONFIG_HOME:outside" \
  | sed 's/^/  /' || die "smoke.mjs failed"

echo "== smoke.mjs: a first command that is meant to fail"
# A program that never exits 0 on its own (a server that runs until stopped)
# can still be the command the launcher starts first: [N] says which exit code.
node "$SMOKE" --dist "$WORK/npm-dist-1.2.4" --run "[3] toy exit 3" --expect "version=1.2.4" --installer bun \
  | sed 's/^/  /' || die "smoke.mjs failed for --run with an exit code"
set +e
out="$(node "$SMOKE" --dist "$WORK/npm-dist-1.2.4" --run "[3] toy exit 4" --expect "version=1.2.4" --installer bun 2>&1)"
code=$?
set -e
[ "$code" = 1 ] && [[ "$out" == *"exited 4"* ]] && pass "--run [3] fails when the command exits 4" \
  || die "smoke.mjs should have failed for exit code 4 against [3]. It exited $code and printed: $out"

echo "== smoke.mjs: who answered, in a package that still ships JavaScript"
# --env wins over the home directory the test hands out. The trace is on where
# the test is started: only the marked lines may see it.
RUSTIFY_HANDBACK_TRACE=1 node "$SMOKE" --dist "$WORK/npm-dist-hybrid" --run "toy check" --expect "version=1.2.4" \
  --env "XDG_CONFIG_HOME=$WORK/chosen-config" \
  --also "toy where chosen-config XDG_CONFIG_HOME HOME => XDG_CONFIG_HOME:inside HOME:outside" \
  --also "[native] toy check => version=1.2.4" \
  --also "[native] toy answer => toy answers natively" \
  --also "[native] toy-alias node-path => toy answers without NODE_PATH" \
  --also "[native] toy-v6 answer => toy answers natively" \
  --also "[handback] toy-v6 js handed back => js cli: js handed back" \
  --also "[handback] toy js handed back => js cli: js handed back" \
  --also "[handback] toy decline politely => js cli: decline politely" \
  --also "toy where 1 RUSTIFY_HANDBACK_TRACE => RUSTIFY_HANDBACK_TRACE:unset" \
  --also "[handback] toy js trace => js cli: js unset" \
  --also "toy panic quietly => js cli: panic quietly !> panicked" \
  --also "toy panic-thread => js cli: panic-thread !> panicked" \
  --also "[handback] toy panic loudly => a bug in a ported command" \
  --also "[101] toy panic-late => a bug after the first output !> js cli" \
  --also "[native:$KEY] [handback:$FOREIGN] toy check => version=1.2.4" \
  --also "[handback:${KEY%%-*}] [native:$FOREIGN] toy js here => js cli: js here" \
  --also "toy js homedir => rustify-smoke-" \
  --also "legacy homedir => rustify-smoke-" \
  | sed 's/^/  /' || die "smoke.mjs failed on the hybrid package"

echo "== smoke.mjs: a runtime behind a version manager's shim"
# The shim stands for asdf's or mise's: it finds the runtime under the real
# home directory only, so it fails with the one the commands under test get.
REAL_RUNTIME="$(command -v "$RUNTIME")"
mkdir -p "$WORK/shim"
printf '#!/bin/sh\n[ "$HOME" = "%s" ] || { echo "shim: no %s version is set for this home" >&2; exit 126; }\nexec "%s" "$@"\n' \
  "$HOME" "$RUNTIME" "$REAL_RUNTIME" > "$WORK/shim/$RUNTIME"
chmod +x "$WORK/shim/$RUNTIME"
[ "$(HOME="$WORK" PATH="$WORK/shim:$PATH" "$RUNTIME" --version 2>&1)" = "shim: no $RUNTIME version is set for this home" ] \
  || die "the stand-in shim does not fail without the real home directory"
out="$(PATH="$WORK/shim:$PATH" node "$SMOKE" --dist "$WORK/npm-dist-hybrid" --run "toy check" --expect "version=1.2.4" --installer bun \
  --also "[handback] toy js shimmed => js cli: js shimmed" --also "legacy shimmed => js cli: shimmed" 2>&1)" \
  || die "smoke.mjs failed with a shim in PATH: $out"
[[ "$out" == *"note  $RUNTIME does not start with the home directory the commands under test get; they get $(dirname "$REAL_RUNTIME") first in PATH"* ]] \
  && pass "a $RUNTIME the shim cannot start there is found where it really is, and the launcher, the hand-back and the JavaScript command work" \
  || die "smoke.mjs did not say where it found $RUNTIME: $out"

echo "== smoke.mjs: what it must refuse"
set +e
out="$(node "$SMOKE" --dist "$WORK/npm-dist-hybrid" --run "toy check" --expect "version=1.2.4" --installer bun --real-home \
  --also "toy where rustify-smoke- HOME => HOME:outside" \
  --also "[native] toy js handed back => js cli: js handed back" \
  --also "[handback] toy check => version=1.2.4" \
  --also "[native] legacy hello => js cli: hello" \
  --also "[native] plain => toy-helper" \
  --also "[handback] plain => toy-helper" \
  --also "[natvie] toy check => version=1.2.4" \
  --also "[native:windows] toy check => version=1.2.4" 2>&1)"
code=$?
set -e
said() { [[ "$out" == *"$1"* ]] && pass "$2" || die "smoke.mjs did not say \"$1\". It exited $code and printed: $out"; }
[ "$code" = 1 ] || die "smoke.mjs should have failed. It exited $code and printed: $out"
said "ok    bun: \`toy where rustify-smoke- HOME\` works" "--real-home leaves the commands their real home directory"
said "\`toy js handed back\` is marked [native], but the binary handed it back" "[native] fails for a command that was handed back"
said "\`toy check\` is marked [handback], but the binary answered it itself" "[handback] fails for a command the binary answered"
said "\`legacy\` is a JavaScript command of this package" "[native] fails for a command that is JavaScript"
said "\`plain\` is marked [native], but who answered it cannot be seen: the binary behind \`plain\` never says when it hands back" \
  "[native] fails for a binary without the helper v5: its silence is not taken for a native answer"
said "\`plain\` is marked [handback], but who answered it cannot be seen" "and so does [handback]"
said "unknown marker [natvie]" "a misspelt marker is an error"
said "[native:windows] in" "so is a platform that does not exist"
said "7 check(s) failed" "seven lines failed, and nothing else"

echo "== startup time (ms per run, 30 runs)"
printf '  %-46s %s\n' "binary run directly" "$(bench "$WORK/target/release/toy$EXT")"
printf '  %-46s %s\n' "installed command after first run" "$(bench "$WORK/bun/bin/toy")"
printf '  %-46s %s\n' "installed command, $RUNTIME launcher every run" "$(RUSTIFY_NO_LINK=1 bench "$WORK/bun-nolink/bin/toy")"
echo "all checks passed"
