#!/usr/bin/env node
// rustify install smoke test v4 — zero dependencies, runs on node or bun.
// (Later in v4: --runtime node|bun installs and runs on a machine that has
// that runtime and not the other, as far as the commands under test and the
// package managers can tell: the other is taken out of PATH.)
// (Later in v4: on a platform the project has no build for, a hybrid
// package's command is installed and held to what its own JavaScript
// answers, where it was skipped; --no-commands-dir holds a command on Windows
// to its JavaScript where no commands directory can be had; and wherever the
// JavaScript answers, a preload has to run once: the launcher runs it in its
// own process.)
// (v4: it knows the commands directory of launcher v5, and checks that a
// command turned native by its rules: under pnpm every command of the
// package, from a file of its own name there; on Windows that the native
// copy is there and the installed package holds none, or beside the launcher
// for a command whose binary could not find its package from there under
// bun; on Linux and macOS under bun and npm that none was made. It also
// knows that launcher v5 starts a hybrid package's JavaScript where no
// native binary is installed: an install without the platform package fails
// here before any command runs, the files the package names for that are
// looked for, and --no-binary tests that way on purpose.)
//
// Installs a packed release the way a user would (`bun i -g`, `npm i -g` or
// `pnpm add -g`), runs a command from it, and fails unless the native binary
// answered.
// Run it on every OS in CI: it is the proof that the release installs and
// starts there.
//
//   Before publishing — serves <dist> from a throwaway local registry:
//     smoke.mjs --dist npm-dist --run "<command> --version"
//   After publishing — installs from the real registry:
//     smoke.mjs --dist npm-dist --run "<command> --version" --registry https://registry.npmjs.org
//
// Options:
//   --installer bun|npm|pnpm
//                         default: each of them that is available
//   --run "[N] <command> [args]"
//                         the command run first, through the launcher; a
//                         leading [N] says it is meant to exit N (default 0),
//                         for a program that never exits 0 on its own
//   --expect <text>       text the output must contain (default: the version);
//                         write --expect=<text> if the text starts with --
//   --env NAME=value      set for the commands under test; repeatable
//   --also "<command> [args] => <text> !> <text it must not print>"
//                         one more command of the package that must exit 0
//                         and print <text>; repeatable. The part from `!>` on
//                         is optional. Markers may lead the line, in any order:
//                           [2]          expects exit code 2 instead of 0
//                           [native]     the binary must answer it itself
//                           [handback]   the binary must hand it to the JavaScript
//                           [native:linux,darwin]  demanded on these platforms
//                                        only (linux, darwin, win32, or a key
//                                        such as linux-arm64); same for handback
//                           [real-home]  this command gets your own home directory
//   --real-home           every command under test gets your own home directory
//   --no-binary           take the platform package away after the install, as
//                         when its download failed or optional dependencies
//                         were left out. For a "hybrid" package: --run and
//                         --also then say what the package's own JavaScript
//                         must answer, [handback] holds for a command the
//                         launcher handed to it, and
//                         `[1] <command> => is not installed` for one that has
//                         no JavaScript. Nothing may be rewired.
//   --runtime node|bun    a machine with this runtime and not the other: the
//                         directories of PATH that hold the other are left
//                         out (on Linux and macOS replaced by one that holds
//                         the rest of what they hold), for the installs and
//                         the commands under test; no stand-in for it is put
//                         anywhere. node: installs with npm and pnpm (pnpm 10
//                         and later told to run install scripts, as a user
//                         does with `pnpm approve-builds -g`: without bun,
//                         rustify's postinstall has to run); bun: with bun.
//                         Before the first run the installed launchers are
//                         checked: where bun is found, byte for byte as
//                         packed; where not, `#!/usr/bin/env node` and the
//                         rest as packed.
//   --no-commands-dir     Windows: install so that no commands directory can
//                         be had (the cache is a file, and under bun so is
//                         the place beside bun's shims). A hybrid package's
//                         command whose binary needs one (helper v7) then
//                         runs its own JavaScript: --run says what that must
//                         answer. Nothing may be rewired, and the installed
//                         package may hold no .exe. --also lines are not run.
//                         Elsewhere: skipped.
//
// On a platform the project has no build for (rustify.platforms), a hybrid
// package whose --run command has JavaScript of its own is installed all the
// same, and --run is held to what that JavaScript answers, twice; --also
// lines are not run there. Any other package is skipped there.
//
// Wherever the --run command's JavaScript answers (those two cases and
// --no-binary), and the launcher and that JavaScript name the same runtime,
// the test runs the command once more with a preload (BUN_OPTIONS or
// NODE_OPTIONS), which has to run once: the launcher runs the JavaScript in
// its own process, so one runtime starts, as before the native release.
//
// Installs go to a temp directory. Your real global installs are not touched.
// pnpm gets a PNPM_HOME, store and cache of its own there, and the commands
// under test see that PNPM_HOME and its command directory in PATH, as a pnpm
// user's commands do.
//
// A command under test that has not ended after 300 s (or
// RUSTIFY_SMOKE_COMMAND_TIMEOUT_MS) is stopped and fails its check; the
// probes of bun and node get 60 s.
//
// When npm cannot install the package because the install script of one of
// its dependencies fails on this platform, the test installs that dependency
// alone. If that fails too, the failure is not the release's doing: it is
// reported as a note (a warning on GitHub) and the npm checks are skipped.
// Otherwise it is a failure.
//
// The commands under test get a home directory of their own, empty at first,
// one per installer: HOME and USERPROFILE point at it, on Windows HOMEDRIVE,
// HOMEPATH, APPDATA and LOCALAPPDATA as well, and the XDG_*_HOME variables are
// removed so that they default to it. A command can then neither use the
// credentials nor change the files of whoever runs this test. What a command
// leaves there is seen by the lines after it. --env is applied afterwards, so
// a variable given there wins. A `bun` or `node` that does not start with that
// home directory (a version manager's shim) is asked, with the real one, where
// it is, and that directory goes first in the commands' PATH. The installs
// themselves run with the real environment. Not covered: variables that hold
// credentials, or name files and directories that hold them
// (GOOGLE_APPLICATION_CREDENTIALS, AWS_SHARED_CREDENTIALS_FILE, KUBECONFIG,
// GNUPGHOME, …), agents the environment points at (SSH_AUTH_SOCK), the
// directory the test is started in, which stays the commands' working
// directory (bun reads a `.env` there), the system keychain, and Windows
// programs that ask the system instead of the environment for their folders.
//
// Launcher v5 keeps commands in the user's cache where it has to (see "The
// commands directory" in launcher.cjs). With a home directory of their own,
// the commands under test have that cache there too, and it goes with the
// test. A command that gets your real home directory gets RUSTIFY_CACHE_DIR
// set to a directory of the test instead, unless you set that variable
// yourself, so that no binary of the release is left in your cache.
//
// Who answered: a command the binary hands back to the JavaScript passes its
// line just like one the binary answers itself. For a line marked [native] or
// [handback] the test sets RUSTIFY_HANDBACK_TRACE, which makes the hand-back
// helper (templates/rust/js_fallback.rs, v5 and later) write one fixed line to
// stderr before it starts the JavaScript; the other lines run without that
// variable, even when it is set where the test runs (--env can still set it).
// A binary with an older helper, or with none, never writes that line, and its
// silence must not be read as a native answer. So the test looks for the
// line's text in the installed binary, and fails a marked line when it is not
// there. A crate that no longer hands anything back may delete the helper;
// its smoke lines then go without the markers. The line is taken out of the
// output before the texts of the line are looked for.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { RUSTIFY_POSTINSTALL, TRACE_ENV, TRACE_LINE, dependencyScriptFailure, exesInside, homeVariables, parseLine, parseRun, pnpmScriptFailure, preloadVariable, smokeKind, withEnv, withPath } from "./smoke-command.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const isWindows = process.platform === "win32";
// The launcher's own rules for where a command is kept (loaded, not run).
const launcher = createRequire(import.meta.url)("./launcher.cjs");

function parseArgs(argv) {
  const out = { also: [], env: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    // `--key=value` is how to pass a value that itself starts with `--`.
    const eq = argv[i].indexOf("=");
    const key = eq > 0 ? argv[i].slice(2, eq) : argv[i].slice(2);
    const value = eq > 0 ? argv[i].slice(eq + 1) : argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    if (key === "also") out.also.push(String(value));
    else if (key === "env") out.env.push(String(value));
    else out[key] = value;
  }
  return out;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.run) {
  console.error(
    'usage: smoke.mjs --dist <dir> --run "<command> [args]" [--expect <text>] [--also "<command> [args] => <text>"]... ' +
      "[--registry <url>] [--installer bun|npm|pnpm] [--runtime node|bun] [--env NAME=value]... [--real-home] [--no-binary] [--no-commands-dir]",
  );
  process.exit(2);
}
// --no-binary: the release is installed without its platform package.
const noBinary = opts["no-binary"] !== undefined && opts["no-binary"] !== "false";
// --no-commands-dir: on Windows, no commands directory can be had.
const noCommandsDir = opts["no-commands-dir"] !== undefined && opts["no-commands-dir"] !== "false";
if (noBinary && noCommandsDir) {
  console.error("smoke.mjs: --no-binary and --no-commands-dir are two tests; run them one at a time");
  process.exit(2);
}
// --runtime: the only JavaScript runtime the installs and commands may find.
const onlyRuntime = typeof opts.runtime === "string" ? opts.runtime : null;
if (opts.runtime !== undefined && onlyRuntime !== "node" && onlyRuntime !== "bun") {
  console.error("smoke.mjs: --runtime takes node or bun");
  process.exit(2);
}
// --env NAME=value, for the commands under test only (not for the install).
const commandEnv = Object.fromEntries(
  opts.env.map((pair) => {
    const eq = pair.indexOf("=");
    return eq > 0 ? [pair.slice(0, eq), pair.slice(eq + 1)] : [pair, ""];
  }),
);
// --real-home: no command under test gets a home directory of its own.
const everyRealHome = opts["real-home"] !== undefined && opts["real-home"] !== "false";
const dist = path.resolve(opts.dist || "npm-dist");
const plan = JSON.parse(fs.readFileSync(path.join(dist, "publish.json"), "utf8"));
const hostKey = `${process.platform === "android" ? "linux" : process.platform}-${process.arch}`;
const platformKeys = Object.keys(JSON.parse(fs.readFileSync(path.join(HERE, "platforms.json"), "utf8")));
// --run: a leading [N] says the command is meant to exit N (default 0).
let runLine;
try {
  runLine = parseRun(String(opts.run), hostKey, platformKeys);
} catch (error) {
  console.error(`smoke.mjs: ${error.message}`);
  process.exit(2);
}
const { name: command, args, code: runCode } = runLine;
// What kind of run this is (see smokeKind): on a platform the project has no
// build for (rustify.platforms), only a hybrid package's own JavaScript can
// answer.
const packed = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dist, "main", "package.json"), "utf8"));
  } catch {
    return {};
  }
})();
const kind = smokeKind({
  manifest: packed,
  command,
  hostKey,
  unsupported: plan.unsupported || [],
  noBinary,
  noCommandsDir,
  readsRecord: launcher.readsRecord,
});
if (kind.skip) {
  console.log(`== ${plan.name}@${plan.version} on ${hostKey}\n  skip  ${kind.skip}`);
  process.exit(0);
}
const noBuild = kind.kind === "no-build";
// The JavaScript answers --run: no binary may, and none is to be rewired.
const jsOnly = noBinary || noBuild || noCommandsDir;
const runRealHome = runLine.realHome;
const expect = opts.expect || plan.version;
// Install scripts of the release itself, read from what was packed, but for
// rustify's own postinstall (RUSTIFY_POSTINSTALL), which only matters where
// no bun is found and which bun need not run.
const packedScripts = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dist, "main", "package.json"), "utf8")).scripts || {};
  } catch {
    return {};
  }
})();
const rustifyPostinstall = packedScripts.postinstall === RUSTIFY_POSTINSTALL;
const ownInstallScripts = ["preinstall", "install", "postinstall"].filter((name) => packedScripts[name] && !(name === "postinstall" && rustifyPostinstall));
// The launchers as they were packed, by command.
const packedLauncher = (name) => {
  try {
    return fs.readFileSync(path.join(dist, "main", plan.launcherDir || "rustify", name));
  } catch {
    return null;
  }
};
// Installs and the commands' home directories go here. rustify's own CI
// recognises a path of this test by the name `rustify-smoke-`.
const work = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-smoke-"));
// --no-commands-dir: the cache the commands get is a file, in which no
// directory can be made.
const blockedCache = path.join(work, "no-cache");
if (noCommandsDir) fs.writeFileSync(blockedCache, "not a directory: no commands directory can be made here\n");
let failures = 0;
const timings = [];

const ok = (message) => console.log(`  ok    ${message}`);
const bad = (message) => {
  failures++;
  console.log(`  FAIL  ${message}`);
};
// No probe or command under test may stall the run: a runtime that hangs
// (bun on Windows does with a TEMP it cannot use) is stopped and reported.
const PROBE_MS = 60_000;
const COMMAND_MS = Number(process.env.RUSTIFY_SMOKE_COMMAND_TIMEOUT_MS) || 300_000;
const has = (tool) => spawnSync(tool, ["--version"], { stdio: "ignore", shell: isWindows, timeout: PROBE_MS }).status === 0;
const sh = (tool, toolArgs, env) =>
  spawnSync(tool, toolArgs, { encoding: "utf8", env: { ...process.env, ...env }, shell: isWindows });

function isScript(file) {
  const fd = fs.openSync(fs.realpathSync(file), "r");
  const head = Buffer.alloc(2);
  fs.readSync(fd, head, 0, 2, 0);
  fs.closeSync(fd);
  return head.toString() === "#!";
}

// Where `installer` puts a command of the package.
function binFor(installer, home, name) {
  if (installer === "bun") return path.join(home, "bin", name + (isWindows ? ".exe" : ""));
  if (installer === "pnpm") return path.join(pnpmBinDir(home), name + (isWindows ? ".cmd" : ""));
  return isWindows ? path.join(home, `${name}.cmd`) : path.join(home, "bin", name);
}

// pnpm's command directory for the PNPM_HOME `home`: PNPM_HOME/bin from pnpm
// 11 on, PNPM_HOME itself before.
function pnpmBinDir(home) {
  const bin = path.join(home, "bin");
  return fs.existsSync(bin) ? bin : home;
}

// The environment pnpm runs with: its PNPM_HOME, with the command directory in
// PATH (pnpm refuses a global install otherwise), and a store and a cache
// of the test's own.
function pnpmEnv(home) {
  return withPath({ ...process.env, PNPM_HOME: home }, [path.join(home, "bin"), home]);
}
// pnpm's directories, below the test's own directory by its real path:
// macOS hands out temp directories behind a link (/var → /private/var), and
// pnpm 9 and 10 then refuse a reinstall or removal into the store they made
// (ERR_PNPM_UNEXPECTED_VIRTUAL_STORE).
const pnpmWork = () => fs.realpathSync.native(work);
const pnpmArgs = () => ["--store-dir", path.join(pnpmWork(), "pnpm-store"), "--cache-dir", path.join(pnpmWork(), "pnpm-cache")];

// Where pnpm installed the package globally: `pnpm root -g`/<name> up to
// pnpm 10; pnpm 11 gives every global install a directory of its own below
// it, <root>/<id>/node_modules/<name> (the newest one, after a reinstall).
function pnpmPackageDir(home) {
  // (pnpm 11 refuses --store-dir and --cache-dir here.)
  const root = String(sh("pnpm", ["root", "-g"], pnpmEnv(home)).stdout || "").trim();
  const flat = path.join(root, plan.name);
  if (fs.existsSync(path.join(flat, "package.json"))) return flat;
  let newest = flat;
  let newestTime = -1;
  for (const id of fs.existsSync(root) ? fs.readdirSync(root) : []) {
    const dir = path.join(root, id, "node_modules", plan.name);
    try {
      const time = fs.statSync(path.join(dir, "package.json")).mtimeMs;
      if (time > newestTime) [newest, newestTime] = [dir, time];
    } catch {}
  }
  return newest;
}
// The pnpm sh script beside the command a test runs (on Windows the .cmd).
const pnpmScriptOf = (bin) => (isWindows ? bin.replace(/\.cmd$/i, "") : bin);

// A new, empty home directory for the commands under test.
function makeHome(label) {
  const dir = path.join(work, `home-${label}`);
  const { APPDATA, LOCALAPPDATA } = homeVariables(dir);
  for (const made of [dir, APPDATA, LOCALAPPDATA]) {
    if (made) fs.mkdirSync(made, { recursive: true });
  }
  return dir;
}

// Directories put first in PATH for the commands under test, see findRuntimes.
const runtimeDirs = [];

// The environment of a command under test: this process's, with the home
// directory `userHome` in place of the real one (see the header), then --env,
// then the switch that makes a hand-back visible. That switch is on for the
// marked lines only: switched on where the test runs, it would also show the
// panics a binary hands back without a word.
function environment(userHome, { realHome = false, trace = false, pnpmHome = null } = {}) {
  let env = withEnv(process.env, { [TRACE_ENV]: undefined });
  if (!realHome && !everyRealHome) {
    env = withEnv(env, homeVariables(userHome));
    if (runtimeDirs.length) env = withPath(env, runtimeDirs);
  } else if (!Object.keys(env).some((name) => (isWindows ? name.toUpperCase() : name) === launcher.CACHE_ENV)) {
    // With the real home directory, the launcher's commands directory would
    // be in the real cache: the test's own instead.
    env = withEnv(env, { [launcher.CACHE_ENV]: path.join(work, "cache") });
  }
  // A pnpm user's commands run with PNPM_HOME set and its command directory
  // in PATH, the directory the launcher finds pnpm's scripts in.
  if (pnpmHome) env = withPath(withEnv(env, { PNPM_HOME: pnpmHome }), [pnpmBinDir(pnpmHome)]);
  env = withEnv(env, commandEnv);
  if (noCommandsDir) env = withEnv(env, { [launcher.CACHE_ENV]: blockedCache });
  if (trace) env = withEnv(env, { [TRACE_ENV]: "1" });
  return env;
}

// The launchers, the package managers' shims and the hand-back start `bun`
// and `node` by name. Where that name is a version manager's shim (asdf, mise,
// proto; Volta on Windows), the shim looks for its installs under the home
// directory and fails with the commands' own. Such a runtime is asked, with
// the real environment, where its executable is, and the commands under test
// get that directory first in PATH: the runtime the shim would have chosen.
function findRuntimes() {
  const probe = environment(makeHome("probe"));
  const starts = (tool, env) => {
    const probe = spawnSync(tool, ["--version"], { stdio: "ignore", shell: isWindows, env, timeout: PROBE_MS });
    if (probe.error && probe.error.code === "ETIMEDOUT") {
      console.log(`  note  \`${tool} --version\` did not end within ${PROBE_MS / 1000} s with the commands' environment; the commands under test are likely to hang the same way`);
    }
    return probe.status === 0;
  };
  for (const tool of ["bun", "node"]) {
    if (!starts(tool, process.env) || starts(tool, probe)) continue;
    const asked = spawnSync(tool, ["-p", "process.execPath"], { encoding: "utf8", shell: isWindows, timeout: PROBE_MS });
    const executable = asked.status === 0 ? String(asked.stdout).trim() : "";
    const dir = executable && path.isAbsolute(executable) ? path.dirname(executable) : "";
    if (dir && starts(tool, withPath(probe, [dir]))) {
      runtimeDirs.push(dir);
      console.log(`  note  ${tool} does not start with the home directory the commands under test get; they get ${dir} first in PATH`);
    } else {
      console.log(
        `  note  ${tool} does not start with the home directory the commands under test get. ` +
          "Give it what it needs with --env, or run with --real-home",
      );
    }
  }
}

function runOnce(bin, runArgs, env) {
  const started = process.hrtime.bigint();
  const result = spawnSync(isWindows ? `"${bin}"` : bin, runArgs, { encoding: "utf8", shell: isWindows, env, timeout: COMMAND_MS, killSignal: "SIGKILL" });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const [stdout, stderr] = [result.stdout || "", result.stderr || ""];
  const timedOut = Boolean(result.error && result.error.code === "ETIMEDOUT");
  const note = timedOut ? `\n(stopped: it did not end within ${COMMAND_MS / 1000} s)` : "";
  return { ms, code: timedOut ? "timeout" : result.status, stdout, stderr: stderr + note, text: `${stdout}${stderr}${note}`, error: result.error };
}

// The platform package installed beside the package in `packageDir`. From
// the package's real directory: pnpm keeps a package's dependencies beside
// it in its store, not under the path the package was installed by.
function platformPackageOf(packageDir) {
  // (.native: on Windows a TEMP in 8.3 short names comes back in full, as the
  // launcher names the binary.)
  const manifest = fs.realpathSync.native(path.join(packageDir, "package.json"));
  return path.dirname(createRequire(manifest).resolve(`${plan.name}-${hostKey}/package.json`));
}

// The binary the platform package holds for the command `name`, or null.
function binaryOf(packageDir, name) {
  try {
    const manifest = path.join(packageDir, "package.json");
    const cargoBin = JSON.parse(fs.readFileSync(manifest, "utf8")).rustify.bins[name];
    const dir = platformPackageOf(packageDir);
    const file = path.join(dir, "bin", cargoBin + (isWindows ? ".exe" : ""));
    // In full: through pnpm's links a Windows path can keep its 8.3 short names.
    return fs.existsSync(file) ? fs.realpathSync.native(file) : null;
  } catch {
    return null;
  }
}

// The installed package's own package.json, as the launcher reads it.
function manifestOf(packageDir) {
  return JSON.parse(fs.readFileSync(path.join(packageDir, "package.json"), "utf8"));
}

// The file launcher v5 keeps for the command `name` in the commands directory
// of the install in `packageDir`, when the command runs with the environment
// `env`; null where it keeps none. By the launcher's own rule (commandsDir).
function commandFile(packageDir, name, env) {
  try {
    const where = launcher.commandsDir(packageDir, manifestOf(packageDir), env, isWindows);
    return where ? path.join(where.dir, name + (isWindows ? ".exe" : "")) : null;
  } catch {
    return null;
  }
}

// Under bun on Windows: the file of the command `name` in the commands
// directory beside bun's shims in `<home>\bin`, or null.
function bunCommandFile(home, packageDir, name) {
  try {
    const where = launcher.commandsAt(path.join(home, "bin", launcher.BUN_COMMANDS), packageDir, manifestOf(packageDir), true);
    return where ? path.join(where.dir, `${name}.exe`) : null;
  } catch {
    return null;
  }
}

// Whether `a` and `b` are the same file, however each path spells it (on
// Windows: letters, and 8.3 short names).
function sameFile(a, b) {
  const real = (file) => {
    try {
      const full = fs.realpathSync.native(file);
      return isWindows ? full.toLowerCase() : full;
    } catch {
      return null;
    }
  };
  return Boolean(a && b && real(a) && real(a) === real(b));
}

// Why this test cannot see who answers the command `name`, or "" when it can.
// Only a binary whose hand-back helper is v5 or later writes TRACE_LINE, and
// such a binary has the text of the line in its file.
const cannotTellWhy = new Map();
function cannotTell(packageDir, name) {
  const key = `${packageDir}\n${name}`;
  if (!cannotTellWhy.has(key)) {
    let why = "";
    const file = binaryOf(packageDir, name);
    if (plan.commands && !plan.commands.includes(name)) {
      why = `\`${name}\` is a JavaScript command of this package, so no binary answers it`;
    } else if (!file) {
      why = `the binary behind \`${name}\` was not found in the installed package`;
    } else if (!fs.readFileSync(file).includes(TRACE_LINE)) {
      why =
        `the binary behind \`${name}\` never says when it hands back: its hand-back helper is older than v5, ` +
        "or it has none. Copy the current templates/rust/js_fallback.rs into the crate; or, if the crate " +
        "no longer hands anything back and has dropped the helper, take the marker off the line";
    }
    cannotTellWhy.set(key, why);
  }
  return cannotTellWhy.get(key);
}

// Whether bun can be found the way env finds it for the commands under test.
let bunHere = null;
function bunFound() {
  if (bunHere === null) bunHere = has("bun");
  return bunHere;
}

// The installed launchers, before anything ran: where bun is found, byte for
// byte as packed (rustify's postinstall changes nothing there); where it is
// not, a launcher that named bun names node, the rest as packed, wherever
// the package manager ran the postinstall (npm; pnpm up to 9, or told to),
// and on Windows npm's shim of the --run command names node too.
function launcherLines(installer, home, packageDir, bin) {
  const names = plan.commands || [];
  if (!names.length) return;
  const ranScripts = installer === "npm" || (installer === "pnpm" && (pnpmMajor() < 10 || allowPnpmBuilds()));
  const bunLine = Buffer.from("#!/usr/bin/env bun");
  const nodeLine = Buffer.from("#!/usr/bin/env node");
  const off = [];
  let changed = 0;
  for (const name of names) {
    const packed = packedLauncher(name);
    let installed;
    try {
      installed = fs.readFileSync(path.join(packageDir, plan.launcherDir || "rustify", name));
    } catch {
      continue;
    }
    if (!packed) continue;
    const switchable = rustifyPostinstall && packed.subarray(0, bunLine.length + 1).equals(Buffer.concat([bunLine, Buffer.from("\n")]));
    if (!switchable || bunFound() || !ranScripts) {
      if (!installed.equals(packed)) off.push(`${name}: not as packed (${installed.subarray(0, 40).toString().split("\n")[0]})`);
      continue;
    }
    const wanted = Buffer.concat([nodeLine, packed.subarray(bunLine.length)]);
    if (!installed.equals(wanted)) off.push(`${name}: ${installed.subarray(0, 40).toString().split("\n")[0]}, not #!/usr/bin/env node with the rest as packed`);
    else changed++;
  }
  if (off.length) return bad(`${installer}: the installed launchers are not what they should be ${bunFound() ? "where bun is found" : "where no bun is found"}: ${off.join("; ")}`);
  if (changed) ok(`${installer}: no bun here, so rustify's postinstall gave the launchers #!/usr/bin/env node, the rest as packed`);
  else if (rustifyPostinstall && bunFound()) ok(`${installer}: bun is here, so the launchers are byte for byte as packed (#!/usr/bin/env bun)`);
  else if (rustifyPostinstall && !ranScripts) console.log(`  note  ${installer}: ran no install script, so the launchers keep #!/usr/bin/env bun`);
  if (changed && isWindows && installer === "npm") {
    let text = "";
    try {
      text = fs.readFileSync(bin, "utf8");
    } catch {}
    if (/"_prog=node"/.test(text) && !/"_prog=bun"/.test(text)) ok(`${installer}: npm's shim of \`${command}\` starts node`);
    else bad(`${installer}: npm's shim of \`${command}\` does not start node:\n${text}`);
  }
}

// The major version of the pnpm in PATH, or 0.
let pnpmVersion = null;
function pnpmMajor() {
  if (pnpmVersion === null) {
    const out = spawnSync("pnpm", ["--version"], { encoding: "utf8", shell: isWindows, timeout: PROBE_MS });
    pnpmVersion = Number(String(out.stdout || "").trim().split(".")[0]) || 0;
  }
  return pnpmVersion;
}
// pnpm 10 and later run no install script of a package unless told to.
// Without bun, rustify's postinstall has to run for the commands to start:
// the node-only run approves the builds, as a user does with `pnpm
// approve-builds -g`, and says so. Every build, as npm runs every install
// script: a dependency's build can be what the binary needs to answer
// natively (codehost's binary hands back where node-datachannel's addon was
// not built). Where a dependency's script fails on this platform (codehost's
// oxmgr on win32-arm64), the install is made again with the package's own
// script approved alone (--allow-build=<name>, pnpm 10, 11 and 12), as a user
// would, and that is noted.
function allowPnpmBuilds() {
  return onlyRuntime === "node" && rustifyPostinstall && pnpmMajor() >= 10;
}

function check(installer, registry) {
  const spec = `${plan.name}@${plan.version}`;
  const home = path.join(installer === "pnpm" ? pnpmWork() : work, installer);
  const userHome = makeHome(installer);
  const pnpmHome = installer === "pnpm" ? home : null;
  const env = environment(userHome, { realHome: runRealHome, pnpmHome });
  const run = (file) => runOnce(file, args, env);
  let pnpmApproval = allowPnpmBuilds() ? ["--config.dangerously-allow-all-builds=true"] : [];
  const installAgain = () =>
    installer === "bun"
      ? sh("bun", ["i", "-g", spec, "--registry", registry], { BUN_INSTALL: home, BUN_INSTALL_CACHE_DIR: path.join(work, "bun-cache") })
      : installer === "pnpm"
        ? sh("pnpm", ["add", "-g", spec, "--registry", registry, ...pnpmArgs(), ...pnpmApproval], pnpmEnv(home))
        : sh("npm", ["i", "-g", "--prefix", home, spec, "--registry", registry]);
  let install;
  let bin;
  let packageDir;
  if (installer === "bun") {
    install = installAgain();
    bin = binFor(installer, home, command);
    packageDir = path.join(home, "install", "global", "node_modules", plan.name);
  } else if (installer === "pnpm") {
    fs.mkdirSync(home, { recursive: true });
    install = installAgain();
    const failure = install.status !== 0 && pnpmApproval.length ? pnpmScriptFailure(`${install.stdout || ""}${install.stderr || ""}`) : null;
    if (failure && !(failure.dependency || "").startsWith(`${plan.name}@`)) {
      // rustify's postinstall cannot fail (`|| exit 0`), and a package with
      // a script of its own is not packed: a dependency's failed.
      pnpmApproval = [`--allow-build=${plan.name}`];
      const alone = installAgain();
      if (alone.status === 0) {
        const message =
          `pnpm cannot install ${spec} on ${hostKey} with every build approved: the install script of ` +
          `${failure.dependency ? `its dependency ${failure.dependency}` : "one of its dependencies"} fails (${failure.reason}); ` +
          `with the package's own script approved alone (--allow-build=${plan.name}) it installs, and that install is checked`;
        console.log(`  note  ${message}`);
        if (process.env.GITHUB_ACTIONS) console.log(`::warning::${message}`);
        install = alone;
      }
    }
    bin = binFor(installer, home, command);
    packageDir = pnpmPackageDir(home);
  } else {
    install = installAgain();
    bin = binFor(installer, home, command);
    packageDir = path.join(home, isWindows ? "" : "lib", "node_modules", plan.name);
  }
  if (install.status !== 0) {
    const output = `${install.stdout || ""}${install.stderr || ""}`;
    const failure = installer === "npm" ? dependencyScriptFailure(output, plan.name) : null;
    if (failure && failsAlone(failure.top, registry)) {
      // Not the release's doing: the dependency cannot be installed here at
      // all. Users of npm on this platform get the same error today.
      const message =
        `npm cannot install ${spec} on ${hostKey}: the install script of its dependency ${failure.dependency} fails ` +
        `(${failure.reason}), and installing ${failure.top} alone fails the same way, so the native package is not the cause`;
      console.log(`  note  ${message}`);
      if (process.env.GITHUB_ACTIONS) console.log(`::warning::${message}`);
      return;
    }
    return bad(`${installer}: install of ${spec} failed\n${output}`);
  }
  // bun does not run install scripts on a global install, and pnpm (10 on)
  // runs none it was not told to trust. The release must not need one of its
  // own; a dependency's is not the release's business.
  if (ownInstallScripts.length && installer !== "npm") {
    bad(`${installer}: the package has its own ${ownInstallScripts.join(", ")} script, which ${installer} does not run for a global install`);
  } else if (/blocked \d+ postinstall/i.test(`${install.stdout}${install.stderr}`)) {
    const why = rustifyPostinstall ? "rustify's postinstall among them, which bun needs not: the launchers keep their line" : "of a dependency";
    console.log(`  note  ${installer}: bun ran no untrusted install script (${why}; \`bun pm -g untrusted\` names them), as for every bun user`);
  }
  if (!fs.existsSync(bin)) return bad(`${installer}: ${bin} was not created`);
  if (noBinary) {
    // The platform package is taken away after the install, as when its
    // download failed. (Telling the package manager to leave optional
    // dependencies out does not do it everywhere: for a global install npm
    // 11.19 installs them whatever --omit=optional says, and pnpm 11.7
    // whatever --config.optional=false says; bun 1.4 leaves them out.)
    try {
      fs.rmSync(platformPackageOf(packageDir), { recursive: true, force: true, maxRetries: 3 });
    } catch {}
  }
  if (noCommandsDir && installer === "bun") {
    // bun's commands directory is beside its shims: a file in its place.
    try {
      fs.writeFileSync(path.join(home, "bin", launcher.BUN_COMMANDS), "not a directory: no commands directory can be made here\n");
    } catch {}
  }
  const how = noBinary ? ", and its platform package taken away" : noBuild ? `, which has no build for ${hostKey}` : noCommandsDir ? ", with no place for a commands directory" : "";
  ok(`${installer}: installed ${spec}${how}`);
  launcherLines(installer, home, packageDir, bin);

  // Launcher v5 starts a hybrid package's own JavaScript where the platform
  // package is missing. Without this check such an install would pass its
  // first runs here, answered by the JavaScript.
  const isNative = !plan.commands || plan.commands.includes(command);
  const installedBinary = isNative ? binaryOf(packageDir, command) : null;
  if (noBinary && installedBinary) {
    return bad(`${installer}: the platform package ${plan.name}-${hostKey} is installed (${installedBinary}), though it was to be left out`);
  }
  if (!noBinary && !noBuild && isNative && !installedBinary) {
    return bad(
      `${installer}: the platform package ${plan.name}-${hostKey} was not installed with ${spec}, or lacks the binary of \`${command}\`: ` +
        "no native binary can answer the command",
    );
  }
  // The files the package names as the commands' own JavaScript are what the
  // launcher starts on a platform without a build: they have to be there.
  const jsNamed = Object.entries(manifestOf(packageDir).rustify?.js || {});
  const jsLost = jsNamed.filter(([, entry]) => !fs.existsSync(path.join(packageDir, entry)));
  if (jsLost.length) {
    bad(`${installer}: the package names ${jsLost.map(([name, entry]) => `${entry} as the JavaScript of \`${name}\``).join(", ")}, and did not ship it`);
  } else if (jsNamed.length) {
    ok(`${installer}: the JavaScript of ${jsNamed.map(([name]) => `\`${name}\``).join(", ")} is installed, for where there is no native binary`);
  }

  const first = run(bin);
  if (first.code !== runCode || !first.text.includes(expect)) {
    return bad(
      `${installer}: "${opts.run}" exited ${first.code}${first.error ? ` (${first.error.message})` : ""} ` +
        `and should print "${expect}". Output:\n${first.text}`,
    );
  }
  ok(`${installer}: first run works — ${first.text.trim().split("\n")[0].slice(0, 160)}`);

  const second = run(bin);
  if (second.code !== runCode || !second.text.includes(expect)) {
    return bad(`${installer}: second run exited ${second.code}. Output:\n${second.text}`);
  }
  // The first run rewrites the script that started it. cmd.exe, which reads a
  // batch file one command at a time, goes on in the new file where it had
  // got to in the old one: the command must not be started a second time
  // there, and cmd.exe must find nothing it cannot read.
  if (second.stdout && first.stdout === second.stdout + second.stdout) {
    bad(`${installer}: the first run printed everything twice: the command was started again after the launcher had rewired it. Output:\n${first.text}`);
  } else if (isWindows && /is not recognized as an internal or external command|was unexpected at this time/.test(first.stderr) && !/is not recognized as an internal or external command|was unexpected at this time/.test(second.stderr)) {
    bad(`${installer}: after the first run cmd.exe went on in the script the launcher had rewritten, and could not read it:\n${first.stderr}`);
  }
  const launcherFile = path.join(packageDir, plan.launcherDir || "bin", command);
  if (jsOnly) {
    // The launcher found no binary it may start and started the package's
    // JavaScript, or said what is missing: either way it has to leave every
    // file as it was.
    const without = noCommandsDir ? "with no commands directory to be had" : "with no binary to start";
    const rewired = [];
    const kept = commandFile(packageDir, command, env);
    if (isNative && !isScript(launcherFile)) rewired.push("the launcher in the package is no longer the script");
    if (kept && fs.existsSync(path.dirname(kept))) rewired.push(`a commands directory was made (${path.dirname(kept)})`);
    if (installer === "bun" && isWindows) {
      const bunx = fs.readFileSync(path.join(home, "bin", `${command}.bunx`));
      if (!(bunx.readUInt16LE(bunx.length - 2) & 0b100)) rewired.push("bun's shim no longer starts a script");
    } else if (installer === "pnpm" || isWindows) {
      if (fs.readFileSync(bin, "utf8").includes(launcher.PNPM_MARK)) rewired.push(`${installer}'s command script was rewritten`);
    } else if (!isScript(bin)) {
      rewired.push("the command is no longer a script");
    }
    if (rewired.length) bad(`${installer}: ${without}, ${rewired.join("; ")}`);
    else ok(`${installer}: ${without}, the command stays as ${installer} installed it, and no file was rewired`);
    if (isWindows) {
      // Nothing that runs may lie inside the package (rule 7 of the launcher).
      const exes = exesInside(packageDir);
      if (exes.length) bad(`${installer}: the installed package holds ${exes.join(", ")}, where a running one is in the way of an upgrade`);
      else ok(`${installer}: the installed package holds no .exe`);
    }
    if (isNative && jsNamed.some(([name]) => name === command)) answeredByJs(installer, home, packageDir, userHome, launcherFile);
    if (noBuild || noCommandsDir) {
      if (opts.also.length) console.log(`  note  ${installer}: the --also lines are not run ${noBuild ? `on ${hostKey}, which has no build` : "with --no-commands-dir"}`);
    } else {
      extras(installer, home, packageDir, userHome);
    }
    return removal(installer, home, bin);
  }
  // Binaries the package ships without a command must have arrived as well.
  for (const extra of (plan.extra || {})[hostKey] || []) {
    try {
      const dir = platformPackageOf(packageDir);
      const file = path.join(dir, "bin", extra + (isWindows ? ".exe" : ""));
      if (fs.existsSync(file)) ok(`${installer}: the \`${extra}\` binary for ${hostKey} is installed beside the package`);
      else bad(`${installer}: ${file} is missing`);
    } catch {
      bad(`${installer}: the platform package ${plan.name}-${hostKey} is not installed`);
    }
  }

  // A command that stays JavaScript has nothing to turn native.
  if (plan.commands && !plan.commands.includes(command)) {
    ok(`${installer}: \`${command}\` is a JavaScript command of this package (second run: ${second.ms.toFixed(0)} ms)`);
    extras(installer, home, packageDir, userHome);
    return removal(installer, home, bin);
  }

  // Where the launcher put the native binary, by its rules (the top of
  // launcher.cjs): on Linux and macOS under bun and npm over the launcher
  // itself; under pnpm, and on Windows, in the commands directory, outside
  // the package manager's tree; on Windows beside the launcher for a command
  // whose binary could not find its package from there under bun.
  const fold = (s) => (isWindows ? s.toLowerCase() : s);
  let native;
  if (installer === "pnpm") {
    native = binaryOf(packageDir, command);
    if (!native) return bad(`${installer}: the binary behind \`${command}\` was not found in the platform package`);
    // The first run of one command rewires every command of the package: a
    // command named otherwise than its binary has to start it directly too.
    const commands = plan.commands && plan.commands.length ? plan.commands : [command];
    const stale = [];
    const lost = [];
    for (const name of commands) {
      const script = binFor(installer, home, name);
      const file = commandFile(packageDir, name, env);
      const scripts = isWindows ? [script, pnpmScriptOf(script), `${pnpmScriptOf(script)}.ps1`] : [script];
      for (const one of scripts) {
        const text = fs.existsSync(one) ? fs.readFileSync(one, "utf8") : "";
        // The file its short cut starts first, as the script's own line names it.
        const format = one.endsWith(".cmd") ? "cmd" : one.endsWith(".ps1") ? "ps1" : "sh";
        const first = launcher.scriptFile(text, format);
        const named = Boolean(file && first) && fold(first.split("\\").join("/")) === fold(file.split("\\").join("/"));
        if (!named || text.includes("cmd-shim-target=")) stale.push(one);
      }
      // The file there is the platform package's binary, under the command's name.
      const packaged = binaryOf(packageDir, name);
      if (!file || !packaged || !fs.existsSync(file) || fs.statSync(file).size !== fs.statSync(packaged).size) {
        lost.push(`\`${name}\` (${file || "no commands directory to be had"})`);
      }
    }
    if (stale.length) {
      const names = stale.map((f) => path.basename(f)).join(", ");
      // What pnpm wrote, to see what the launcher did not recognise.
      const shown = stale
        .map((f) => `--- ${f}${fs.existsSync(f) ? `\n${fs.readFileSync(f, "utf8").slice(0, 4000)}` : " (missing)"}`)
        .join("\n");
      bad(`${installer}: pnpm's ${names} still ${stale.length === 1 ? "starts" : "start"} the launcher, so every start pays for a JS runtime\n${shown}\n--- in ${path.dirname(bin)}: ${fs.readdirSync(path.dirname(bin)).join(", ")}`);
    } else if (commands.length > 1) {
      ok(`${installer}: pnpm's commands (${commands.join(", ")}) start the binary directly, each from a file of its own name in the commands directory`);
    } else {
      ok(`${installer}: pnpm's command starts the binary directly, from the commands directory`);
    }
    if (lost.length) bad(`${installer}: the commands directory lacks the binary for ${lost.join(", ")}`);
    if (!isScript(launcherFile) || fs.existsSync(`${launcherFile}.exe`)) {
      bad(`${installer}: the launcher in pnpm's store was changed or got a copy beside it; other installs share those files`);
    } else {
      ok(`${installer}: pnpm's store is as pnpm left it`);
    }
  } else if (isWindows) {
    // Under bun the commands directory is beside bun's shims, which its .bunx
    // names by a path down from bun's directory; behind npm's scripts it is
    // in the user's cache.
    const kept = installer === "bun" ? bunCommandFile(home, packageDir, command) : commandFile(packageDir, command, env);
    // bun's shim sets no variable: only a binary that reads the record of
    // the commands directory, or has no package to look for, is started
    // from there. Any other keeps its copy beside the launcher, as in v4.
    const moved = Boolean(kept) && (installer !== "bun" || launcher.readsRecord(manifestOf(packageDir).rustify, command));
    native = moved ? kept : `${launcherFile}.exe`;
    if (!fs.existsSync(native)) {
      return bad(`${installer}: ${native} is missing, so the binary runs from the platform package`);
    }
    if (!moved) {
      ok(`${installer}: native copy is in place beside the launcher (under bun, the binary could not find its package from the commands directory: it needs the hand-back helper v7)`);
    } else if (fs.existsSync(`${launcherFile}.exe`)) {
      bad(`${installer}: a native copy is beside the launcher as well, inside the package, where a running one is in the way of an upgrade`);
    } else {
      ok(`${installer}: native copy is in the commands directory, and the installed package holds none`);
    }
    // The package manager's shim must now start that copy, not the launcher.
    if (installer === "bun") {
      const bunx = fs.readFileSync(path.join(home, "bin", `${command}.bunx`));
      const flags = bunx.readUInt16LE(bunx.length - 2);
      const target = bunx.subarray(0, bunx.length - 6).toString("utf16le");
      // A relative target starts at the parent of the shim's directory.
      const started = flags & 0b1000 ? target : path.resolve(home, target);
      if (flags & 0b100) bad(`${installer}: bun's shim still starts the launcher, so every start pays for a JS runtime`);
      else if (!sameFile(started, native)) bad(`${installer}: bun's shim starts ${started}, not ${native}`);
      else ok(`${installer}: bun's shim starts the binary directly`);
    } else {
      const raw = fs.readFileSync(bin, "utf8");
      const cmd = fold(raw);
      // The short cut names the copy as its own line says, and starts it on
      // its last line, after which npm's own script goes on.
      const first = moved ? launcher.scriptFile(raw, "cmd") : null;
      const starts = moved ? Boolean(first) && sameFile(first, native) && /" %\*\r?\n:own_rustify\r?\n/.test(raw) : cmd.includes(fold(`${command}.exe"`));
      if (starts) ok(`${installer}: npm's shim starts the binary directly`);
      else bad(`${installer}: npm's shim still starts the launcher, so every start pays for a JS runtime`);
    }
  } else {
    native = launcherFile;
    if (isScript(bin)) bad(`${installer}: the command is still a script after the first run, so every start pays for a JS runtime`);
    else ok(`${installer}: the command is now the native binary itself`);
    // bun and npm need no commands directory on Linux and macOS: none is made.
    const kept = commandFile(packageDir, command, env);
    if (kept && fs.existsSync(path.dirname(kept))) {
      bad(`${installer}: a commands directory was made (${path.dirname(kept)}), which ${installer} has no use for on this system`);
    }
  }

  // Installing the same version again must leave a working command.
  const again = installAgain();
  // pnpm 11 puts a global install in a new directory each time.
  if (installer === "pnpm") packageDir = pnpmPackageDir(home);
  const afterReinstall = [run(bin), run(bin)];
  if (again.status !== 0 || afterReinstall.some((r) => r.code !== runCode || !r.text.includes(expect))) {
    bad(`${installer}: the command broke after installing the same version again\n${afterReinstall.map((r) => r.text).join("\n")}`);
  } else {
    ok(`${installer}: still works after installing the same version again`);
  }

  // Start time: the installed command against the binary run directly.
  const best = (file) => Math.min(...Array.from({ length: 7 }, () => run(file).ms));
  const installed = best(bin);
  const direct = best(native);
  ok(
    `${installer}: start time ${installed.toFixed(1)} ms installed, ${direct.toFixed(1)} ms for the binary run directly ` +
      `(first run through the launcher: ${first.ms.toFixed(0)} ms)`,
  );
  timings.push({ installer, first: first.ms, installed, direct });
  extras(installer, home, packageDir, userHome);
  removal(installer, home, bin);
}

// The --run command once more, where its own JavaScript answers: the
// launcher has to say that it started the JavaScript (RUSTIFY_HANDBACK_TRACE),
// and where the launcher and the JavaScript name the same runtime it runs the
// JavaScript in its own process, so a preload runs once.
function answeredByJs(installer, home, packageDir, userHome, launcherFile) {
  const firstWords = (file) => {
    try {
      return launcher.interpreter(launcher.firstLine(launcher.readHead(file)));
    } catch {
      return null;
    }
  };
  const entry = path.join(packageDir, manifestOf(packageDir).rustify.js[command]);
  const own = firstWords(launcherFile);
  // A file without a #! line goes to bun first.
  const its = firstWords(entry) || launcher.fallbacks(entry).slice(0, 1);
  const runtime = own && own.length === 1 ? own[0] : null;
  const log = path.join(work, `preload-${installer}.log`);
  const preloadFile = path.join(work, "preload.cjs");
  fs.writeFileSync(preloadFile, `require("fs").appendFileSync(${JSON.stringify(log)}, "ran\\n");\n`);
  const variable = runtime && its.length === 1 && its[0] === runtime ? preloadVariable(runtime, preloadFile) : null;
  let env = environment(userHome, { realHome: runRealHome, trace: true, pnpmHome: installer === "pnpm" ? home : null });
  const taken = variable && Object.keys(env).some((name) => (isWindows ? name.toUpperCase() : name) === variable.name);
  if (variable && !taken) env = withEnv(env, { [variable.name]: variable.value });
  const result = runOnce(binFor(installer, home, command), args, env);
  const text = result.stdout + result.stderr.split(`${TRACE_LINE}\n`).join("").split(TRACE_LINE).join("");
  if (result.code !== runCode || !text.includes(expect)) {
    return bad(`${installer}: with ${TRACE_ENV} set, "${opts.run}" exited ${result.code} and should print "${expect}". Output:\n${result.text}`);
  }
  if (!/^rustify: .*; the launcher starts .*$/m.test(result.stderr) || !result.stderr.includes(TRACE_LINE)) {
    return bad(`${installer}: "${opts.run}" was not answered by the package's own JavaScript through the launcher. Output:\n${result.text}`);
  }
  ok(`${installer}: the package's own JavaScript answers \`${command}\`, started by the launcher`);
  if (!variable || taken) {
    const why = !variable ? `the launcher runs on ${(own || ["?"]).join(" ")} and the JavaScript names ${its.join(" ")}` : `${variable.name} is set for the commands already`;
    return console.log(`  note  ${installer}: whether one runtime runs the JavaScript is not checked: ${why}`);
  }
  const ran = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;
  if (ran === 1) ok(`${installer}: one ${runtime} runs the launcher and the JavaScript: a preload in ${variable.name} ran once`);
  else if (ran === 0) console.log(`  note  ${installer}: ${runtime} ran no preload from ${variable.name}, so whether one runtime runs the JavaScript cannot be told`);
  else bad(`${installer}: a preload in ${variable.name} ran ${ran} times: the launcher started the JavaScript in a ${runtime} of its own`);
}

// pnpm removes a package's commands by their names, whatever the launcher
// made of its scripts: after `pnpm remove -g` none of them may be left.
function removal(installer, home, bin) {
  if (installer !== "pnpm") return;
  const removed = sh("pnpm", ["remove", "-g", plan.name, ...pnpmArgs()], pnpmEnv(home));
  const left = (isWindows ? [bin, pnpmScriptOf(bin), `${pnpmScriptOf(bin)}.ps1`] : [bin]).filter((file) => fs.existsSync(file));
  if (removed.status !== 0) bad(`${installer}: \`pnpm remove -g ${plan.name}\` failed\n${removed.stdout || ""}${removed.stderr || ""}`);
  else if (left.length) bad(`${installer}: \`pnpm remove -g\` left ${left.map((f) => path.basename(f)).join(", ")} behind`);
  else ok(`${installer}: \`pnpm remove -g\` takes the command away`);
}

// Whether the package's own dependency `top`, in the range the package asks
// for, also fails to install with npm when installed alone.
function failsAlone(top, registry) {
  let range = "";
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dist, "main", "package.json"), "utf8"));
    range = (manifest.dependencies || {})[top] || (manifest.optionalDependencies || {})[top] || "";
  } catch {}
  const spec = range ? `${top}@${range}` : top;
  const alone = sh("npm", ["i", "-g", "--prefix", path.join(work, "npm-alone"), spec, "--registry", registry]);
  return alone.status !== 0;
}

// The additional commands given with --also.
function extras(installer, home, packageDir, userHome) {
  for (const extra of opts.also) {
    let parsed;
    try {
      parsed = parseLine(extra, hostKey, platformKeys);
    } catch (error) {
      bad(`${installer}: ${error.message}`);
      continue;
    }
    const { line, name, code, wanted, unwanted, who } = parsed;
    const result = runOnce(
      binFor(installer, home, name),
      parsed.args,
      environment(userHome, { realHome: parsed.realHome, trace: Boolean(who), pnpmHome: installer === "pnpm" ? home : null }),
    );
    // The hand-back line answers this test's question. It is not part of
    // what the command prints for its users, so it is taken out again.
    const handedBack = result.stderr.includes(TRACE_LINE);
    const text = result.stdout + result.stderr.split(`${TRACE_LINE}\n`).join("").split(TRACE_LINE).join("");
    // --no-binary: the launcher writes the line itself when it hands a
    // command to the JavaScript, and no binary is there to answer one.
    const unseen = who && !noBinary ? cannotTell(packageDir, name) : "";
    if (result.code !== code || !text.includes(wanted)) {
      bad(`${installer}: \`${line}\` exited ${result.code} and should exit ${code} and print "${wanted}". Output:\n${text}`);
    } else if (unwanted && text.includes(unwanted)) {
      bad(`${installer}: \`${line}\` must not print "${unwanted}". Output:\n${text}`);
    } else if (who === "native" && noBinary) {
      bad(`${installer}: \`${line}\` is marked [native], but the release was installed without its binary (--no-binary): nothing native can answer.`);
    } else if (unseen) {
      bad(`${installer}: \`${line}\` is marked [${who}], but who answered it cannot be seen: ${unseen}.`);
    } else if (who === "native" && handedBack) {
      bad(`${installer}: \`${line}\` is marked [native], but the binary handed it back to the JavaScript. Output:\n${text}`);
    } else if (who === "handback" && !handedBack) {
      bad(`${installer}: \`${line}\` is marked [handback], but the binary answered it itself. Output:\n${text}`);
    } else {
      const by = who === "native" ? ", answered by the binary itself" : who === "handback" ? ", handed back to the JavaScript" : "";
      ok(`${installer}: \`${line}\` works${by} — ${text.trim().split("\n")[0].slice(0, 120)}`);
    }
  }
}

// The registry runs as its own process: the checks below block this one.
function startLocalRegistry() {
  const child = spawn(process.execPath, [path.join(HERE, "registry.mjs"), path.join(work, "registry")], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`local registry exited with ${code}`)));
    child.stdout.once("data", (line) => resolve({ url: String(line).trim(), close: () => child.kill() }));
  });
}

// --runtime: what is left of PATH (the variable as this system spells it) once
// the directories that hold `hidden` are taken out. On Linux and macOS each of
// them is replaced by a directory of links to the rest of what it holds, so
// that a system directory with a node in it (/usr/bin, /usr/local/bin) keeps
// its other programs. `notes` collects what was done.
function withoutRuntime(env, hidden, notes) {
  const name = Object.keys(env).find((key) => (isWindows ? key.toUpperCase() === "PATH" : key === "PATH")) || "PATH";
  const sep = isWindows ? ";" : ":";
  const names = isWindows ? [".exe", ".cmd", ".bat", ".ps1", ""].flatMap((ext) => hidden.map((h) => h + ext)) : hidden;
  const holds = (dir) => names.some((file) => {
    try {
      return fs.statSync(path.join(dir, file)).isFile();
    } catch {
      return false;
    }
  });
  const dirs = String(env[name] || "").split(sep);
  const kept = [];
  for (const [at, dir] of dirs.entries()) {
    if (!dir || !holds(dir)) {
      kept.push(dir);
      continue;
    }
    if (isWindows) {
      notes.push(`left out ${dir}`);
      continue;
    }
    const shadow = path.join(work, "path", String(at));
    fs.mkdirSync(shadow, { recursive: true });
    for (const entry of fs.readdirSync(dir)) {
      if (names.includes(entry)) continue;
      try {
        fs.symlinkSync(path.join(dir, entry), path.join(shadow, entry));
      } catch {}
    }
    kept.push(shadow);
    notes.push(`${dir} without ${hidden.join(", ")}`);
  }
  return withEnv(env, { [name]: kept.join(sep) });
}

// --runtime: makes this process's environment, which the installs and the
// commands under test start from, one of a machine with `onlyRuntime` alone.
function onlyThisRuntime() {
  const other = onlyRuntime === "node" ? ["bun", "bunx"] : ["node"];
  const notes = [];
  const env = withoutRuntime(process.env, other, notes);
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, env);
  for (const note of new Set(notes)) console.log(`  note  --runtime ${onlyRuntime}: PATH has ${note}`);
  const starts = (tool) => spawnSync(tool, ["--version"], { stdio: "ignore", shell: isWindows, timeout: PROBE_MS }).status === 0;
  for (const hidden of other.slice(0, 1)) if (starts(hidden)) bad(`--runtime ${onlyRuntime}: ${hidden} still starts with the PATH made for the test`);
  if (!starts(onlyRuntime)) bad(`--runtime ${onlyRuntime}: ${onlyRuntime} does not start`);
}

let registry = typeof opts.registry === "string" ? opts.registry : null;
let local = null;
try {
  console.log(`== ${plan.name}@${plan.version} on ${process.platform}-${process.arch}${onlyRuntime ? `, with ${onlyRuntime} and no ${onlyRuntime === "node" ? "bun" : "node"}` : ""}`);
  if (!registry) {
    local = await startLocalRegistry();
    registry = local.url;
    const npmrc = path.join(work, "npmrc");
    fs.writeFileSync(npmrc, `//${registry.replace(/^https?:\/\//, "")}/:_authToken=smoke\n`);
    process.env.NPM_CONFIG_USERCONFIG = npmrc; // npm
    process.env.NPM_CONFIG_TOKEN = "smoke"; // bun publish
    execFileSync(process.execPath, [path.join(HERE, "pack.mjs"), "publish", "--out", dist, "--registry", registry], {
      stdio: ["ignore", "ignore", "inherit"],
    });
    ok(`published to a local registry (${registry})`);
  }
  if (onlyRuntime) onlyThisRuntime();
  if (!everyRealHome) findRuntimes();
  const byRuntime = onlyRuntime === "node" ? ["npm", "pnpm"] : onlyRuntime === "bun" ? ["bun"] : ["bun", "npm", "pnpm"];
  const wanted = typeof opts.installer === "string" ? [opts.installer] : byRuntime;
  const usable = wanted.filter(has);
  if (!usable.length) bad(`none of ${wanted.join(", ")} is installed`);
  for (const installer of usable) check(installer, registry);
} finally {
  if (local) local.close();
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}
if (process.env.GITHUB_STEP_SUMMARY && timings.length) {
  const rows = timings.map(
    (t) =>
      `| ${process.platform}-${process.arch} | ${t.installer} | ${t.first.toFixed(0)} ms | ${t.installed.toFixed(1)} ms | ${t.direct.toFixed(1)} ms |`,
  );
  fs.appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `| Platform | Installed with | First run | Later runs | Binary run directly |\n|---|---|---|---|---|\n${rows.join("\n")}\n`,
  );
}
console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
