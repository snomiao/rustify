#!/usr/bin/env node
// Upgrade rehearsal: what happens when a package is upgraded while one of its
// commands is still running?
//
// Builds the toy binary twice (two versions) for this machine and publishes
// both to a throwaway local registry. Then, with bun, with bun after its
// cache was cleared, with npm, with pnpm, and with pnpm where the user's
// cache was cleared before the long command (those that are installed): it
// installs the first version, starts a long-running command, upgrades to the
// second while that command runs, and reports
//
//   - whether the package manager's upgrade ended while the command was still
//     running, and how long it took;
//   - what of the first version is left in the package manager's own
//     directories afterwards: its package.json, and the files that are its
//     binaries;
//   - that the running command kept running the old version, and which
//     version the command starts afterwards;
//   - that the old command, once it has ended, ended once and with nothing
//     said: on Windows the cmd.exe that started it must not read on in a
//     script that the upgrade and the new version's first run rewrote (the
//     two versions differ in length for that reason);
//   - where the command runs from outside the package manager's tree:
//     whether it still works once the user's cache was cleared. Behind the
//     scripts of npm and pnpm it has to (they start the launcher again,
//     which puts the file back); under bun on Windows the command is not in
//     the cache at all.
//
// Every upgrade is made a second time with no command running. What the
// package manager leaves behind there is its own way (pnpm keeps an old
// version in its store until the store is pruned), and how long it takes
// there is the time an upgrade takes on this machine.
//
// Why. Windows cannot delete a file that is running. Launcher v4 kept the
// native copy of a command inside the installed package there
// (<package>\rustify\<command>.exe). The agent-yes project recorded two
// faults from that (comments in its ts/rustBinary.ts): npm leaves the old
// package directory behind (EPERM when it cleans up), and bun, when the
// running file has no other name (its cache cleared, or on another drive),
// swaps the files and then spins a CPU core until every old process has
// ended. Launcher v5 keeps the copy in a commands directory outside every
// package manager's tree (see templates/npm/launcher.cjs), so that the
// installed package holds no running file.
//
// What it showed on GitHub's runners (this repository's CI, run 47532664372
// of 2026-12-05: Windows Server 2025 x64 and Windows 11 arm64, with bun
// 1.4.5, npm 11.19.1 and pnpm 12.26.0; the same on both):
//
//   - In v4's layout npm leaves the old binary behind, in the directory it
//     moved the old package to before installing the new one
//     (node_modules\.<name>-<random>\node_modules\<name>-<platform>\bin\),
//     and it is still there after the old command has ended.
//   - In v4's layout bun, with its cache cleared, leaves the old platform
//     package behind as node_modules\.old-<hex> (its package.json and the
//     binary), also after the old command has ended. The upgrade itself
//     ended as fast as with no command running (60 and 43 ms, against 70
//     and 42 ms): bun 1.4.5 did not wait for the old process. With its cache
//     in place bun leaves nothing: the running file has another name there.
//   - pnpm 12 keeps the old version in its store whether a command runs or
//     not, so a running one changes nothing.
//   - In v5's layout bun, bun with its cache cleared, and npm leave nothing
//     behind, and every upgrade took as long as with no command running
//     (bun 55 to 76 ms, npm 0.6 to 0.9 s, pnpm 0.13 to 0.19 s). The old
//     version's commands directory stays in the cache after the old command
//     has ended, until the next one is made.
//   - The package whose JavaScript starts the binary in the platform package
//     shows v4's faults under npm and under bun with its cache cleared: no
//     launcher is involved there.
//
// On Linux x64 and macOS arm64 (the same run) no upgrade left more behind
// with a command running than without one, and none took longer.
//
// And with the cache cleared afterwards (run 47534117961, the same
// machines): behind npm's and pnpm's scripts the command worked at once and
// its file was back, on Windows and, for pnpm, on Linux and macOS. Under bun
// on Windows it failed with `error: bin executable does not exist on disk`,
// exit code 255, and worked again once the same version was installed again:
// so the launcher now keeps the commands bun starts beside bun's shims
// (<BUN_INSTALL>\bin\.rustify), and the rehearsal counts that directory as
// the launcher's, not bun's.
//
// Two packages, for the two places a running binary can sit:
//   command        the command is the native binary: on Linux and macOS
//                  hard-linked into the main package, on Windows and under
//                  pnpm a file in the commands directory
//   binaries-only  the command is JavaScript and starts the binary that
//                  lives in the platform package. No launcher is involved,
//                  so no launcher can move it: this one is reported only.
//
// The test fails (exit code 1) when an outcome would leave a user with a
// broken command, as it always did. For the `command` package it also fails
// when
//   - the upgrade did not end within the bound while the command ran, or
//     failed where the same upgrade without a running command went through;
//   - more of the first version is left behind than without a running
//     command;
//   - on Windows, the running file was inside the package manager's
//     directories in the first place;
//   - the running command stopped during the upgrade, or did not end once
//     and cleanly afterwards;
//   - with the cache cleared the command does not work.
//
//   node tests/e2e/upgrade.mjs               needs cargo, and bun, npm or pnpm
//   node tests/e2e/upgrade.mjs --layout v4   the same with the commands laid
//                         out as launcher v4 laid them out (the launcher
//                         does that where it has no place for a commands
//                         directory): to see whether the faults above show
//                         on this machine, and that this test fails for them
//   --only bun,npm        only these of bun, bun-cleared, npm, pnpm,
//                         pnpm-cleared
//   --bound <seconds>     how long an upgrade may take while a command runs
//                         (default 60; five times what it took with no
//                         command running, where that is more)
//
// Nothing touches the real registry or your real global installs.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const NPM = path.join(REPO, "templates", "npm");
const isWindows = process.platform === "win32";
const exe = isWindows ? ".exe" : "";
const key = `${process.platform === "android" ? "linux" : process.platform}-${process.arch}`;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
  }
  return out;
}
const opts = parseArgs(process.argv.slice(2));
const layout = opts.layout === undefined ? "v5" : String(opts.layout);
if (!["v4", "v5"].includes(layout)) {
  console.error("upgrade.mjs: --layout takes v4 or v5");
  process.exit(2);
}
const BOUND_MS = (Number(opts.bound) > 0 ? Number(opts.bound) : 60) * 1000;

const KINDS = [
  { kind: "command", name: "rustify-e2e-toy", command: "toy", checked: true },
  { kind: "binaries-only", name: "rustify-e2e-toy-extras", command: "toyjs", checked: false },
];
// What each run installs with. `bun-cleared`: bun, and its cache removed
// before the upgrade, so that no file of the package has a second name there.
// `pnpm-cleared`: pnpm, and the user's cache (the commands directory) removed
// after the first runs, so that the long command starts the way a cleared
// cache takes: past the short cut of the rewritten script, through pnpm's own
// lines and the launcher. On Windows the cmd.exe that started it must not
// come back to the script either, which the upgrade and the next version's
// first run rewrite meanwhile.
const INSTALLERS = { bun: "bun", "bun-cleared": "bun", npm: "npm", pnpm: "pnpm", "pnpm-cleared": "pnpm" };
// Of different lengths: on Windows the scripts that name a command hold its
// version, and cmd.exe goes on in a batch file at the byte it had reached
// when a command it started has ended, in whatever the file holds by then.
// With versions of one length an old place in a rewritten script still lands
// on the line it was on, and nothing would show.
const [V1, V2] = ["1.9.9", "1.10.10"];
// By its real path: macOS hands out temp directories behind a link, and pnpm
// 9 and 10 then refuse to work in a store they made themselves.
// A short name: pnpm 11's store paths are long, and on Windows a program
// whose path is longer than 259 characters cannot be started (the platform
// binary of the binaries-only package under pnpm on win32-arm64 at 1.10.10
// came to 260 below "rustify-upgrade-XXXXXX").
const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rsu-")));
// Launcher v5 keeps the native copy of a command in the user's cache where
// it has to: for everything started here, a cache of this test's own. For
// --layout v4 the cache is a place no directory can be made in (a file), and
// the launcher then lays the command out as v4 did.
const cache = path.join(work, layout === "v4" ? "no-cache" : "cache");
if (layout === "v4") fs.writeFileSync(cache, "not a directory: the launcher has no place for a commands directory\n");
process.env.RUSTIFY_CACHE_DIR = cache;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const has = (tool) => spawnSync(tool, ["--version"], { stdio: "ignore", shell: isWindows }).status === 0;
const seconds = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
// What was found, for the end: [scenario, what].
const broken = [];
const faults = [];
const summary = [];

function line(label, value) {
  console.log(`  ${label.padEnd(46)} ${value}`);
}

function build(version) {
  execFileSync(
    "cargo",
    ["build", "--release", "--quiet", "--manifest-path", path.join(HERE, "toy", "Cargo.toml"), "--target-dir", path.join(work, "target"), "--bin", "toy", "--bin", "toy-helper"],
    { env: { ...process.env, TOY_VERSION: version }, stdio: "inherit" },
  );
  const dir = path.join(work, `native-${version}`, key);
  fs.mkdirSync(dir, { recursive: true });
  for (const bin of ["toy", "toy-helper"]) {
    fs.copyFileSync(path.join(work, "target", "release", `${bin}${exe}`), path.join(dir, `${bin}${exe}`));
  }
  return KINDS.map(({ kind }) => {
    const out = path.join(work, `dist-${kind}-${version}`);
    execFileSync(
      process.execPath,
      [path.join(NPM, "pack.mjs"), "pack", "--package", path.join(work, `project-${kind}`, "package.json"),
        "--artifacts", path.join(work, `native-${version}`), "--version", version, "--out", out, "--allow-missing"],
      { stdio: ["ignore", "ignore", "inherit"] },
    );
    return out;
  });
}

function run(bin, args, env) {
  const r = spawnSync(isWindows ? `"${bin}"` : bin, args, { encoding: "utf8", shell: isWindows, env, timeout: 120_000 });
  return { code: r.status, text: `${r.stdout || ""}${r.stderr || ""}`.trim() };
}
const versionOf = (text) => (text.match(/version=(\S+)/) || [])[1] || `? (${text.slice(0, 80)})`;
const exeOf = (text) => (text.match(/ exe=(.*?) argv0=/) || [])[1] || "";

// Whether `file` lies in one of the directories `dirs`, however each path is
// spelt (on Windows: letters, and 8.3 short names).
function inside(dirs, file) {
  const real = (p) => {
    try {
      const full = fs.realpathSync.native(p);
      return isWindows ? full.toLowerCase() : full;
    } catch {
      return isWindows ? path.resolve(p).toLowerCase() : path.resolve(p);
    }
  };
  const target = real(file);
  return dirs.some((dir) => target.startsWith(real(dir) + path.sep));
}

// The files that are binaries of the first version: by size, then by content.
// A binary that is the same in both versions (toy-helper, which says no
// version) is not one of them: the second version ships it too.
const oldBinaries = new Map();
function rememberOldBinaries() {
  const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const dir = path.join(work, `native-${V1}`, key);
  for (const file of fs.readdirSync(dir)) {
    const hash = sha(path.join(dir, file));
    const next = path.join(work, `native-${V2}`, key, file);
    if (fs.existsSync(next) && sha(next) === hash) continue;
    const size = fs.statSync(path.join(dir, file)).size;
    if (!oldBinaries.has(size)) oldBinaries.set(size, new Set());
    oldBinaries.get(size).add(hash);
  }
}

// What of the first version of the package `name` is in the directories
// `dirs`: its package.json files (the package's own and its platform
// builds'), the files that are its binaries, and whatever could not be read
// (on Windows a file that is deleted while it is open stays listed, and
// cannot be opened). Links are not followed.
function oldVersionIn(dirs, name, skip = []) {
  const found = { manifests: [], binaries: [], unreadable: [] };
  const walk = (top, dir) => {
    if (skip.some((other) => path.resolve(other) === path.resolve(dir))) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      const shown = path.relative(path.dirname(top), file);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(top, file);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const size = fs.statSync(file).size;
        if (entry.name === "package.json" && size < 1024 * 1024) {
          const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
          if (manifest && manifest.name === name && (manifest.version === V1 || String(manifest.version).startsWith(`${V1}-`))) found.manifests.push(shown);
        } else if (oldBinaries.has(size) && oldBinaries.get(size).has(crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"))) {
          found.binaries.push(shown);
        }
      } catch (err) {
        if (err && err.code !== "ENOENT" && !(err instanceof SyntaxError)) found.unreadable.push(`${shown} (${err.code})`);
      }
    }
  };
  for (const dir of dirs) walk(dir, dir);
  return found;
}
const count = (found) => found.manifests.length + found.binaries.length + found.unreadable.length;
const describe = (found) =>
  count(found)
    ? [
        found.manifests.length ? `${found.manifests.length} package.json` : "",
        found.binaries.length ? `${found.binaries.length} binar${found.binaries.length === 1 ? "y" : "ies"}` : "",
        found.unreadable.length ? `${found.unreadable.length} unreadable` : "",
      ].filter(Boolean).join(", ")
    : "nothing";
const listed = (found) => [...found.manifests, ...found.binaries, ...found.unreadable].map((file) => `      ${file}`).join("\n");

// Removes what can be removed below `dir`, and says how much could not be.
function clear(dir) {
  let kept = 0;
  const remove = (at) => {
    let entries = [];
    try {
      entries = fs.readdirSync(at, { withFileTypes: true });
    } catch {}
    for (const entry of entries) {
      const file = path.join(at, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) remove(file);
      else {
        try {
          fs.unlinkSync(file);
        } catch {
          kept++;
        }
      }
    }
    try {
      fs.rmdirSync(at);
    } catch {}
  };
  remove(dir);
  return kept;
}

// Stops a process and what it started.
function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (isWindows) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    else child.kill("SIGKILL");
  } catch {}
}

// Starts `tool` and waits until it has ended, for `boundMs` at most. `ended`
// says whether it did; `rest(ms)` then waits on, and stops it when that time
// is up too.
function timed(tool, args, env, boundMs) {
  const started = Date.now();
  let output = "";
  const child = spawn(tool, args, { env, shell: isWindows, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const exit = new Promise((resolve) => {
    child.once("error", (err) => resolve({ status: null, error: err }));
    child.once("close", (status) => resolve({ status }));
  });
  const within = (ms) => Promise.race([exit, sleep(ms).then(() => null)]);
  const result = (ended, outcome) => ({ ended, status: outcome ? outcome.status : null, ms: Date.now() - started, output: () => output.trim() });
  return within(boundMs).then((outcome) => ({
    ...result(Boolean(outcome), outcome),
    rest: async (ms) => {
      const later = await within(ms);
      if (!later) {
        stop(child);
        await within(10_000);
      }
      return result(Boolean(later), later);
    },
  }));
}

// How `installer` installs the package `name` into a home of its own named
// `label`: the environment for the package manager and for the commands, the
// arguments of an install, where a command is, and the directories that are
// the package manager's own.
function setup(installer, registry, name, label) {
  const tool = INSTALLERS[installer];
  const home = path.join(work, label);
  fs.mkdirSync(home, { recursive: true });
  if (tool === "bun") {
    const bunCache = `${home}-bun-cache`;
    return {
      tool,
      env: { ...process.env, BUN_INSTALL: home, BUN_INSTALL_CACHE_DIR: bunCache },
      install: (version) => ["i", "-g", `${name}@${version}`, "--registry", registry],
      bin: (command) => path.join(home, "bin", `${command}${exe}`),
      own: [home],
      // On Windows the launcher keeps a command that bun's .bunx starts here,
      // beside bun's shims: the launcher's, not bun's (bun does not touch it
      // on an upgrade).
      launcherOwn: [path.join(home, "bin", ".rustify")],
      bunCache,
    };
  }
  if (tool === "pnpm") {
    // A PNPM_HOME, store and cache of the test's own; pnpm wants its command
    // directory in PATH, and so does the launcher, which finds pnpm's scripts there.
    const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
    const store = `${home}-pnpm-store`;
    return {
      tool,
      env: { ...process.env, PNPM_HOME: home, [pathKey]: [path.join(home, "bin"), home, process.env[pathKey]].join(path.delimiter) },
      install: (version) => ["add", "-g", `${name}@${version}`, "--registry", registry, "--store-dir", store, "--cache-dir", `${home}-pnpm-cache`],
      // PNPM_HOME/bin from pnpm 11 on, PNPM_HOME itself before.
      bin: (command) => path.join(fs.existsSync(path.join(home, "bin")) ? path.join(home, "bin") : home, `${command}${isWindows ? ".cmd" : ""}`),
      own: [home, store],
    };
  }
  return {
    tool,
    env: { ...process.env },
    install: (version) => ["i", "-g", "--prefix", home, `${name}@${version}`, "--registry", registry],
    bin: (command) => (isWindows ? path.join(home, `${command}.cmd`) : path.join(home, "bin", command)),
    own: [home],
  };
}

// The commands directory is in the user's cache, and a cache gets cleared.
// The scripts of npm and pnpm then start the launcher once more, which puts
// the command's file back. bun's .bunx on Windows names the file and nothing
// else, so the launcher keeps the commands that bun starts beside bun's own
// shims and not in the cache: there the command has to keep working too.
// Should it not, this says what it takes. Returns what was seen, for the
// summary.
function cacheCleared(title, at, bin, fault) {
  fs.rmSync(cache, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const works = (result) => result.code === 0 && versionOf(result.text) === V2;
  const said = (result) => `exit ${result.code}: ${result.text.split("\n")[0].slice(0, 200)}`;
  const first = run(bin, ["check"], at.env);
  if (works(first)) {
    const next = run(bin, ["check"], at.env);
    line("with the cache cleared, the command", `works (the next run starts ${exeOf(next.text) || said(next)})`);
    if (!works(next)) fault("with the cache cleared the command works once and then fails");
    return "works";
  }
  line("with the cache cleared, the command", `FAILS (${said(first)})`);
  // Behind npm's and pnpm's scripts the package manager's own script is still
  // there, and has to start the launcher. Under bun on Windows the command is
  // not in the cache at all (it is beside bun's shims).
  fault("with the cache cleared the command does not work");
  for (const [how, extra] of [["installing the same version again", []], ["installing it again with --force", ["--force"]]]) {
    const again = spawnSync(at.tool, [...at.install(V2), ...extra], { encoding: "utf8", env: at.env, shell: isWindows });
    const fixed = [run(bin, ["check"], at.env), run(bin, ["check"], at.env)].pop();
    line(`  after ${how}`, `${again.status === 0 ? "" : `(the install failed, exit ${again.status}) `}${works(fixed) ? "it works" : `it still fails (${said(fixed)})`}`);
    if (works(fixed)) return `fails until the package is installed again${extra.length ? " with --force" : ""}`;
  }
  broken.push([title, "with the cache cleared the command fails, also after the package was installed again"]);
  return "fails, also after installing it again";
}

// The upgrade with no command running: how long it takes here, and what the
// package manager leaves of the first version by itself.
async function baseline(installer, registry, { kind, name, command }) {
  const at = setup(installer, registry, name, `${installer}-${kind}-idle`);
  const first = spawnSync(at.tool, at.install(V1), { encoding: "utf8", env: at.env, shell: isWindows });
  if (first.status !== 0) return { ok: false, ms: 0, left: oldVersionIn([], name), log: `${first.stdout}${first.stderr}` };
  run(at.bin(command), ["warm-up"], at.env);
  run(at.bin(command), ["check"], at.env);
  if (at.bunCache && installer === "bun-cleared") clear(at.bunCache);
  const upgrade = await timed(at.tool, at.install(V2), at.env, BOUND_MS * 2);
  if (!upgrade.ended) await upgrade.rest(1000);
  await sleep(500);
  return { ok: upgrade.ended && upgrade.status === 0, ms: upgrade.ms, left: oldVersionIn(at.own, name, at.launcherOwn), log: upgrade.output() };
}

async function scenario(installer, registry, { kind, name, command, checked }) {
  const title = `${installer}, ${kind} package`;
  console.log(`\n== ${title}, on ${key} (layout ${layout})`);
  const fault = (what) => (checked ? faults : []).push([title, what]);
  const idle = await baseline(installer, registry, { kind, name, command });
  line("upgrade with no command running", idle.ok ? `${seconds(idle.ms)}; of ${V1} it leaves: ${describe(idle.left)}` : `FAILED after ${seconds(idle.ms)}`);
  if (!idle.ok && idle.log) console.log(idle.log.split("\n").map((l) => `      ${l}`).join("\n"));

  const at = setup(installer, registry, name, `${installer}-${kind}`);
  const first = spawnSync(at.tool, at.install(V1), { encoding: "utf8", env: at.env, shell: isWindows });
  if (first.status !== 0) {
    broken.push([title, "the first version could not be installed"]);
    return line("install of the first version", `FAILED\n${first.stdout}${first.stderr}`);
  }
  // (Asked after the install: pnpm 11 makes the directory its commands are in.)
  const bin = at.bin(command);
  run(bin, ["warm-up"], at.env);
  const before = run(bin, ["check"], at.env);
  line("first version, after its first run", versionOf(before.text));
  // Where the file that runs is, by its own word (for the JavaScript command:
  // the platform package's binary, which it starts).
  const running = exeOf(before.text);
  const inTree = Boolean(running) && inside(at.own, running) && !inside(at.launcherOwn || [], running);
  line("the file that runs", `${running || "?"} (${inTree ? "inside" : "outside"} ${at.tool}'s directories)`);
  if (checked && isWindows && layout === "v5" && inTree) fault("on Windows the running file is inside the package manager's directories");
  if (checked && layout === "v4" && (isWindows || at.tool === "pnpm") && !inTree) {
    line("note", "the launcher did not lay the command out as v4 did, so this run says nothing about v4's layout");
  }

  // A long-running command of the installed first version. It ends when
  // <beat>.stop is there.
  const beat = path.join(work, `${installer}-${kind}.beat`);
  // Its output and exit code are kept: `toy sleep` says nothing and ends
  // with 0, and on Windows the cmd.exe that started it must have nothing to
  // say either once it has ended, after the upgrade rewrote the script it
  // started from.
  let longOutput = "";
  if (installer === "pnpm-cleared") {
    fs.rmSync(cache, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    line("the user's cache cleared before the long command", fs.existsSync(cache) ? "NO" : "yes");
  }
  const long = spawn(isWindows ? `"${bin}"` : bin, ["sleep", "900", beat], { stdio: ["ignore", "pipe", "pipe"], shell: isWindows, detached: !isWindows, env: at.env });
  long.stdout.on("data", (d) => (longOutput += d));
  long.stderr.on("data", (d) => (longOutput += d));
  let longKilled = false;
  const longEnded = new Promise((resolve) => {
    long.once("close", (code, signal) => resolve(signal || code));
    long.once("error", (err) => resolve(err));
  });
  const endLong = async () => {
    fs.writeFileSync(`${beat}.stop`, "");
    if (!(await Promise.race([longEnded.then(() => true), sleep(15_000).then(() => false)]))) {
      longKilled = true;
      stop(long);
    }
    await sleep(300);
  };
  try {
    for (let i = 0; i < 100 && !fs.existsSync(beat); i++) await sleep(100);
    line("long-running command started", fs.existsSync(beat) ? `yes (${fs.readFileSync(beat, "utf8")})` : "NO");
    if (!fs.existsSync(beat)) {
      broken.push([title, "the long-running command did not start"]);
      return;
    }
    if (installer === "bun-cleared") {
      const kept = clear(at.bunCache);
      line("bun's cache cleared while it runs", kept ? `but for ${kept} file(s) that could not be removed` : "yes");
    }

    // The bound, or five times what the upgrade took with no command running
    // where this machine is slower than that.
    const bound = Math.max(BOUND_MS, 5 * idle.ms);
    const upgrade = await timed(at.tool, at.install(V2), at.env, bound);
    let stopped = false;
    let status = upgrade.status;
    if (upgrade.ended) {
      line("upgrade while it runs: package manager", `${status === 0 ? "succeeded" : `FAILED (exit ${status})`} after ${seconds(upgrade.ms)}`);
    } else {
      // The package manager is still at it. Does it end once the command has?
      line("upgrade while it runs: package manager", `NOT ENDED after ${seconds(upgrade.ms)}, with the command still running`);
      fault(`the upgrade did not end within ${seconds(bound)} while the command ran (${idle.ok ? seconds(idle.ms) : "failed"} with no command running)`);
      await endLong();
      stopped = true;
      const after = await upgrade.rest(bound);
      status = after.status;
      line("  once the command had ended", after.ended ? `it ended ${seconds(after.ms - upgrade.ms)} later (exit ${status})` : `it still did not end within ${seconds(bound)}, and was stopped`);
    }
    if (status !== 0) {
      console.log(upgrade.output().split("\n").map((l) => `      ${l}`).join("\n"));
      if (upgrade.ended && idle.ok) fault("the upgrade failed while the command ran, and went through without one");
    }

    // What of the first version is left in the package manager's
    // directories, against what it leaves when no command runs. Looked at
    // twice, a moment apart: a package manager may still be tidying up.
    await sleep(500);
    let left = oldVersionIn(at.own, name, at.launcherOwn);
    if (count(left) > count(idle.left)) {
      await sleep(3000);
      left = oldVersionIn(at.own, name, at.launcherOwn);
    }
    const more = ["manifests", "binaries", "unreadable"].some((what) => left[what].length > idle.left[what].length);
    line(`left of ${V1} in ${at.tool}'s directories`, `${describe(left)}${more ? " — MORE than with no command running" : count(left) ? " (as with no command running)" : ""}`);
    if (count(left)) console.log(listed(left));
    if (more) fault(`the upgrade left ${describe(left)} of the old version behind (${describe(idle.left)} with no command running)`);

    if (!stopped) {
      const beatBefore = fs.readFileSync(beat, "utf8");
      await sleep(700);
      const beatAfter = fs.readFileSync(beat, "utf8");
      line("the running command kept running", beatBefore !== beatAfter ? `yes (still ${beatAfter.split(" ")[0]})` : "NO, it stopped");
      if (beatBefore === beatAfter) fault("the running command stopped during the upgrade");
    }

    const now = run(bin, ["check"], at.env);
    line("command right after the upgrade", `${versionOf(now.text)}${now.code === 0 ? "" : ` (exit ${now.code})`}`);
    const again = run(bin, ["check"], at.env);
    line("and on the next run", `${versionOf(again.text)}${again.code === 0 ? "" : ` (exit ${again.code})`}`);

    if (!stopped) {
      await endLong();
      // Once only, and cleanly: a command that started a second time would
      // have written its own version to the beat file, since `.stop` ends it
      // after its first write.
      const code = await longEnded;
      const lastBeat = fs.readFileSync(beat, "utf8");
      const clean = !longKilled && code === 0 && !longOutput.trim() && lastBeat.startsWith(`${V1} `);
      line("the old command, once it had ended", clean ? "ended with 0, once, and nothing was said" : `exit ${code}${longKilled ? " (it was stopped)" : ""}, last beat "${lastBeat}"${longOutput.trim() ? `, output:\n${longOutput.trim().split("\n").map((l) => `      ${l}`).join("\n")}` : ""}`);
      if (!clean) fault("the old command did not end once and cleanly after the upgrade");
    }
    const settled = [run(bin, ["check"], at.env), run(bin, ["check"], at.env)].pop();
    line("after the old command has ended", `${versionOf(settled.text)}${settled.code === 0 ? "" : ` (exit ${settled.code})`}`);
    const later = oldVersionIn(at.own, name, at.launcherOwn);
    if (count(left) || count(later)) line(`left of ${V1} after it has ended`, describe(later));
    for (const [where, base] of [["the cache", cache], ["bun's directory", ...(at.launcherOwn || [])]]) {
      if (layout !== "v5" || !base || !fs.existsSync(base)) continue;
      // The commands directory of the old version is the launcher's to
      // remove, when the next one is made and nothing in it runs.
      const kept = fs.existsSync(path.join(base, name, "bin", V1));
      const next = fs.existsSync(path.join(base, name, "bin", V2));
      if (kept || next) line(`commands directories in ${where}`, `${V1}: ${kept ? "still there" : "removed"}; ${V2}: ${next ? "there" : "none"}`);
    }
    if (status !== 0 && versionOf(settled.text) !== V1) broken.push([title, `the upgrade failed and the command is ${versionOf(settled.text)}`]);
    if (status === 0 && versionOf(settled.text) !== V2) {
      // The package manager said the upgrade worked, yet the old binary runs.
      const retry = spawnSync(at.tool, at.install(V2), { encoding: "utf8", env: at.env, shell: isWindows });
      const fixed = versionOf([run(bin, ["check"], at.env), run(bin, ["check"], at.env)].pop().text);
      line("installing the new version once more", `${retry.status === 0 ? "succeeded" : "FAILED"}, command is ${fixed}`);
      if (fixed !== V2) broken.push([title, `after the upgrade the command is ${fixed}`]);
    }
    // Only an install whose command runs from the cache has anything there.
    const cleared = status === 0 && layout === "v5" && kind === "command" && running && !inTree ? cacheCleared(title, at, bin, fault) : "";
    summary.push({
      title,
      checked,
      inTree,
      idle: idle.ok ? seconds(idle.ms) : "failed",
      upgrade: upgrade.ended ? `${seconds(upgrade.ms)}${status === 0 ? "" : ` (exit ${status})`}` : `not ended after ${seconds(upgrade.ms)}`,
      left: `${describe(left)}${more ? " (more)" : ""}`,
      cleared,
    });
  } finally {
    await endLong();
  }
}

fs.mkdirSync(path.join(work, "project-command"), { recursive: true });
fs.writeFileSync(
  path.join(work, "project-command", "package.json"),
  JSON.stringify({ name: KINDS[0].name, version: "0.0.0", license: "MIT", rustify: { bins: { toy: "toy" } } }),
);
// The binaries-only fixture of the pipeline's own CI, with the lookup it uses.
fs.cpSync(path.join(HERE, "toy-extras"), path.join(work, "project-binaries-only"), { recursive: true });
fs.copyFileSync(path.join(NPM, "native-binary.mjs"), path.join(work, "project-binaries-only", "native-binary.mjs"));
const registryProcess = spawn(process.execPath, [path.join(NPM, "registry.mjs"), path.join(work, "registry")], {
  stdio: ["ignore", "pipe", "inherit"],
  env: { ...process.env, RUSTIFY_UPSTREAM_REGISTRY: "" },
});
try {
  const registry = await new Promise((resolve, reject) => {
    registryProcess.once("error", reject);
    registryProcess.stdout.once("data", (d) => resolve(String(d).trim()));
  });
  const npmrc = path.join(work, "npmrc");
  fs.writeFileSync(npmrc, `//${registry.replace(/^https?:\/\//, "")}/:_authToken=upgrade\n`);
  process.env.NPM_CONFIG_USERCONFIG = npmrc; // npm
  process.env.NPM_CONFIG_TOKEN = "upgrade"; // bun publish
  console.log(`building the toy ${V1} and ${V2} for ${key}`);
  for (const version of [V1, V2]) {
    for (const dist of build(version)) {
      execFileSync(process.execPath, [path.join(NPM, "pack.mjs"), "publish", "--out", dist, "--registry", registry], {
        stdio: ["ignore", "ignore", "inherit"],
      });
    }
  }
  rememberOldBinaries();
  const only = typeof opts.only === "string" ? opts.only.split(",") : Object.keys(INSTALLERS);
  const unknown = only.filter((name) => !INSTALLERS[name]);
  if (unknown.length) throw new Error(`--only names ${unknown.join(", ")}; known: ${Object.keys(INSTALLERS).join(", ")}`);
  // The layout is the launcher's business: the package without one is the
  // same either way, and is looked at once.
  const kinds = KINDS.filter((kind) => layout === "v5" || kind.checked);
  // (In v4's layout there is no commands directory to clear.)
  for (const installer of only.filter((name) => has(INSTALLERS[name]) && (layout === "v5" || name !== "pnpm-cleared"))) {
    for (const kind of kinds) {
      try {
        await scenario(installer, registry, kind);
      } catch (err) {
        // The rehearsal itself failed here; the others still run.
        console.log(`  the rehearsal failed: ${err && err.stack ? err.stack : err}`);
        broken.push([`${installer}, ${kind.kind} package`, `the rehearsal failed: ${err && err.message}`]);
      }
    }
  }
} finally {
  registryProcess.kill();
  await sleep(200);
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (err) {
    console.log(`(could not remove ${work}: ${err.code})`);
  }
}

console.log(`\n== summary, on ${key} (layout ${layout}; an upgrade may take ${seconds(BOUND_MS)})`);
for (const row of summary) {
  console.log(
    `  ${row.title.padEnd(34)} upgrade ${row.upgrade.padEnd(24)} (idle: ${row.idle}); left: ${row.left}; running file ${row.inTree ? "inside" : "outside"} the tree` +
      `${row.cleared ? `; cache cleared: ${row.cleared}` : ""}${row.checked ? "" : "; reported only"}`,
  );
}
if (process.env.GITHUB_STEP_SUMMARY && summary.length) {
  const rows = summary.map((row) => `| ${key} | ${layout} | ${row.title} | ${row.inTree ? "inside" : "outside"} | ${row.upgrade} | ${row.idle} | ${row.left} | ${row.cleared || "nothing kept there"} |`);
  fs.appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `| Platform | Layout | Upgrade with | Running file, package manager's directories | Upgrade while it runs | With no command running | Left of the old version | With the cache cleared |\n|---|---|---|---|---|---|---|---|\n${rows.join("\n")}\n`,
  );
}
for (const [title, what] of faults) console.log(`  FAULT   ${title}: ${what}`);
for (const [title, what] of broken) console.log(`  BROKEN  ${title}: ${what}`);
if (!faults.length && !broken.length) console.log("no outcome leaves a broken command, and a running command was in the way of no upgrade");
else console.log(`${broken.length} outcome(s) would leave a broken command; ${faults.length} time(s) a running command was in the way of an upgrade`);
process.exit(faults.length || broken.length ? 1 : 0);
