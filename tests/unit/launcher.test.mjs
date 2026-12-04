// Unit tests for the shim rewriting in templates/npm/launcher.cjs.
//
// The `.bunx` samples are built by an encoder written from bun's
// `BinLinkingShim::encode_into`, independently of the code under test. These
// tests catch offset mistakes; whether bun's real shim accepts the result is
// checked by smoke.mjs on Windows runners.
import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const launcher = require("../../templates/npm/launcher.cjs");
const { directBunx, bunxTarget, retargetBun, retargetNpm, BUNX_VERSION } = launcher;

function u16(...values) {
  const b = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => b.writeUInt16LE(v, i * 2));
  return b;
}
function u32(...values) {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeUInt32LE(v, i * 4));
  return b;
}
// bun's encoder: [bin_path]["][0]([launcher][space][u32 path bytes][u32 launcher bytes incl. space])[flags]
function encode(binPath, launcherName, { absolute = false, version = BUNX_VERSION } = {}) {
  const isNode = launcherName === "node";
  const isNodeOrBun = isNode || launcherName === "bun" || launcherName === "bun run";
  const flags =
    (launcherName && isNodeOrBun ? 1 : 0) |
    (isNode ? 2 : 0) |
    (launcherName ? 4 : 0) |
    (absolute ? 8 : 0) |
    (version << 4);
  const parts = [Buffer.from(binPath, "utf16le"), u16(0x22, 0)];
  if (launcherName) {
    parts.push(Buffer.from(launcherName, "utf16le"), u16(0x20));
    parts.push(u32(binPath.length * 2, launcherName.length * 2 + 2));
  }
  parts.push(u16(flags));
  return Buffer.concat(parts);
}

const TARGET = "install\\global\\node_modules\\pkg\\bin\\toy";

test("a shebang .bunx becomes the direct form with the suffix added", () => {
  for (const name of ["bun", "node", "bun run"]) {
    assert.deepEqual(directBunx(encode(TARGET, name), ".exe"), encode(`${TARGET}.exe`, null));
  }
});

test("the absolute-target flag survives", () => {
  const abs = "C:\\Users\\me\\AppData\\Roaming\\pkg\\bin\\toy";
  assert.deepEqual(
    directBunx(encode(abs, "bun", { absolute: true }), ".exe"),
    encode(`${abs}.exe`, null, { absolute: true }),
  );
});

test("non-ASCII paths keep their bytes", () => {
  const p = "install\\global\\node_modules\\包\\bin\\工具";
  assert.deepEqual(directBunx(encode(p, "bun"), ".exe"), encode(`${p}.exe`, null));
});

test("anything unfamiliar is left alone", () => {
  const good = encode(TARGET, "bun");
  assert.equal(directBunx(encode(TARGET, null), ".exe"), null, "already direct");
  assert.equal(directBunx(encode(TARGET, "bun", { version: BUNX_VERSION + 1 }), ".exe"), null, "newer format");
  assert.equal(directBunx(good.subarray(0, good.length - 2), ".exe"), null, "truncated");
  assert.equal(directBunx(good.subarray(1), ".exe"), null, "odd length");
  assert.equal(directBunx(Buffer.concat([u16(0x41), good]), ".exe"), null, "length fields do not add up");
  assert.equal(directBunx(Buffer.alloc(0), ".exe"), null, "empty");
  assert.equal(directBunx("text", ".exe"), null, "not a buffer");
});

test("the target can be read back from both forms", () => {
  assert.deepEqual(bunxTarget(encode(TARGET, "bun")), { path: TARGET, absolute: false });
  assert.deepEqual(bunxTarget(encode(`${TARGET}.exe`, null)), { path: `${TARGET}.exe`, absolute: false });
  assert.equal(bunxTarget(encode(TARGET, "bun", { version: 1 })), null);
});

test("retargetBun rewrites only a shim that starts this launcher", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-"));
  try {
    const shimDir = path.join(home, "bin");
    const rel = path.join("install", "global", "node_modules", "pkg", "bin", "toy");
    const launcherPath = path.join(home, rel);
    fs.mkdirSync(shimDir, { recursive: true });
    const file = path.join(shimDir, "toy.bunx");

    fs.writeFileSync(file, encode(rel, "bun"));
    assert.equal(retargetBun(shimDir, "toy", path.join(home, "elsewhere", "toy")), false);
    assert.deepEqual(fs.readFileSync(file), encode(rel, "bun"), "a foreign shim is not touched");

    assert.equal(retargetBun(shimDir, "toy", launcherPath), true);
    assert.deepEqual(fs.readFileSync(file), encode(`${rel}.exe`, null));
    assert.equal(retargetBun(shimDir, "toy", launcherPath), false, "second call has nothing to do");
    assert.equal(retargetBun(shimDir, "missing", launcherPath), false);
    assert.deepEqual(fs.readdirSync(shimDir), ["toy.bunx"], "no temp files left behind");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("retargetNpm rewrites the three shims of this launcher and no others", () => {
  const prefix = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-"));
  try {
    const rel = path.join("node_modules", "pkg", "bin", "toy");
    const launcherPath = path.join(prefix, rel);
    const native = `${launcherPath}.exe`;
    const posix = rel.split(path.sep).join("/");
    // Shaped like cmd-shim's output.
    fs.writeFileSync(path.join(prefix, "toy.cmd"), `@ECHO off\r\n"%_prog%"  "%dp0%${path.sep}${rel}" %*\r\n`);
    fs.writeFileSync(path.join(prefix, "toy.ps1"), `& "$basedir/node$exe"  "$basedir/${posix}" $args\n`);
    fs.writeFileSync(path.join(prefix, "toy"), `exec node  "$basedir/${posix}" "$@"\n`);
    fs.writeFileSync(path.join(prefix, "other.cmd"), `"%dp0%${path.sep}node_modules${path.sep}other${path.sep}cli.js" %*\r\n`);

    assert.equal(retargetNpm(prefix, "other", launcherPath, native), false);
    assert.equal(retargetNpm(prefix, "toy", launcherPath, native), true);
    const cmd = fs.readFileSync(path.join(prefix, "toy.cmd"), "utf8");
    assert.equal(cmd, `@ECHO off\r\n"%~dp0${rel}.exe" %*\r\n`);
    assert.match(fs.readFileSync(path.join(prefix, "toy.ps1"), "utf8"), /Join-Path \$PSScriptRoot "node_modules\/pkg\/bin\/toy\.exe"/);
    assert.match(fs.readFileSync(path.join(prefix, "toy"), "utf8"), /exec "\$basedir\/node_modules\/pkg\/bin\/toy\.exe" "\$@"/);
    assert.match(fs.readFileSync(path.join(prefix, "other.cmd"), "utf8"), /other/);
    assert.equal(retargetNpm(prefix, "toy", launcherPath, native), false, "second call has nothing to do");
  } finally {
    fs.rmSync(prefix, { recursive: true, force: true });
  }
});

// ─────────────────────────── the binary's environment ───────────────────────

const { environmentOf, binaryEnvironment } = launcher;
const isWindows = process.platform === "win32";
const entries = (...lines) => lines.map((line) => Buffer.from(line, "latin1"));

test("the environment is read as the system reads it: the first of a name, '=' inside a value, an empty value", () => {
  assert.deepEqual(environmentOf(entries("A=1", "EQ=a=b=c", "E=", "A=2", "NOEQUALS", "=x"), false), { A: "1", EQ: "a=b=c", E: "", "": "x" });
  // A name that is not UTF-8 is left out; a value that is not keeps its other bytes.
  assert.deepEqual(environmentOf([Buffer.from("BAD\xe9NAME=x", "latin1"), Buffer.from("V=a\xffb", "latin1"), Buffer.from("U=\u00e9")], false), { V: "a\ufffdb", U: "\u00e9" });
  // A byte-order mark is part of the name, not taken off it.
  assert.deepEqual(Object.keys(environmentOf([Buffer.from("\ufeffBOM=1")], false)), ["\ufeffBOM"]);
  // Windows: a name may start with "=", and two names in different letter
  // case are one variable, the first.
  assert.deepEqual(environmentOf(["=C:=C:\\Users", "Foo=lower", "FOO=upper", "Path=x", "LONE\udc00=1", "V=a\ud800b"], true), {
    "=C:": "C:\\Users",
    Foo: "lower",
    Path: "x",
    V: "a\ud800b",
  });
  // As Windows 11 compares names (measured with SetEnvironmentVariableW and
  // GetEnvironmentVariableW): one UTF-16 unit at a time, so "été" and "ÉTÉ"
  // are one variable, and so are "ǆ" and "Ǆ", "ɐ" and "Ɐ"; "straße" and
  // "STRASSE" are two ("ß" has no capital of one unit), and so are "ı" and
  // "I", "ſ" and "S", "ς" and "Σ", "ǅ" and "Ǆ" (capitals whose small letter
  // is another one), and a pair of surrogates and its capital ("𐐨", "𐐀").
  const one = [["été", "ÉTÉ"], ["ǆ", "Ǆ"], ["ɐ", "Ɐ"], ["path", "PATH"]];
  const two = [["straße", "STRASSE"], ["ı", "I"], ["ſ", "S"], ["ς", "Σ"], ["ǅ", "Ǆ"], ["\u{10428}", "\u{10400}"]];
  for (const [a, b] of one) assert.deepEqual(environmentOf([`V${a}=1`, `V${b}=2`], true), { [`V${a}`]: "1" }, `${a} and ${b} are one`);
  for (const [a, b] of two) assert.deepEqual(environmentOf([`V${a}=1`, `V${b}=2`], true), { [`V${a}`]: "1", [`V${b}`]: "2" }, `${a} and ${b} are two`);
  assert.equal(launcher.windowsKey("straße été path"), "STRAßE ÉTÉ PATH");
});

test("what was read is taken as it is, and only without it process.env; the root variable is set, on Windows in place of one in other letters", () => {
  // A copy of process.env, which on Windows spells PATH as it is spelt there (Path).
  const isProcessEnv = (env) => Object.keys(process.env).every((name) => env[name] === process.env[name]);
  const entry = (line) => (isWindows ? line : Buffer.from(line));
  const env = binaryEnvironment(null, "PKG_ROOT", "/root", false);
  assert.equal(env.PKG_ROOT, "/root");
  assert.ok(isProcessEnv(env), "nothing read (where it cannot be read): process.env, copied");
  // Whatever was read, process.env aside: names it lacks (a preload deleted
  // them; on Windows bun leaves some names outside ASCII out of it), and
  // nothing at all (env -i) where it holds the .env files.
  assert.deepEqual(binaryEnvironment([entry("NOT_IN_PROCESS_ENV_X=1"), entry("A=2")], "PKG_ROOT", "/r", isWindows), { NOT_IN_PROCESS_ENV_X: "1", A: "2", PKG_ROOT: "/r" });
  assert.deepEqual(binaryEnvironment(["=C:=C:\\x", "NOT_IN_PROCESS_ENV_aß=1"], "PKG_ROOT", "/r", true), { "=C:": "C:\\x", "NOT_IN_PROCESS_ENV_aß": "1", PKG_ROOT: "/r" });
  for (const nothing of [[], [entry("NOEQUALS")]]) {
    assert.deepEqual(binaryEnvironment(nothing, "PKG_ROOT", "/r", isWindows), { PKG_ROOT: "/r" }, "an empty environment stays empty");
  }
  // The IPC channel's variables, which bun takes out of process.env after
  // fork, are left out, unless process.env still has them.
  if (!("NODE_CHANNEL_FD" in process.env)) {
    assert.deepEqual(binaryEnvironment([entry("NODE_CHANNEL_FD=3"), entry("A=1")], "PKG_ROOT", "/r", isWindows), { A: "1", PKG_ROOT: "/r" });
  }
  // Windows: the root variable replaces one of the same name in other letters.
  const own = Object.keys(process.env).find((name) => !name.startsWith("="));
  const spelt = Object.keys(binaryEnvironment([`${own.toLowerCase()}=x`], own.toUpperCase() === own ? `${own[0]}${own.slice(1).toLowerCase()}` : own.toUpperCase(), "/r", true));
  assert.equal(spelt.length, 1, "one variable, in the letters of the root variable");
});

// The generated launcher, run by bun in a directory with .env files, in front
// of a stand-in binary that prints its environment: a script that runs
// /usr/bin/env on Linux and macOS, a link to this node on Windows (which then
// runs a script that prints process.env; node reads no .env file).
// (node 20's test runner skips a test whose `skip` is null: false it is.)
const BUN = spawnSync("bun", ["--version"], { encoding: "utf8" }).status === 0 ? false : "bun is not installed here";

// `exact`: on Linux and macOS, a stand-in that prints exactly the
// environment it was given, as perl's %ENV holds it. (bash adds SHLVL, `_`
// and PWD; gawk, the awk of GitHub's Ubuntu runners, adds AWKPATH and
// AWKLIBPATH to its ENVIRON; macOS kills a copy of /usr/bin/env.)
// `link`: on Linux and macOS, node_modules/.bin/tool is a symbolic link to
// the launcher, as npm and bun install a command; the launcher replaces
// itself with the binary only where one is.
function installed(runtime, { exact = false, link = !isWindows } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-"));
  const key = `${process.platform === "android" ? "linux" : process.platform}-${process.arch}`;
  const modules = path.join(dir, "node_modules");
  const root = path.join(modules, "pkg");
  const platform = path.join(modules, `pkg-${key}`);
  fs.mkdirSync(path.join(root, "rustify"), { recursive: true });
  fs.mkdirSync(path.join(platform, "bin"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
    name: "pkg",
    version: "1.0.0",
    optionalDependencies: { [`pkg-${key}`]: `npm:pkg@1.0.0-${key}` },
    rustify: { bins: { tool: "tool" }, rootEnv: "PKG_ROOT" },
  }));
  fs.writeFileSync(path.join(root, "rustify", "package.json"), JSON.stringify({ type: "commonjs" }));
  const template = fs.readFileSync(new URL("../../templates/npm/launcher.cjs", import.meta.url), "utf8");
  fs.writeFileSync(path.join(root, "rustify", "tool"), template.replace("__RUNTIME__", runtime), { mode: 0o755 });
  if (link) {
    fs.mkdirSync(path.join(modules, ".bin"));
    fs.symlinkSync(path.join("..", "pkg", "rustify", "tool"), path.join(modules, ".bin", "tool"));
  }
  fs.writeFileSync(path.join(platform, "package.json"), JSON.stringify({ name: "pkg", version: `1.0.0-${key}` }));
  const standIn = path.join(platform, "bin", isWindows ? "tool.exe" : "tool");
  if (isWindows) {
    try {
      fs.linkSync(process.execPath, standIn);
    } catch {
      fs.copyFileSync(process.execPath, standIn);
    }
  } else if (exact) {
    fs.writeFileSync(standIn, '#!/usr/bin/perl\nprint map { "$_=$ENV{$_}\\n" } keys %ENV;\n', { mode: 0o755 });
  } else {
    // A script: macOS kills a copy of /usr/bin/env. bash, which passes every
    // name on; dash (Ubuntu's sh) drops one that is not a shell name (OWN_aß).
    fs.writeFileSync(standIn, "#!/bin/bash\nexec /usr/bin/env\n", { mode: 0o755 });
  }
  const printer = path.join(dir, "print-env.cjs");
  fs.writeFileSync(printer, 'process.stdout.write(Object.entries(process.env).map(([k, v]) => `${k}=${v}\\n`).join(""));\n');
  // The user's working directory, with what bun loads from it.
  const cwd = path.join(dir, "work");
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, ".env"), "FROM_DOTENV=yes\nSHARED=from-dotenv\nEMPTY=from-dotenv\nNODE_ENV=production\n");
  fs.writeFileSync(path.join(cwd, ".env.local"), "FROM_LOCAL=yes\n");
  fs.writeFileSync(path.join(cwd, ".env.production"), "FROM_PRODUCTION=yes\n");
  fs.writeFileSync(path.join(cwd, ".env.development"), "FROM_DEVELOPMENT=yes\n");
  const home = path.join(dir, "home");
  fs.mkdirSync(home);
  // In full: macOS hands out temp directories behind a link, and a Windows
  // TEMP can be a short name (C:\Users\RUNNER~1 on GitHub's runners).
  return { dir, root: fs.realpathSync.native(root), cwd, home, launcher: path.join(root, "rustify", "tool"), printer, standIn };
}

const DOTENV_NAMES = ["FROM_DOTENV", "FROM_LOCAL", "FROM_PRODUCTION", "FROM_DEVELOPMENT", "NODE_ENV"];

// The user's environment: this one without anything that would change what
// bun or node does, a home directory of its own, and the variables under test.
function userEnvironment(pkg, extra = {}) {
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(BUN_|NODE_|npm_|XDG_)/i.test(name) || [...DOTENV_NAMES, "SHARED", "EMPTY", "EQ", "OWN", "PKG_ROOT", "RUSTIFY_NO_LINK"].includes(name.toUpperCase())) continue;
    env[name] = value;
  }
  // OWN_aß: bun 1.4.2 leaves such a name out of process.env on Windows.
  return { ...env, HOME: pkg.home, USERPROFILE: pkg.home, SHARED: "mine", EMPTY: "", EQ: "a=b=c", OWN: "mine", OWN_aß: "mine", ...extra };
}

// What the stand-in binary saw, as name → value (the first of a name).
function runLauncher(pkg, { runtime = "bun", env, flags = [] }) {
  const args = isWindows ? [pkg.printer] : [];
  const result = spawnSync(runtime, [...flags, pkg.launcher, ...args], { cwd: pkg.cwd, env, encoding: "utf8" });
  assert.equal(result.status, 0, `the launcher failed: ${result.error || ""}${result.stderr}`);
  const seen = {};
  for (const line of result.stdout.split("\n")) {
    const eq = line.indexOf("=", 1);
    if (eq > 0 && !(line.slice(0, eq) in seen)) seen[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return seen;
}

function assertUserEnvironment(seen, pkg) {
  for (const name of DOTENV_NAMES) assert.equal(seen[name], undefined, `${name} from .env reached the binary`);
  assert.equal(seen.SHARED, "mine", "a variable of the user's that .env also names keeps the user's value");
  assert.equal(seen.EMPTY, "", "and so does an empty one");
  assert.equal(seen.EQ, "a=b=c");
  assert.equal(seen.OWN, "mine");
  assert.equal(seen.OWN_aß, "mine", "a name with a letter outside ASCII");
  assert.equal(fullPath(seen.PKG_ROOT), pkg.root, "the root variable names the package");
}

// A directory as the system writes it in full. Where TEMP is a Windows short
// name, the launcher's realpath keeps it under node and writes it out under
// bun; both name the package, and the binary takes either.
function fullPath(dir) {
  return dir === undefined ? dir : fs.realpathSync.native(dir);
}

test("under bun, the binary gets the user's environment, not the .env files bun loaded", { skip: BUN }, () => {
  const pkg = installed("bun");
  try {
    const env = userEnvironment(pkg, { RUSTIFY_NO_LINK: "1" });
    // bun did load them, so the check below means something.
    const loaded = spawnSync("bun", ["-e", "console.log(process.env.FROM_DOTENV, process.env.SHARED)"], { cwd: pkg.cwd, env, encoding: "utf8" });
    assert.equal(loaded.stdout.trim(), "yes mine");
    assertUserEnvironment(runLauncher(pkg, { env }), pkg);
    // A bun without process.execve (before 1.4.0) starts the binary as a child, with the same environment.
    const noExecve = path.join(pkg.dir, "no-execve.cjs");
    fs.writeFileSync(noExecve, "delete process.execve;\n");
    assertUserEnvironment(runLauncher(pkg, { env, flags: ["--preload", noExecve] }), pkg);
  } finally {
    fs.rmSync(pkg.dir, { recursive: true, force: true });
  }
});

test("under bun started by fork, the IPC channel bun took is not passed on, and .env is not either", { skip: BUN }, async () => {
  const pkg = installed("bun");
  try {
    const env = userEnvironment(pkg, { RUSTIFY_NO_LINK: "1" });
    const child = fork(pkg.launcher, isWindows ? [pkg.printer] : [], { execPath: "bun", cwd: pkg.cwd, env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const code = await new Promise((resolve) => child.on("exit", resolve));
    assert.equal(code, 0, stderr);
    const seen = Object.fromEntries(stdout.split("\n").filter((l) => l.indexOf("=", 1) > 0).map((l) => [l.slice(0, l.indexOf("=", 1)), l.slice(l.indexOf("=", 1) + 1)]));
    assertUserEnvironment(seen, pkg);
    assert.equal(seen.NODE_CHANNEL_FD, undefined);
  } finally {
    fs.rmSync(pkg.dir, { recursive: true, force: true });
  }
});

test("under bun, where the environment cannot be read, the binary gets process.env as before", { skip: BUN }, () => {
  const pkg = installed("bun");
  try {
    // Stands for a system where /proc or bun:ffi is not there.
    const unreadable = path.join(pkg.dir, "unreadable.cjs");
    fs.writeFileSync(
      unreadable,
      'const ffi = require("bun:ffi"); ffi.dlopen = () => { throw new Error("no bun:ffi"); };\n' +
        'const fs = require("fs"); const read = fs.readFileSync;\n' +
        'fs.readFileSync = function (file, ...rest) { if (String(file) === "/proc/self/environ") throw new Error("no /proc"); return read.call(this, file, ...rest); };\n',
    );
    const seen = runLauncher(pkg, { env: userEnvironment(pkg, { RUSTIFY_NO_LINK: "1" }), flags: ["--preload", unreadable] });
    assert.equal(seen.FROM_DOTENV, "yes", "the fallback is bun's process.env, .env included");
    assert.equal(seen.SHARED, "mine");
    assert.equal(fullPath(seen.PKG_ROOT), pkg.root);
  } finally {
    fs.rmSync(pkg.dir, { recursive: true, force: true });
  }
});

// A preload that deletes a variable of the user's (DROP_ME), sets two in
// process.env, and notes that it ran.
function preload(pkg) {
  const file = path.join(pkg.dir, "preload.cjs");
  const log = path.join(pkg.dir, "preload.log");
  fs.writeFileSync(
    file,
    `require("fs").appendFileSync(${JSON.stringify(log)}, "ran\\n");\n` +
      'delete process.env.DROP_ME;\nprocess.env.set_by_preload = "set";\nprocess.env.NODE_ENV = "test";\n',
  );
  const ran = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0);
  return { file: file.replaceAll("\\", "/"), ran };
}

// A preload of the working directory's bunfig.toml, or one in BUN_OPTIONS.
function withPreload(pkg, how, env) {
  const pre = preload(pkg);
  if (how === "bunfig.toml") fs.writeFileSync(path.join(pkg.cwd, "bunfig.toml"), `preload = [${JSON.stringify(pre.file)}]\n`);
  else env.BUN_OPTIONS = `--preload ${pre.file}`;
  return pre;
}

// The stand-in's environment is the shell's, every name and value, and the root variable.
function assertExactly(seen, given, pkg) {
  const { PKG_ROOT, ...rest } = seen;
  assert.equal(fullPath(PKG_ROOT), pkg.root, "the root variable names the package");
  assert.deepEqual(rest, given, "exactly the shell's environment");
}

const UNIX = BUN || (isWindows && "bun writes what a preload does into the environment there: see the Windows test");

test("under bun on Linux and macOS, the binary gets exactly the shell's environment, whatever a preload deleted or set, also an empty one", { skip: UNIX }, () => {
  for (const how of ["bunfig.toml", "BUN_OPTIONS"]) {
    const pkg = installed("bun", { exact: true });
    try {
      // Made here, so that every value is one line for the stand-in.
      const given = { PATH: process.env.PATH, HOME: pkg.home, SHARED: "mine", EMPTY: "", EQ: "a=b=c", OWN_aß: "mine", DROP_ME: "exported" };
      const pre = withPreload(pkg, how, given);
      assertExactly(runLauncher(pkg, { env: given }), given, pkg);
      assert.equal(pre.ran(), 1, `the ${how} preload ran in the launcher`);
    } finally {
      fs.rmSync(pkg.dir, { recursive: true, force: true });
    }
  }
  // env -i, with bun named by its path: nothing, where bun's process.env holds the .env files.
  const bun = spawnSync("bun", ["-e", "process.stdout.write(process.execPath)"], { encoding: "utf8" }).stdout;
  for (const how of [null, "bunfig.toml"]) {
    const pkg = installed("bun", { exact: true });
    try {
      const loaded = spawnSync("/usr/bin/env", ["-i", bun, "-e", "console.log(process.env.FROM_DOTENV)"], { cwd: pkg.cwd, encoding: "utf8" });
      assert.equal(loaded.stdout.trim(), "yes", "bun loads .env in an empty environment");
      const pre = how && withPreload(pkg, how, {});
      assertExactly(runLauncher(pkg, { runtime: "/usr/bin/env", flags: ["-i", bun], env: {} }), {}, pkg);
      if (pre) assert.equal(pre.ran(), 1, "the preload ran in the launcher");
    } finally {
      fs.rmSync(pkg.dir, { recursive: true, force: true });
    }
  }
});

test("under bun, a process.env that throws when asked is no reason to fall back to it", { skip: BUN }, () => {
  const pkg = installed("bun", { exact: !isWindows });
  try {
    const given = isWindows
      ? userEnvironment(pkg, { RUSTIFY_NO_LINK: "1" })
      : { PATH: process.env.PATH, HOME: pkg.home, SHARED: "mine", EMPTY: "", EQ: "a=b=c", OWN_aß: "mine", RUSTIFY_NO_LINK: "1" };
    // A preload that puts its own object in place of process.env, one whose `in` throws.
    const pre = path.join(pkg.dir, "throwing-env.cjs");
    fs.writeFileSync(pre, 'process.env = new Proxy(process.env, { has() { throw new Error("asked"); } });\n');
    fs.writeFileSync(path.join(pkg.cwd, "bunfig.toml"), `preload = [${JSON.stringify(pre.replaceAll("\\", "/"))}]\n`);
    const seen = runLauncher(pkg, { env: given });
    if (isWindows) assertUserEnvironment(seen, pkg);
    else assertExactly(seen, given, pkg);
  } finally {
    fs.rmSync(pkg.dir, { recursive: true, force: true });
  }
});

test("under bun, a preload that deletes process.versions.bun is no reason to fall back to process.env", { skip: BUN }, () => {
  for (const how of ["bunfig.toml", "BUN_OPTIONS"]) {
    const pkg = installed("bun", { exact: !isWindows });
    try {
      const given = isWindows
        ? userEnvironment(pkg, { RUSTIFY_NO_LINK: "1" })
        : { PATH: process.env.PATH, HOME: pkg.home, SHARED: "mine", EMPTY: "", EQ: "a=b=c", OWN_aß: "mine", RUSTIFY_NO_LINK: "1" };
      const pre = path.join(pkg.dir, "no-bun-version.cjs").replaceAll("\\", "/");
      // Notes what it saw afterwards, so that a bun that keeps the property is noticed.
      const log = path.join(pkg.dir, "no-bun-version.log");
      fs.writeFileSync(pre, `delete process.versions.bun;\nrequire("fs").writeFileSync(${JSON.stringify(log)}, String(process.versions.bun));\n`);
      if (how === "bunfig.toml") fs.writeFileSync(path.join(pkg.cwd, "bunfig.toml"), `preload = [${JSON.stringify(pre)}]\n`);
      else given.BUN_OPTIONS = `--preload ${pre}`;
      const seen = runLauncher(pkg, { env: given });
      assert.equal(fs.readFileSync(log, "utf8"), "undefined", `the ${how} preload deleted process.versions.bun`);
      if (isWindows) assertUserEnvironment(seen, pkg);
      else assertExactly(seen, given, pkg);
    } finally {
      fs.rmSync(pkg.dir, { recursive: true, force: true });
    }
  }
});

// Measured with bun 1.4.2: bun writes every assignment that changes
// process.env (a new name, in capitals, or a new value) and every delete into
// the process's environment block, which the launcher reads, at once; the
// .env files it does not. If this
// fails, bun changed: see "The launcher's environment" in
// docs/npm-distribution.md.
test("under bun on Windows, what a preload set in process.env reaches the binary, in capitals, and what it deleted does not", { skip: BUN || (!isWindows && "Windows only") }, () => {
  for (const how of ["bunfig.toml", "BUN_OPTIONS"]) {
    const pkg = installed("bun");
    try {
      const given = userEnvironment(pkg, { DROP_ME: "exported", RUSTIFY_NO_LINK: "1" });
      const pre = withPreload(pkg, how, given);
      const seen = runLauncher(pkg, { env: given });
      assert.equal(pre.ran(), 1, `the ${how} preload ran in the launcher`);
      assert.equal(seen.SET_BY_PRELOAD, "set", "set_by_preload reached the binary, as SET_BY_PRELOAD");
      assert.ok(!("set_by_preload" in seen), "in capitals only");
      assert.equal(seen.NODE_ENV, "test", "and so did the NODE_ENV it set");
      assert.ok(!("DROP_ME" in seen), "what it deleted did not");
      for (const name of DOTENV_NAMES.filter((n) => n !== "NODE_ENV")) assert.equal(seen[name], undefined, `${name} from .env reached the binary`);
      assert.equal(seen.SHARED, "mine");
      assert.equal(seen.OWN, "mine");
      assert.equal(seen.OWN_aß, "mine");
      assert.equal(fullPath(seen.PKG_ROOT), pkg.root);
    } finally {
      fs.rmSync(pkg.dir, { recursive: true, force: true });
    }
  }
});

test("under bun, the first run, which links the binary, passes the user's environment too, also a large one", { skip: BUN }, () => {
  const pkg = installed("bun");
  try {
    // 200 variables of 1000 characters and one of 30000 (Windows takes at most 32767).
    const large = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`LARGE_${i}`, `${i}`.padEnd(1000, "x")]));
    large.HUGE = "h".repeat(30000);
    const seen = runLauncher(pkg, { env: userEnvironment(pkg, large) });
    assertUserEnvironment(seen, pkg);
    for (const [name, value] of Object.entries(large)) assert.equal(seen[name], value, name);
    if (!isWindows) assert.ok(fs.readFileSync(pkg.launcher).equals(fs.readFileSync(pkg.standIn)), "the launcher was replaced by the binary");
    else assert.ok(fs.existsSync(path.join(pkg.root, "rustify", "tool.exe")), "a native copy is beside the launcher");
  } finally {
    fs.rmSync(pkg.dir, { recursive: true, force: true });
  }
});

// A command that is a script handing the launcher to the runtime of its #!
// line (exec bun "<launcher>" "$@"), outside pnpm's store: replaced by the
// binary, the launcher would be handed to bun as a script on the next run.
// (In pnpm's store the script is pointed at the binary instead; see below.)
test("on Linux and macOS, a command that is a script starting the launcher, outside pnpm's store, keeps the launcher, and the next run works too", { skip: BUN || (isWindows && "the launcher stays on Windows") }, () => {
  const pkg = installed("bun", { link: false });
  try {
    const bin = path.join(pkg.dir, "pnpm-home");
    fs.mkdirSync(bin);
    const shim = path.join(bin, "tool");
    fs.writeFileSync(shim, `#!/bin/sh\nexec bun "${pkg.launcher}" "$@"\n`, { mode: 0o755 });
    const script = fs.readFileSync(pkg.launcher);
    for (const run of ["first", "second"]) {
      const result = spawnSync(shim, [], { cwd: pkg.cwd, env: userEnvironment(pkg), encoding: "utf8" });
      assert.equal(result.status, 0, `the ${run} run failed: ${result.error || ""}${result.stderr}`);
      assert.match(result.stdout, /^OWN=mine$/m, `the ${run} run reached the binary`);
      assert.ok(fs.readFileSync(pkg.launcher).equals(script), `the launcher is still the launcher after the ${run} run`);
    }
  } finally {
    fs.rmSync(pkg.dir, { recursive: true, force: true });
  }
});

// ─────────────────────────────────── pnpm ───────────────────────────────────

const { PNPM_MARK, pnpmScriptTarget, pnpmScript, pnpmCommandDirs, inPnpmStore, retargetPnpm } = launcher;
const forward = (p) => p.split("\\").join("/");

// Scripts shaped as pnpm writes them with @zkochan/cmd-shim: the sh script,
// with the marker line of pnpm 11 or without it as pnpm 9 and 10 write it,
// and the .cmd and .ps1 beside it on Windows. `rel` is the launcher's path
// from the script's directory, with forward slashes.
function pnpmSh(rel, { marker = null, nodePath = null } = {}) {
  return [
    "#!/bin/sh",
    'basedir=$(dirname "$(echo "$0" | sed -e \'s,\\\\,/,g\')")',
    "",
    "case `uname` in",
    '    *CYGWIN*) basedir=`cygpath -w "$basedir"`;;',
    "esac",
    "",
    ...(nodePath ? ['if [ -z "$NODE_PATH" ]; then', `  export NODE_PATH="${nodePath}"`, "else", `  export NODE_PATH="${nodePath}:$NODE_PATH"`, "fi"] : []),
    'if [ -x "$basedir/bun" ]; then',
    `  exec "$basedir/bun"  "$basedir/${rel}" "$@"`,
    "else",
    `  exec bun  "$basedir/${rel}" "$@"`,
    "fi",
    ...(marker ? [`# cmd-shim-target=${marker}`] : []),
    "",
  ].join("\n");
}
function pnpmCmd(rel, nodePath = null) {
  const win = rel.split("/").join("\\");
  return [
    "@SETLOCAL",
    ...(nodePath ? ["@IF NOT DEFINED NODE_PATH (", `  @SET "NODE_PATH=${nodePath}"`, ") ELSE (", `  @SET "NODE_PATH=${nodePath};%NODE_PATH%"`, ")"] : []),
    '@IF EXIST "%~dp0\\bun.exe" (',
    `  "%~dp0\\bun.exe"  "%~dp0\\${win}" %*`,
    ") ELSE (",
    "  @SET PATHEXT=%PATHEXT:;.JS;=;%",
    `  bun  "%~dp0\\${win}" %*`,
    ")",
    "",
  ].join("\r\n");
}
function pnpmPs1(rel, nodePath = null) {
  return [
    "#!/usr/bin/env pwsh",
    "$basedir=Split-Path $MyInvocation.MyCommand.Definition -Parent",
    ...(nodePath ? [`$new_node_path="${nodePath}"`] : []),
    "$ret=0",
    'if (Test-Path "$basedir/bun$exe") {',
    `  & "$basedir/bun$exe"  "$basedir/${rel}" $args`,
    "} else {",
    `  & "bun$exe"  "$basedir/${rel}" $args`,
    "}",
    "exit $ret",
    "",
  ].join("\n");
}

// A global install as pnpm lays it out, with the package in pnpm's store:
//   pnpm 11  <PNPM_HOME>/bin/<command>, with the marker line;
//            <PNPM_HOME>/global/v11/<id>/node_modules/pkg → the global
//            virtual store, <store>/v11/links/@/pkg/1.0.0/<hash>/node_modules/pkg
//   pnpm 10  <PNPM_HOME>/<command>, without it, and NODE_PATH;
//            <PNPM_HOME>/global/5/node_modules/pkg →
//            <PNPM_HOME>/global/5/.pnpm/pkg@1.0.0/node_modules/pkg
// The platform package is the package's neighbour in the store, as pnpm puts
// a package's dependencies. Commands: tool, and tool-alias for the same binary.
// `asGiven`: keep the temp directory as os.tmpdir() names it, which on
// GitHub's Windows runners is in 8.3 short names (C:\Users\RUNNER~1\…), as
// a pnpm install under such a TEMP is.
function pnpmInstall({ layout = "11", runtime = "bun", asGiven = false } = {}) {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-"));
  const dir = asGiven ? made : fs.realpathSync.native(made);
  const key = `${process.platform === "android" ? "linux" : process.platform}-${process.arch}`;
  const home = path.join(dir, "pnpm-home");
  const store =
    layout === "11"
      ? path.join(dir, "store", "v11", "links", "@", "pkg", "1.0.0", "h", "node_modules")
      : path.join(home, "global", "5", ".pnpm", "pkg@1.0.0", "node_modules");
  const root = path.join(store, "pkg");
  const platform = path.join(store, `pkg-${key}`);
  fs.mkdirSync(path.join(root, "rustify"), { recursive: true });
  fs.mkdirSync(path.join(platform, "bin"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
    name: "pkg",
    version: "1.0.0",
    optionalDependencies: { [`pkg-${key}`]: `npm:pkg@1.0.0-${key}` },
    rustify: { bins: { tool: "tool", "tool-alias": "tool" }, rootEnv: "PKG_ROOT" },
  }));
  fs.writeFileSync(path.join(root, "rustify", "package.json"), JSON.stringify({ type: "commonjs" }));
  const template = fs.readFileSync(new URL("../../templates/npm/launcher.cjs", import.meta.url), "utf8").replace("__RUNTIME__", runtime);
  for (const command of ["tool", "tool-alias"]) fs.writeFileSync(path.join(root, "rustify", command), template, { mode: 0o755 });
  fs.writeFileSync(path.join(platform, "package.json"), JSON.stringify({ name: "pkg", version: `1.0.0-${key}` }));
  const standIn = path.join(platform, "bin", isWindows ? "tool.exe" : "tool");
  if (isWindows) {
    try {
      fs.linkSync(process.execPath, standIn);
    } catch {
      fs.copyFileSync(process.execPath, standIn);
    }
  } else {
    fs.writeFileSync(standIn, "#!/bin/bash\nexec /usr/bin/env\n", { mode: 0o755 });
  }
  // The path pnpm installed the package by, and where its scripts are.
  const global = path.join(home, "global", layout === "11" ? path.join("v11", "id") : "5", "node_modules");
  fs.mkdirSync(global, { recursive: true });
  fs.symlinkSync(root, path.join(global, "pkg"), "junction");
  const bin = layout === "11" ? path.join(home, "bin") : home;
  fs.mkdirSync(bin, { recursive: true });
  const nodePath = layout === "11" ? null : isWindows ? "C:\\np\\one;C:\\np\\two" : "/np/one:/np/two";
  const shims = {};
  for (const command of ["tool", "tool-alias"]) {
    const target = path.join(global, "pkg", "rustify", command);
    const rel = forward(path.relative(bin, target));
    const shim = path.join(bin, command);
    fs.writeFileSync(shim, pnpmSh(rel, { marker: layout === "11" ? forward(target) : null, nodePath: nodePath && forward(nodePath) }), { mode: 0o755 });
    fs.writeFileSync(`${shim}.cmd`, pnpmCmd(rel, nodePath));
    fs.writeFileSync(`${shim}.ps1`, pnpmPs1(rel, nodePath));
    shims[command] = shim;
  }
  // Another package's command, in the same directory.
  fs.writeFileSync(path.join(bin, "other"), pnpmSh("../elsewhere/other/cli.js", { marker: forward(path.join(home, "elsewhere", "other", "cli.js")) }), { mode: 0o755 });
  const printer = path.join(dir, "print-env.cjs");
  fs.writeFileSync(printer, 'process.stdout.write(Object.entries(process.env).map(([k, v]) => `${k}=${v}\\n`).join(""));\n');
  const userHome = path.join(dir, "home");
  const cwd = path.join(dir, "work");
  fs.mkdirSync(userHome);
  fs.mkdirSync(cwd);
  return { dir, home, bin, root, platform, standIn, shims, printer, cwd, storeTop: path.dirname(store), launcher: path.join(root, "rustify", "tool"), nodePath };
}

// Every file under `dir`, with its content, to show that nothing was written.
function snapshot(dir) {
  const files = {};
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else files[path.relative(dir, p)] = fs.readFileSync(p).toString("base64");
    }
  };
  walk(dir);
  return files;
}

// pnpm 12's sh script: the path in single quotes after "$basedir_abs" (or
// "$basedir_win"), and in a project a marker relative to the script.
function pnpm12Sh(rel, marker) {
  return [
    "#!/bin/sh",
    'basedir_abs=$(CDPATH= cd -P -- "$basedir" && pwd -P) || exit $?',
    "if [ -z \"$NODE_PATH\" ]; then",
    `  export NODE_PATH="$basedir_abs"/'../.pnpm/node_modules'`,
    "fi",
    'if [ -n "$exe" ] && [ -x "$basedir/bun.exe" ]; then',
    `  exec "$basedir/bun.exe"  "$basedir_win"/'${rel}' "$@"`,
    "else",
    `  exec bun  "$basedir_abs"/'${rel}' "$@"`,
    "fi",
    `# cmd-shim-target=${marker}`,
    "",
  ].join("\n");
}

test("pnpm's scripts are recognised by the file they start: the marker (pnpm 11 on, absolute or relative), the exec lines (pnpm 9, 10, 12), the .cmd and the .ps1", () => {
  const bin = path.resolve("/pnpm-home/bin");
  const marked = path.resolve("/pnpm-home/global/v11/id/node_modules/pkg/rustify/tool");
  assert.equal(pnpmScriptTarget(pnpmSh("../global/v11/id/node_modules/pkg/rustify/tool", { marker: forward(marked) }), bin, "sh"), marked);
  assert.equal(pnpmScriptTarget(pnpmSh("global/5/node_modules/pkg/rustify/tool", { nodePath: "/a" }), path.resolve("/pnpm-home"), "sh"), path.resolve("/pnpm-home/global/5/node_modules/pkg/rustify/tool"));
  const project = path.resolve("/proj/node_modules/.bin");
  const inProject = path.resolve("/proj/node_modules/.pnpm/pkg@1.0.0/node_modules/pkg/rustify/tool");
  const rel = "../.pnpm/pkg@1.0.0/node_modules/pkg/rustify/tool";
  assert.equal(pnpmScriptTarget(pnpm12Sh(rel, rel), project, "sh"), inProject, "pnpm 12: a marker relative to the script");
  assert.equal(pnpmScriptTarget(pnpm12Sh(rel, rel).replace(/# cmd-shim-target=.*\n/, ""), project, "sh"), inProject, "pnpm 12 without its marker");
  assert.equal(pnpmScriptTarget(pnpmSh(rel).split("\n").join("\r\n"), project, "sh"), inProject, "with Windows line ends");
  assert.equal(pnpmScriptTarget(pnpmCmd(rel), project, "cmd"), inProject);
  assert.equal(pnpmScriptTarget(pnpmPs1(rel), project, "ps1"), inProject);
  // Not pnpm's, or not any more:
  assert.equal(pnpmScriptTarget("#!/bin/bash\nexec bun \"$basedir/x\" \"$@\"\n", bin, "sh"), null, "not an sh script");
  assert.equal(pnpmScriptTarget(pnpmSh("a").replace('"$basedir/a" "$@"\nelse', '"$basedir/b" "$@"\nelse'), bin, "sh"), null, "exec lines that start two files");
  assert.equal(pnpmScriptTarget(`#!/bin/sh\n# ${PNPM_MARK}/x\nexec '/x' "$@"\n`, bin, "sh"), null, "rewritten already");
  assert.equal(pnpmScriptTarget(pnpmScript("cmd", { binary: "C:\\t.exe", rootName: "R", root: "C:\\r", launcher: "C:\\l" }), bin, "cmd"), null, "a .cmd rewritten already");
  assert.equal(pnpmScriptTarget("#!/bin/sh\necho hello\n", bin, "sh"), null, "starts nothing");
  assert.equal(pnpmScriptTarget("@ECHO off\r\nnode cli.js %*\r\n", bin, "cmd"), null, "a .cmd that names no file");
  assert.equal(pnpmScriptTarget(Buffer.from([0x7f, 0x45, 0x4c, 0x46]).toString(), bin, "sh"), null, "a binary");
});

test("the rewritten scripts start the binary with the root variable set, quoted for each shell, without pnpm's marker", () => {
  const parts = { binary: "/s/it's/tool", rootName: "PKG_ROOT", root: "/s/it's", launcher: "/s/l" };
  const sh = pnpmScript("sh", parts);
  assert.match(sh, /^#!\/bin\/sh\n/);
  assert.ok(sh.includes(`PKG_ROOT='/s/it'\\''s'\nexport PKG_ROOT\nexec '/s/it'\\''s/tool' "$@"\n`), sh);
  assert.ok(sh.includes(`# ${PNPM_MARK}/s/l\n`));
  assert.ok(!sh.includes("cmd-shim-target"), "pnpm's own marker goes, so that pnpm writes its script again on the next install");
  assert.ok(!sh.includes("NODE_PATH"), "pnpm's NODE_PATH is not kept");
  const cmd = pnpmScript("cmd", { ...parts, binary: "C:\\100%\\tool.exe", root: "C:\\100%" });
  assert.ok(cmd.includes('SET "PKG_ROOT=C:\\100%%"\r\n"C:\\100%%\\tool.exe" %*\r\n'), cmd);
  assert.ok(cmd.startsWith("@ECHO off\r\nSETLOCAL\r\n"));
  const ps1 = pnpmScript("ps1", parts);
  assert.ok(ps1.includes("    & '/s/it''s/tool' $args\n"), ps1);
  assert.ok(ps1.includes("[Environment]::SetEnvironmentVariable('PKG_ROOT', '/s/it''s')"));
  assert.ok(ps1.includes("[Environment]::SetEnvironmentVariable('PKG_ROOT', $rustify_before)"), "and put back afterwards");
});

test("pnpm's store is recognised by its layout, and nothing else is taken for it", () => {
  assert.ok(inPnpmStore("/p/node_modules/.pnpm/pkg@1.0.0/node_modules/pkg"));
  assert.ok(inPnpmStore("/h/.local/share/pnpm/global/5/.pnpm/pkg@1.0.0/node_modules/pkg"));
  assert.ok(inPnpmStore("C:\\Users\\me\\AppData\\Local\\pnpm\\store\\v11\\links\\@\\pkg\\1.0.0\\h\\node_modules\\pkg"));
  assert.ok(!inPnpmStore("/usr/lib/node_modules/pkg"));
  assert.ok(!inPnpmStore("/home/me/.bun/install/global/node_modules/pkg"));
  assert.ok(!inPnpmStore("C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\pkg"));
});

test("pnpm's scripts are looked for in PNPM_HOME/bin, PNPM_HOME, PATH and the working directory's node_modules/.bin, each once", () => {
  const ph = path.resolve("/ph");
  const env = { PNPM_HOME: ph, PATH: [path.resolve("/a"), "relative", ph, path.resolve("/a")].join(path.delimiter) };
  assert.deepEqual(pnpmCommandDirs(env, isWindows), [path.join(ph, "bin"), ph, path.resolve("/a"), path.join(process.cwd(), "node_modules", ".bin")]);
  if (isWindows) {
    assert.deepEqual(pnpmCommandDirs({ Path: "C:\\x;c:\\X", pnpm_home: "C:\\ph" }, true).slice(0, 3), ["C:\\ph\\bin", "C:\\ph", "C:\\x"], "names in any letters, paths in any letters once");
  }
});

for (const layout of ["11", "10"]) {
  test(`pnpm ${layout}: its scripts that start this launcher are pointed at the binary; another package's and an alias's stay; nothing in pnpm's store is written`, () => {
    // windows: the .cmd and .ps1 are rewritten too (the logic runs on every system).
    for (const windows of [false, true]) {
      const p = pnpmInstall({ layout });
      try {
        const store = snapshot(p.storeTop);
        const before = Object.fromEntries(fs.readdirSync(p.bin).filter((f) => !fs.statSync(path.join(p.bin, f)).isDirectory()).map((f) => [f, fs.readFileSync(path.join(p.bin, f), "utf8")]));
        const call = () =>
          retargetPnpm({
            dirs: [path.join(p.dir, "nowhere"), p.bin],
            binDir: path.join(p.root, "rustify"),
            bins: { tool: "tool", "tool-alias": "tool" },
            self: fs.realpathSync(p.launcher),
            binaryFor: () => p.standIn,
            rootName: "PKG_ROOT",
            root: p.root,
            windows,
          });
        assert.equal(call(), true, "the running launcher's command is pnpm's");
        const sh = fs.readFileSync(p.shims.tool, "utf8");
        assert.ok(sh.includes(`exec '${forward(p.standIn)}' "$@"`), sh);
        assert.ok(sh.includes(`PKG_ROOT='${p.root}'`));
        assert.ok(sh.includes(`# ${PNPM_MARK}${forward(fs.realpathSync(p.launcher))}\n`));
        assert.ok(!sh.includes("cmd-shim-target") && !sh.includes("exec bun") && !sh.includes('"$basedir/bun"'));
        assert.equal((fs.statSync(p.shims.tool).mode & 0o111) !== 0 || isWindows, true, "the script stays executable");
        assert.ok(!sh.includes("NODE_PATH"), "pnpm's NODE_PATH is not kept");
        const cmd = fs.readFileSync(`${p.shims.tool}.cmd`, "utf8");
        const ps1 = fs.readFileSync(`${p.shims.tool}.ps1`, "utf8");
        if (windows) {
          assert.ok(cmd.includes(`"${p.standIn}" %*`), cmd);
          assert.ok(ps1.includes(`& '${p.standIn}' $args`), ps1);
          assert.ok(!cmd.includes("NODE_PATH") && !ps1.includes("NODE_PATH"));
        } else {
          assert.equal(cmd, before["tool.cmd"], "a .cmd is only rewritten on Windows");
          assert.equal(ps1, before["tool.ps1"]);
        }
        for (const file of ["tool-alias", "tool-alias.cmd", "tool-alias.ps1", "other"]) {
          assert.equal(fs.readFileSync(path.join(p.bin, file), "utf8"), before[file], `${file} is left as pnpm wrote it`);
        }
        assert.deepEqual(snapshot(p.storeTop), store, "pnpm's store is as it was");
        const after = fs.readdirSync(p.bin).filter((f) => !fs.statSync(path.join(p.bin, f)).isDirectory()).sort();
        assert.deepEqual(after, Object.keys(before).sort(), "no other file in pnpm's directory");
        // Again: nothing more to do, and still pnpm's command.
        const rewritten = [sh, cmd, ps1];
        assert.equal(call(), true);
        assert.deepEqual([p.shims.tool, `${p.shims.tool}.cmd`, `${p.shims.tool}.ps1`].map((f) => fs.readFileSync(f, "utf8")), rewritten);
      } finally {
        fs.rmSync(p.dir, { recursive: true, force: true });
      }
    }
  });
}

test("on Windows a .cmd of pnpm's that starts this launcher is rewritten on its own, without an sh script beside it", () => {
  const p = pnpmInstall();
  try {
    for (const command of ["tool", "tool-alias", "other"]) fs.rmSync(path.join(p.bin, command), { force: true });
    const found = retargetPnpm({ dirs: [p.bin], binDir: path.join(p.root, "rustify"), bins: { tool: "tool" }, self: fs.realpathSync(p.launcher), binaryFor: () => p.standIn, rootName: "PKG_ROOT", root: p.root, windows: true });
    assert.equal(found, true);
    assert.ok(fs.readFileSync(`${p.shims.tool}.cmd`, "utf8").includes(`"${p.standIn}" %*`));
    assert.ok(fs.readFileSync(`${p.shims.tool}.ps1`, "utf8").includes(`& '${p.standIn}' $args`));
    assert.ok(!fs.existsSync(p.shims.tool), "and no sh script is made up");
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a launcher pnpm's scripts do not start is not pnpm's command; an alias's script makes it pnpm's but is not rewritten", () => {
  const p = pnpmInstall();
  try {
    const args = { dirs: [p.bin], binDir: path.join(p.root, "rustify"), bins: { tool: "tool", "tool-alias": "tool" }, binaryFor: () => p.standIn, rootName: "PKG_ROOT", root: p.root, windows: isWindows };
    assert.equal(retargetPnpm({ ...args, dirs: [path.join(p.dir, "work")], self: fs.realpathSync(p.launcher) }), false, "no script of pnpm's in sight");
    const tool = fs.readFileSync(p.shims.tool, "utf8");
    assert.equal(retargetPnpm({ ...args, rootName: "NOT A NAME", self: fs.realpathSync(p.launcher) }), true);
    assert.equal(fs.readFileSync(p.shims.tool, "utf8"), tool, "a root variable no shell can set leaves the script as it is");
    fs.rmSync(p.shims.tool);
    const alias = fs.readFileSync(p.shims["tool-alias"], "utf8");
    assert.equal(retargetPnpm({ ...args, self: fs.realpathSync(path.join(p.root, "rustify", "tool-alias")) }), true);
    assert.equal(fs.readFileSync(p.shims["tool-alias"], "utf8"), alias, "a script cannot start the binary under another name");
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

// The whole way, under bun: pnpm's sh script starts the launcher, which
// points the script at the binary and starts it; the next run starts the
// binary from the script alone.
test("under pnpm on Linux and macOS, the first run points pnpm's script at the binary; the next starts it without bun; pnpm's store stays as it was", { skip: BUN || (isWindows && "Windows: see the next test") }, () => {
  for (const layout of ["11", "10"]) {
    const p = pnpmInstall({ layout });
    try {
      const store = snapshot(p.storeTop);
      const env = userEnvironment({ home: path.join(p.dir, "home") }, { PATH: `${p.bin}:${process.env.PATH}` });
      for (const run of ["first", "second"]) {
        const result = spawnSync(p.shims.tool, [], { cwd: p.cwd, env, encoding: "utf8" });
        assert.equal(result.status, 0, `pnpm ${layout}, ${run} run: ${result.error || ""}${result.stderr}`);
        assert.match(result.stdout, /^OWN=mine$/m, `the ${run} run reached the binary`);
        assert.equal(fullPath(/^PKG_ROOT=(.*)$/m.exec(result.stdout)?.[1]), fs.realpathSync(p.root), "and told it where the package is");
        const script = fs.readFileSync(p.shims.tool, "utf8");
        assert.ok(script.includes(`exec '${p.standIn}' "$@"`) && !script.includes("exec bun"), `after the ${run} run, pnpm's script starts the binary itself`);
      }
      const alias = spawnSync(p.shims["tool-alias"], [], { cwd: p.cwd, env, encoding: "utf8" });
      assert.equal(alias.status, 0, `${alias.error || ""}${alias.stderr}`);
      assert.match(alias.stdout, /^OWN=mine$/m, "an alias still works, through the launcher");
      assert.deepEqual(snapshot(p.storeTop), store, "pnpm's store is as it was");
    } finally {
      fs.rmSync(p.dir, { recursive: true, force: true });
    }
  }
});

test("under pnpm on Windows, the first run points pnpm's .cmd at the binary, also from a TEMP in short names; the next starts it without bun; pnpm's store gets no copy", { skip: BUN || (!isWindows && "Windows only") }, () => {
  const p = pnpmInstall({ layout: "11", asGiven: true });
  // The binary a rewritten script starts, by its real path.
  const started = (text, pattern) => {
    const named = pattern.exec(text)?.[1];
    return named && fs.realpathSync.native(named) === fs.realpathSync.native(p.standIn);
  };
  try {
    const store = snapshot(p.storeTop);
    const base = userEnvironment({ home: path.join(p.dir, "home") });
    const pathKey = Object.keys(base).find((k) => k.toUpperCase() === "PATH") || "Path";
    const env = { ...base, [pathKey]: `${p.bin};${base[pathKey] || ""}` };
    for (const run of ["first", "second"]) {
      const result = spawnSync(`"${p.shims.tool}.cmd"`, [`"${p.printer}"`], { cwd: p.cwd, env, encoding: "utf8", shell: true });
      assert.equal(result.status, 0, `the ${run} run: ${result.error || ""}${result.stderr}`);
      assert.match(result.stdout, /^OWN=mine\r?$/m, `the ${run} run reached the binary`);
      assert.equal(fullPath(/^PKG_ROOT=(.*?)\r?$/m.exec(result.stdout)?.[1]), fs.realpathSync.native(p.root));
      const cmd = fs.readFileSync(`${p.shims.tool}.cmd`, "utf8");
      assert.ok(started(cmd, /^"(.+)" %\*\r?$/m) && !/bun\.exe"|^\s*bun\s/im.test(cmd), `after the ${run} run, pnpm's .cmd starts the binary itself:\n${cmd}`);
    }
    assert.ok(started(fs.readFileSync(`${p.shims.tool}.ps1`, "utf8"), /^ {4}& '(.+)' \$args$/m), "and so does its .ps1");
    assert.ok(started(fs.readFileSync(p.shims.tool, "utf8"), /^exec '(.+)' "\$@"$/m), "and its sh script");
    assert.deepEqual(snapshot(p.storeTop), store, "no copy of the binary in pnpm's store, nothing changed there");
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

// Under node the same read is made: /proc/self/environ on Linux; on macOS and
// Windows there is no bun:ffi, and process.env, which under node holds no
// .env file, takes its place.
test("under node, the binary gets the user's environment, which holds no .env file; on Linux as it was started", () => {
  const pkg = installed("node");
  try {
    const drop = path.join(pkg.dir, "drop.cjs");
    fs.writeFileSync(drop, "delete process.env.DROP_ME;\n");
    const env = userEnvironment(pkg, { RUSTIFY_NO_LINK: "1", DROP_ME: "exported", NODE_OPTIONS: `--require ${JSON.stringify(drop)}` });
    const seen = runLauncher(pkg, { runtime: process.execPath, env });
    assertUserEnvironment(seen, pkg);
    if (process.platform === "linux") assert.equal(seen.DROP_ME, "exported", "what a --require preload deleted is passed on, as under bun");
    else assert.equal(seen.DROP_ME, undefined, "process.env, without what the preload deleted");
  } finally {
    fs.rmSync(pkg.dir, { recursive: true, force: true });
  }
});
