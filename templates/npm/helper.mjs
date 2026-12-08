// Which hand-back helper (templates/rust/js_fallback.rs) a built binary
// carries, read from the texts the helper leaves in the file. The packer
// (pack.mjs) asks this of every binary behind a command and writes the answer
// into the packed package.json, where the launcher reads it: bun's command
// shim on Windows cannot set the root variable, so the launcher starts a
// binary from the commands directory there only when the binary finds its
// package from that place by itself (helper v7 and later), or never looks for
// one. A file of its own so that tests/unit can load it.

import { TRACE_LINE } from "./smoke-command.mjs";

// Helper v7 and later keep this text in every binary that looks for its
// package (RECORD_MARK in js_fallback.rs): it reads the record of a commands
// directory.
export const RECORD_MARK = "rustify: reads the package-root record of a commands directory";

// Helper v8 and later keep this one as well (RUNTIME_MARK in js_fallback.rs):
// an entry whose `#!` line names node or bun is started with the other where
// that one is missing, and where neither is there the binary says which the
// command needs.
export const RUNTIME_MARK = "rustify: node and bun stand in for each other";

// What every helper says when it finds no package to hand back to, since v1.
export const STANDALONE_TEXT = "is not available in the standalone binary yet";

// The root variable's name where the project gave none (`rustify.rootEnv`).
export const DEFAULT_ROOT_ENV = "RUSTIFY_PACKAGE_ROOT";

// The helper in the binary `bytes` (a Buffer), as a number:
//
//   8  node and bun stand in for each other, and it reads the record: v8 or later
//   7  it reads the record of a commands directory: v7
//   5  it says when it hands back, and reads no record: v5 or v6
//   1  an older helper; or a binary that names the root variable, `rootEnv`
//      or the default one, and so looks for its package by means of its own
//   0  no trace of a helper: it never looks for its package
//
// A text that is not found proves little about a binary that was compressed
// after it was built, which is why 0 counts for less than 7 with the launcher
// (see `leastHelper`, and "the commands directory" in launcher.cjs).
export function helperIn(bytes, rootEnv = DEFAULT_ROOT_ENV) {
  if (bytes.includes(RECORD_MARK)) return bytes.includes(RUNTIME_MARK) ? 8 : 7;
  if (bytes.includes(TRACE_LINE)) return 5;
  const names = [...new Set([rootEnv || DEFAULT_ROOT_ENV, DEFAULT_ROOT_ENV])];
  if (bytes.includes(STANDALONE_TEXT) || names.some((name) => bytes.includes(name))) return 1;
  return 0;
}

// One answer for a binary's builds on several platforms, `levels`: what the
// launcher may rely on wherever the package is installed. A build with an
// older helper decides (the oldest of them); else one without a helper; and
// only when every build reads the record is the answer 7 or more, the least
// of them. No build at all is 0.
export function leastHelper(levels) {
  const older = levels.filter((level) => level > 0 && level < 7);
  if (older.length) return Math.min(...older);
  return levels.length && levels.every((level) => level >= 7) ? Math.min(...levels) : 0;
}

// What the packer prints for a level.
export function helperName(level) {
  if (level >= 8) return "v8 or later";
  if (level >= 7) return "v7";
  if (level >= 5) return "v5 or v6";
  return level ? "older than v5, or the binary reads the root variable itself" : "none";
}
