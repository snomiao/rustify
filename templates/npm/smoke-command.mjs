// What the install smoke test (smoke.mjs) does with one command under test:
// how it reads an `--also` line, and which home directory the command gets.
// A file of its own so that tests/unit can load it without starting a run.

import fs from "node:fs";
import path from "node:path";

// The hand-back helper (templates/rust/js_fallback.rs, v5 and later) writes
// TRACE_LINE to stderr when TRACE_ENV is set and it passes a command to the
// JavaScript. Both are the same in every project.
export const TRACE_ENV = "RUSTIFY_HANDBACK_TRACE";
export const TRACE_LINE = "rustify: handed back to the JavaScript";

// The postinstall the packer gives a package whose launchers name bun
// (templates/npm/postinstall.cjs): where no bun is found it gives them
// `#!/usr/bin/env node`. The install test knows it by these words, and holds
// it to that: no other install script of the package's own is allowed.
export const RUSTIFY_POSTINSTALL = "node rustify/postinstall.cjs || exit 0";

// Reads one `--also` line:
//
//   [marker]... <command> [args] => <text it must print> !> <text it must not print>
//
// Markers, in any order, each followed by a space:
//
//   [2]                    the command is meant to exit 2 instead of 0
//   [native]               the binary must answer this itself
//   [handback]             the binary must hand this to the JavaScript
//   [native:linux,darwin]  either of the two, demanded on some platforms only:
//                          linux, darwin, win32, or a whole key (linux-arm64);
//                          elsewhere the line runs without that demand
//   [real-home]            the command gets the caller's own home directory
//
// `hostKey` is this machine's platform key and `platformKeys` are all known
// ones. In the result, `who` is "native", "handback" or null: who has to
// answer on this machine. Throws on a marker it does not know.
export function parseLine(text, hostKey, platformKeys) {
  const [left, rest = ""] = text.split("=>").map((part) => part.trim());
  const [wanted, unwanted = ""] = rest.split("!>").map((part) => part.trim());
  const known = new Set([...platformKeys, ...platformKeys.map((key) => key.split("-")[0])]);
  const demands = new Set();
  let line = left;
  let code = 0;
  let realHome = false;
  for (let marker; (marker = line.match(/^\[([^\]\s]*)\](\s+|$)/)); line = line.slice(marker[0].length)) {
    const [word, list] = marker[1].split(/:(.*)/s);
    if (/^\d+$/.test(marker[1])) {
      code = Number(marker[1]);
    } else if (marker[1] === "real-home") {
      realHome = true;
    } else if (word === "native" || word === "handback") {
      const names = list === undefined ? null : list.split(",").filter(Boolean);
      const wrong = (names || []).filter((name) => !known.has(name));
      if (wrong.length || (names && !names.length)) {
        throw new Error(
          `[${marker[1]}] in "${text}" does not name a platform` +
            `${wrong.length ? ` ("${wrong.join('", "')}")` : ""}. Use ${[...known].sort().join(", ")}.`,
        );
      }
      if (!names || names.some((name) => hostKey === name || hostKey.startsWith(`${name}-`))) demands.add(word);
    } else {
      throw new Error(
        `unknown marker [${marker[1]}] in "${text}". The markers are [<exit code>], [native], [handback], ` +
          "[native:<platforms>], [handback:<platforms>] and [real-home].",
      );
    }
  }
  if (demands.size > 1) throw new Error(`"${text}" asks for a native answer and for a hand-back on ${hostKey}`);
  const [name, ...args] = line.split(/\s+/).filter(Boolean);
  if (!name) throw new Error(`"${text}" names no command`);
  return { line, name, args, code, wanted, unwanted, who: [...demands][0] || null, realHome };
}

// The variables that give a command a home directory of its own, `home`.
// `undefined` stands for a variable that has to be removed.
//
//   HOME, USERPROFILE   where node, bun and most programs look up the home
//                       directory; some Windows programs ask HOME first
//   XDG_*_HOME          removed, so that programs which follow that convention
//                       fall back to their places under HOME, as they do on a
//                       new account
//   on Windows also     HOMEDRIVE and HOMEPATH, the other spelling of the home
//                       directory, and APPDATA and LOCALAPPDATA, where
//                       programs keep their settings and data
//
// XDG_RUNTIME_DIR stays: it holds the session's sockets, not settings. What no
// variable can redirect stays the user's: the system keychain or credential
// store, agents the environment points at (SSH_AUTH_SOCK, the desktop's
// session bus), and on Windows the folders a program gets from the system
// (SHGetKnownFolderPath) instead of from the environment.
// Reads the `--run` command: `[marker]... <command> [args]`. The markers it
// takes are `[<exit code>]`, for a command that is meant to fail (a program
// that never exits 0 on its own), and `[real-home]`. Who answers belongs on
// an `--also` line: the first runs go through the launcher, which this test
// checks for itself.
export function parseRun(text, hostKey, platformKeys) {
  const parsed = parseLine(`${text} => `, hostKey, platformKeys);
  if (parsed.who || /\[(native|handback)(:[^\]]*)?\]/.test(text)) {
    throw new Error(`--run takes no [native] or [handback] marker; put it on an --also line: ${text}`);
  }
  return parsed;
}

// An npm install that failed inside a dependency's own install script, read
// from npm's output: which dependency of `packageName` (`dependency`, the one
// whose script failed, and `top`, the package's own dependency that brought it
// in), and npm's reason. null when the failure is anything else: the package
// itself, one of its platform packages, or not an install script at all.
export function dependencyScriptFailure(output, packageName) {
  const text = String(output);
  const line = (label) => (text.match(new RegExp(`^npm (?:error|ERR!) ${label} (.+)$`, "m")) || [])[1];
  const where = line("path");
  if (!where || !line("command")) return null;
  const parts = where.trim().split(/[\\/]/);
  const scoped = (i) => (parts[i] && parts[i].startsWith("@") ? `${parts[i]}/${parts[i + 1]}` : parts[i]);
  const width = (i) => (parts[i] && parts[i].startsWith("@") ? 2 : 1);
  // node_modules/<packageName>/node_modules/<top>[/node_modules/<more>...]
  let own = -1;
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === "node_modules" && scoped(i + 1) === packageName) own = i;
  }
  if (own < 0) return null;
  const after = own + 1 + width(own + 1);
  if (parts[after] !== "node_modules" || !parts[after + 1]) return null;
  const top = scoped(after + 1);
  let last = after;
  for (let i = after; i < parts.length - 1; i++) if (parts[i] === "node_modules") last = i;
  const dependency = scoped(last + 1);
  if (top.startsWith(`${packageName}-`) || dependency.startsWith(`${packageName}-`)) return null;
  const skip = /^npm (?:error|ERR!) (?:code|path|command|errno|syscall|signal|A complete log|$)/;
  const reason = text
    .split("\n")
    .map((l) => l.trimEnd())
    .find((l) => /^npm (?:error|ERR!) /.test(l) && !skip.test(l) && !/^npm (?:error|ERR!) \s*$/.test(l));
  return { dependency, top, reason: reason ? reason.replace(/^npm (?:error|ERR!) /, "") : "its install script failed" };
}

// A pnpm install that failed in an install script, read from pnpm's output:
// { dependency, reason }, `dependency` the package whose script failed
// ("name@version"; null where pnpm does not say, as pnpm 11 does not) and
// `reason` the last line that script wrote. null when the failure is not an
// install script's. pnpm 10 prefixes the script's lines with
// `.pnpm/<name>@<version>/node_modules/<name> postinstall:`, pnpm 11 with
// `.../node_modules/.pnpm-<hash> postinstall:`, and pnpm 12 ends with
// `╰─▶ <name>@<version> postinstall: \`…\` exited with …`.
export function pnpmScriptFailure(output) {
  const text = String(output);
  if (!/ELIFECYCLE|ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED|ERR_PNPM_LIFECYCLE/.test(text)) return null;
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd());
  const stage = "(?:preinstall|install|postinstall)";
  const failedLine = lines.find((l) => new RegExp(`\\s${stage}: Failed$`).test(l));
  if (!failedLine && !lines.some((l) => new RegExp(`╰─▶ \\S+@\\S+ ${stage}: `).test(l))) return null;
  // The failed script's own lines (other scripts run beside it), without
  // node's warnings about how the script was started.
  const own = failedLine ? failedLine.replace(/: Failed$/, ": ") : null;
  const wrote = lines
    .filter((l) => (own ? l.startsWith(own) : new RegExp(`\\s${stage}: `).test(l) && !/^\s*(?:╰─▶|\|)/.test(l)))
    .map((l) => l.replace(new RegExp(`^.*?\\s${stage}: `), ""))
    .filter((l) => l && l !== "Failed" && !/^\(node:\d+\)|--trace-deprecation|DeprecationWarning/.test(l));
  const v12 = text.match(new RegExp(`╰─▶ (\\S+@[^\\s@]+) ${stage}: `));
  const v10 = text.match(new RegExp(`\\.pnpm/(\\S+?)/node_modules/\\S+ ${stage}: Failed`));
  const dependency = v12 ? v12[1] : v10 ? v10[1].replace(/^(@[^+]+)\+/, "$1/").replace(/_.*$/, "") : null;
  return { dependency, reason: wrote.length ? wrote[wrote.length - 1] : "its install script failed" };
}

export function homeVariables(home, platform = process.platform) {
  const variables = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: undefined,
    XDG_DATA_HOME: undefined,
    XDG_STATE_HOME: undefined,
    XDG_CACHE_HOME: undefined,
  };
  if (platform === "win32") {
    const drive = path.win32.parse(home).root.replace(/[\\/]+$/, "");
    variables.HOMEDRIVE = drive;
    variables.HOMEPATH = home.slice(drive.length) || "\\";
    variables.APPDATA = path.win32.join(home, "AppData", "Roaming");
    variables.LOCALAPPDATA = path.win32.join(home, "AppData", "Local");
  }
  return variables;
}

// `env` with the directories `dirs` first in PATH, under whatever name `env`
// already gives it (Windows ignores case, and usually says `Path`).
export function withPath(env, dirs, platform = process.platform) {
  const isPath = (name) => (platform === "win32" ? name.toUpperCase() === "PATH" : name === "PATH");
  const name = Object.keys(env).find(isPath) || "PATH";
  const rest = env[name] ? [env[name]] : [];
  return { ...env, [name]: [...dirs, ...rest].join(platform === "win32" ? ";" : ":") };
}

// `base` with `changes` applied; a value of `undefined` removes the variable.
// Windows ignores case in the names of environment variables, so there a
// change replaces the variable however `base` spells it.
export function withEnv(base, changes, platform = process.platform) {
  const fold = (name) => (platform === "win32" ? name.toUpperCase() : name);
  const changed = new Set(Object.keys(changes).map(fold));
  const env = {};
  for (const [name, value] of Object.entries(base)) {
    if (!changed.has(fold(name))) env[name] = value;
  }
  for (const [name, value] of Object.entries(changes)) {
    if (value !== undefined) env[name] = value;
  }
  return env;
}

// Which run of the install test there is to be for the command `command` of
// the packed package whose package.json is `manifest`, on the platform
// `hostKey`, with the options `noBinary` (--no-binary) and `noCommandsDir`
// (--no-commands-dir) and `unsupported` (the platforms the package has no
// build for):
//
//   { kind: "native" }       the usual run: the binary answers
//   { kind: "no-binary" }    --no-binary: the platform package is taken away
//   { kind: "no-build" }     a platform without a build, where launcher v5
//                            starts the command's own JavaScript (a hybrid
//                            package that names a file for the command)
//   { kind: "no-commands-dir" }  --no-commands-dir on Windows, for a command
//                            whose binary may run from a commands directory
//                            only (rule 7 of the launcher)
//   { skip: why }            nothing to install here, or nothing this option
//                            can show for this package
//
// `readsRecord` is the launcher's own rule (launcher.cjs).
export function smokeKind({ manifest, command, hostKey, unsupported = [], noBinary = false, noCommandsDir = false, readsRecord }) {
  const cfg = (manifest && manifest.rustify) || {};
  const hasJs = cfg.mode === "hybrid" && Boolean(cfg.js) && Object.prototype.hasOwnProperty.call(cfg.js, command);
  if (unsupported.includes(hostKey)) {
    if (noBinary || noCommandsDir || !hasJs) return { skip: `the project does not ship a build for ${hostKey}` };
    return { kind: "no-build" };
  }
  if (noCommandsDir) {
    if (!hostKey.startsWith("win32-")) return { skip: "--no-commands-dir is a test for Windows, where a binary of a hybrid package may run from a commands directory only" };
    if (!hasJs) return { skip: `--no-commands-dir: \`${command}\` has no JavaScript of its own in this package, so the launcher keeps v4's copy for it where there is no commands directory` };
    if (!readsRecord(cfg, command)) return { skip: `--no-commands-dir: the binary behind \`${command}\` cannot find its package from a commands directory (it needs the hand-back helper v7), so the launcher keeps v4's copy for it where there is none` };
    return { kind: "no-commands-dir" };
  }
  return { kind: noBinary ? "no-binary" : "native" };
}

// The files named *.exe inside the directory `dir`, its own node_modules
// left out (another package's), as paths from `dir`.
export function exesInside(dir) {
  const found = [];
  const walk = (at, rel) => {
    let entries;
    try {
      entries = fs.readdirSync(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = rel ? path.join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(path.join(at, entry.name), relative);
      } else if (/\.exe$/i.test(entry.name)) {
        found.push(relative);
      }
    }
  };
  walk(dir, "");
  return found.sort();
}

// The variable that makes `runtime` ("bun" or "node") run the file `file`
// before anything else in every process of it: { name, value }; null where
// that cannot be said safely (a path with a blank, which the variable splits
// at, or another runtime).
export function preloadVariable(runtime, file) {
  const forward = String(file).split("\\").join("/");
  if (/\s/.test(forward)) return null;
  if (runtime === "bun") return { name: "BUN_OPTIONS", value: `--preload ${forward}` };
  if (runtime === "node") return { name: "NODE_OPTIONS", value: `--require ${forward}` };
  return null;
}
