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
// `under`: a directory of that name between the temp directory and the
// install, for a path with a name outside ASCII in it; `top` is what to
// remove afterwards.
function installed(runtime, { exact = false, link = !isWindows, under = null } = {}) {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-"));
  const dir = under ? path.join(top, under) : top;
  fs.mkdirSync(dir, { recursive: true });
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
  return { top, dir, root: fs.realpathSync.native(root), cwd, home, launcher: path.join(root, "rustify", "tool"), printer, standIn };
}

const DOTENV_NAMES = ["FROM_DOTENV", "FROM_LOCAL", "FROM_PRODUCTION", "FROM_DEVELOPMENT", "NODE_ENV"];

// The user's environment: this one without anything that would change what
// bun or node does, a home directory of its own, and the variables under test.
function userEnvironment(pkg, extra = {}) {
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(BUN_|NODE_|npm_|XDG_)/i.test(name) || [...DOTENV_NAMES, "SHARED", "EMPTY", "EQ", "OWN", "PKG_ROOT", "RUSTIFY_NO_LINK", "RUSTIFY_CACHE_DIR"].includes(name.toUpperCase())) continue;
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

// A script in `dir` that ends with exit code 7: for the Windows stand-in
// binary, which is node, to show that a command's exit code comes through.
// (A file, not `-e "process.exit(7)"`: pnpm's own .cmd has %* inside
// parentheses, which an argument with one would end.)
function exitsWith7(dir) {
  const file = path.join(dir, "exit-7.cjs");
  fs.writeFileSync(file, "process.exit(7);\n");
  return file;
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
    if (!isWindows) {
      assert.ok(fs.readFileSync(pkg.launcher).equals(fs.readFileSync(pkg.standIn)), "the launcher was replaced by the binary");
      assert.ok(!fs.existsSync(path.join(pkg.home, ".cache")), "and no commands directory was made: bun and npm need none there");
    } else {
      // No shim of a package manager's starts this launcher, so it stays in
      // the way; the copy it starts is in the commands directory all the same.
      const { dir } = commandsDir(pkg.root, PKG, { USERPROFILE: pkg.home }, true);
      assert.ok(fs.existsSync(path.join(dir, "tool.exe")), "the native copy is in the commands directory");
      assert.equal(fullPath(fs.readFileSync(path.join(dir, RECORD), "utf8")), pkg.root, "with the record of the package");
      assert.ok(!fs.existsSync(path.join(pkg.root, "rustify", "tool.exe")), "and none is beside the launcher");
    }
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

const { PNPM_MARK, scriptMark, pnpmScriptTarget, pnpmScript, pnpmCommandDirs, inPnpmStore, retargetPnpm } = launcher;
// How a rewritten .cmd and a rewritten .ps1 name `file`, from the directory
// `dir` of the script: by a path from there (both are on one drive here).
const cmdAt = (dir, file) => `%~dp0${path.relative(dir, file)}`;
const ps1At = (dir, file) => `[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '${path.relative(dir, file)}'))`;
const { CACHE_ENV, RECORD, cacheRoot, commandsDir, readsRecord, ensureCommands, commandsInUse, sweepCommands, bunxPath, bunShim, retargetNpmTo } = launcher;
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
    // It also says which file was started: for a script, the path the system was given.
    fs.writeFileSync(standIn, '#!/bin/bash\necho "STARTED=$0"\nexec /usr/bin/env\n', { mode: 0o755 });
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
  return { dir, home, bin, root, platform, standIn, shims, printer, cwd, userHome, storeTop: path.dirname(store), launcher: path.join(root, "rustify", "tool"), nodePath };
}

const PKG = { name: "pkg", version: "1.0.0" };
const BINS = { tool: "tool", "tool-alias": "tool" };

// The commands directory of the install `p`, for a user whose home directory
// is p.userHome, made as the launcher makes it. `windows`: with Windows' file
// names, and copies in place of links to the package's file.
function commandsOf(p, windows = isWindows) {
  const where = commandsDir(p.root, PKG, { HOME: p.userHome }, isWindows);
  const files = ensureCommands({ ...where, root: p.root, bins: BINS, commands: Object.keys(BINS), sourceOf: () => p.standIn, windows });
  return { where, files };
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

test("a rewritten script is a short cut to the binary, with the root variable set and quoted for each shell, in front of the package manager's own script, without pnpm's marker", () => {
  const parts = { binary: "/s/it's/tool", rootName: "PKG_ROOT", root: "/s/it's", launcher: "/s/l" };
  const own = pnpmSh("../x/rustify/tool", { marker: "/s/l", nodePath: "/np" });
  const sh = pnpmScript("sh", { ...parts, original: own });
  // The short cut: only where the file can be started, and before anything of pnpm's.
  const shortCut = `if [ -x '/s/it'\\''s/tool' ]; then\n  PKG_ROOT='/s/it'\\''s'\n  export PKG_ROOT\n  exec '/s/it'\\''s/tool' "$@"\nfi\n`;
  assert.match(sh, /^#!\/bin\/sh\n# pnpm's command, with a short cut in front/);
  assert.ok(sh.includes(`# ${PNPM_MARK}/s/l\n${shortCut}`), sh);
  // Then pnpm's script as it was, but for its #! line and its marker.
  const rest = own.replace("#!/bin/sh\n", "").replace("# cmd-shim-target=/s/l\n", "");
  assert.ok(rest.includes("NODE_PATH") && rest.includes('exec bun  "$basedir/../x/rustify/tool" "$@"'));
  assert.ok(sh.endsWith(shortCut + rest), sh);
  assert.ok(!sh.includes("cmd-shim-target"), "pnpm's own marker goes, so that pnpm writes its script again on the next install");
  assert.ok(sh.indexOf("NODE_PATH") > sh.indexOf(shortCut), "the binary is started before pnpm's NODE_PATH is set");

  const ownCmd = pnpmCmd("../x/rustify/tool", "C:\\np");
  const cmd = pnpmScript("cmd", { ...parts, binary: "C:\\100%\\tool.exe", root: "C:\\100%", original: ownCmd });
  // cmd.exe opens a batch file anew for every command, at the place it had
  // reached. The one that started the launcher is in the middle of pnpm's
  // script, at its end at the latest, and goes on from there in this one:
  // nothing but empty lines up to there, and there the end.
  const first = "@GOTO cut_rustify\r\n";
  const end = Buffer.byteLength(ownCmd);
  assert.ok(cmd.startsWith(first), cmd);
  assert.match(cmd.slice(first.length, end), /^[ \r\n]+$/, "nothing between the first line and where pnpm's script ended");
  assert.ok(cmd.slice(end).startsWith("@EXIT /B %ERRORLEVEL%\r\n:cut_rustify\r\n@REM pnpm's command, with a short cut in front"), cmd.slice(end));
  // The short cut is taken only where the binary is there, and the package too.
  assert.ok(
    cmd.endsWith(
      `@REM ${PNPM_MARK}/s/l\r\n@IF NOT EXIST "C:\\100%%\\tool.exe" GOTO own_rustify\r\n@IF NOT EXIST "C:\\100%%\\package.json" GOTO own_rustify\r\n` +
        `@SETLOCAL\r\n@SET "PKG_ROOT=C:\\100%%"\r\n@"C:\\100%%\\tool.exe" %*\r\n@EXIT /B %ERRORLEVEL%\r\n:own_rustify\r\n${ownCmd}`,
    ),
    cmd,
  );
  // No line of the short cut is echoed or changes the echo setting, and %* is outside any parentheses.
  const front = cmd.slice(0, cmd.indexOf(":own_rustify")).split("\r\n").filter((line) => line.trim() && !line.startsWith(":"));
  assert.ok(front.every((line) => line.startsWith("@")) && !/ECHO/i.test(front.join("")) && !/[()]/.test(front.join("")), front.join("\n"));
  // The end is where the old script's was, to the byte, whatever its length
  // (a path outside ASCII counts by its bytes), and not before the first line's.
  for (const original of ["", "x", "@bun x %*\r\n", `${ownCmd} `, ownCmd.replace("np", "ñþ→")]) {
    const text = Buffer.from(pnpmScript("cmd", { ...parts, original }));
    const at = Math.max(Buffer.byteLength(original), first.length);
    assert.equal(text.subarray(at, at + 23).toString(), "@EXIT /B %ERRORLEVEL%\r\n", JSON.stringify(original.slice(0, 20)));
    assert.match(text.subarray(first.length, at).toString(), /^[ \r\n]*$/);
  }

  const ownPs1 = pnpmPs1("../x/rustify/tool", "/np");
  const ps1 = pnpmScript("ps1", { ...parts, original: ownPs1 });
  assert.match(ps1, /^#!\/usr\/bin\/env pwsh\n# pnpm's command/);
  assert.ok(
    ps1.includes(
      `# ${PNPM_MARK}/s/l\n$rustify_binary = '/s/it''s/tool'\n$rustify_root = '/s/it''s'\n` +
        "if ((Test-Path -LiteralPath $rustify_binary -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $rustify_root 'package.json') -PathType Leaf)) {\n",
    ),
    ps1,
  );
  assert.ok(ps1.includes("      & $rustify_binary $args\n") && ps1.includes("      $input | & $rustify_binary $args\n"));
  assert.ok(ps1.includes("  [Environment]::SetEnvironmentVariable('PKG_ROOT', $rustify_root)\n"));
  assert.ok(ps1.includes("    [Environment]::SetEnvironmentVariable('PKG_ROOT', $rustify_before)\n"), "and put back afterwards");
  assert.ok(ps1.endsWith(`  exit $rustify_ret\n}\n${ownPs1.replace("#!/usr/bin/env pwsh\n", "")}`), ps1);

  // Written by the launcher, a .cmd and a .ps1 name the binary and the
  // package from the script's own directory, as the package managers' own
  // scripts do: neither is read as UTF-8, and a path in full below a
  // directory named outside ASCII would be another path to them. The sh
  // script, which is read as it is written, keeps the path in full.
  const dir = path.resolve("/users/王 100%/npm");
  const placed = { ...parts, binary: path.resolve("/users/王 100%/.cache/pkg/bin/1.0.0/commands-0123456789ab/tool.exe"), root: path.join(dir, "node_modules", "pkg"), launcher: path.join(dir, "node_modules", "pkg", "rustify", "tool"), scriptDir: dir };
  const [toBinary, toRoot] = [path.join("..", ".cache", "pkg", "bin", "1.0.0", "commands-0123456789ab", "tool.exe"), path.join("node_modules", "pkg")];
  const placedCmd = pnpmScript("cmd", { ...placed, original: ownCmd });
  const doubled = (text) => text.split("%").join("%%");
  // First from the script's directory; then, where that finds no binary or no
  // package (a script reached through a link), by the path in full; then pnpm's own.
  assert.ok(
    placedCmd.includes(
      `@IF NOT EXIST "%~dp0${toBinary}" GOTO full_rustify\r\n@IF NOT EXIST "%~dp0${toRoot}\\package.json" GOTO full_rustify\r\n@SETLOCAL\r\n@SET "PKG_ROOT=%~dp0${toRoot}"\r\n@"%~dp0${toBinary}" %*\r\n@EXIT /B %ERRORLEVEL%\r\n` +
        `:full_rustify\r\n@IF NOT EXIST "${doubled(placed.binary)}" GOTO own_rustify\r\n@IF NOT EXIST "${doubled(placed.root)}\\package.json" GOTO own_rustify\r\n@SETLOCAL\r\n@SET "PKG_ROOT=${doubled(placed.root)}"\r\n@"${doubled(placed.binary)}" %*\r\n@EXIT /B %ERRORLEVEL%\r\n:own_rustify\r\n${ownCmd}`,
    ),
    placedCmd,
  );
  const placedPs1 = pnpmScript("ps1", { ...placed, original: ownPs1 });
  const found = "(Test-Path -LiteralPath $rustify_binary -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $rustify_root 'package.json') -PathType Leaf)";
  assert.ok(
    placedPs1.includes(
      `$rustify_binary = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '${toBinary}'))\n$rustify_root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '${toRoot}'))\n` +
        `if (-not (${found})) {\n  $rustify_binary = '${placed.binary}'\n  $rustify_root = '${placed.root}'\n}\nif (${found}) {\n`,
    ),
    placedPs1,
  );
  // The first way is ASCII whatever the directories above are called, the
  // line the launcher knows its own script by included: it is read the same
  // in every code page.
  const mark = scriptMark(placed.launcher);
  assert.match(mark, /^rustify-launcher=[\x20-\x7e]+\\u\{738b\} 100%[\x20-\x7e]+\/rustify\/tool$/);
  for (const [text, until] of [[placedCmd, ":full_rustify"], [placedPs1, "if (-not"]]) assert.match(text.slice(0, text.indexOf(until)), /^[\x09\x0a\x0d\x20-\x7e]+$/, "ASCII only");
  assert.ok(placedCmd.includes(`@REM ${doubled(mark)}\r\n`) && placedPs1.includes(`# ${mark}\n`));
  assert.ok(pnpmScript("sh", { ...placed, original: own }).includes(`  exec '${forward(placed.binary)}' "$@"\nfi\n`));
  // Where no path leads there from the script (another drive on Windows), the path in full.
  assert.equal(scriptMark("/s/l"), `${PNPM_MARK}/s/l`);

  // npm's scripts on Windows get the same, under npm's name.
  assert.match(pnpmScript("cmd", { ...parts, original: ownCmd, manager: "npm" }), /\r\n:cut_rustify\r\n@REM npm's command, with a short cut in front/);
  // Rewritten scripts are not taken for the package manager's own again.
  for (const [format, text] of [["sh", sh], ["cmd", cmd], ["ps1", ps1]]) assert.equal(pnpmScriptTarget(text, path.resolve("/pnpm-home/bin"), format), null, format);
  // With nothing to go on with, a missing binary is said, not passed over.
  assert.ok(pnpmScript("sh", parts).endsWith(`fi\necho '/s/it'\\''s/tool is missing. Install the package again.' >&2\nexit 127\n`));
  assert.ok(pnpmScript("cmd", parts).endsWith(":own_rustify\r\n@ECHO /s/it's/tool is missing. Install the package again. 1>&2\r\n@EXIT /B 127\r\n"));
  assert.ok(pnpmScript("ps1", parts).endsWith("}\n[Console]::Error.WriteLine('/s/it''s/tool is missing. Install the package again.')\nexit 127\n"));
});

// The short cut works as a shell runs it: the binary where it is there, with
// the root variable; where it is gone, the package manager's own script.
test("the sh short cut starts the binary where it is, and the script below it where it is gone", { skip: isWindows && "an sh script: Linux and macOS" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-"));
  try {
    const binary = path.join(dir, "it's here", "tool");
    fs.mkdirSync(path.dirname(binary));
    fs.writeFileSync(binary, '#!/bin/sh\necho "binary: $0 root=$PKG_ROOT node_path=${NODE_PATH-unset} args=$*"\nexit 7\n', { mode: 0o755 });
    const original = '#!/bin/sh\nexport NODE_PATH=/np\necho "own script: root=${PKG_ROOT-unset} args=$*"\nexit 3\n# cmd-shim-target=/s/l\n';
    const script = path.join(dir, "tool");
    fs.writeFileSync(script, pnpmScript("sh", { binary, rootName: "PKG_ROOT", root: "/r o'ot", launcher: "/s/l", original }), { mode: 0o755 });
    const run = () => spawnSync(script, ["one", "two words"], { encoding: "utf8", env: { PATH: process.env.PATH } });
    let result = run();
    assert.deepEqual([result.status, result.stdout], [7, `binary: ${binary} root=/r o'ot node_path=unset args=one two words\n`], result.stderr);
    // Not executable is as good as gone, and so is gone.
    fs.chmodSync(binary, 0o644);
    result = run();
    assert.deepEqual([result.status, result.stdout], [3, "own script: root=unset args=one two words\n"], result.stderr);
    fs.rmSync(binary);
    result = run();
    assert.deepEqual([result.status, result.stdout], [3, "own script: root=unset args=one two words\n"], result.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
  test(`pnpm ${layout}: its scripts that start a launcher of the package get the short cut to the command's file, one named otherwise than its binary too; another package's stay; nothing in pnpm's store is written`, () => {
    // windows: the .cmd and .ps1 are rewritten too (the logic runs on every system).
    for (const windows of [false, true]) {
      const p = pnpmInstall({ layout });
      try {
        const store = snapshot(p.storeTop);
        const before = Object.fromEntries(fs.readdirSync(p.bin).filter((f) => !fs.statSync(path.join(p.bin, f)).isDirectory()).map((f) => [f, fs.readFileSync(path.join(p.bin, f), "utf8")]));
        const { files } = commandsOf(p, windows);
        const undo = [];
        const call = () =>
          retargetPnpm({
            dirs: [path.join(p.dir, "nowhere"), p.bin],
            binDir: path.join(p.root, "rustify"),
            bins: BINS,
            self: fs.realpathSync(p.launcher),
            binaryFor: (command) => files[command],
            rootName: "PKG_ROOT",
            root: p.root,
            windows,
            undo,
          });
        assert.equal(call(), true, "the running launcher's command is pnpm's");
        const rewritten = [];
        for (const command of ["tool", "tool-alias"]) {
          const file = files[command];
          assert.equal(path.basename(file), windows ? `${command}.exe` : command, "the file is named as the command is");
          const launcherPath = forward(fs.realpathSync(path.join(p.root, "rustify", command)));
          const sh = fs.readFileSync(p.shims[command], "utf8");
          assert.ok(sh.includes(`# ${PNPM_MARK}${launcherPath}\nif [ -x '${forward(file)}' ]; then\n  PKG_ROOT='${p.root}'\n  export PKG_ROOT\n  exec '${forward(file)}' "$@"\nfi\n`), sh);
          assert.ok(sh.endsWith(`fi\n${before[command].replace("#!/bin/sh\n", "").replace(/# cmd-shim-target=.*\n/, "")}`), "pnpm's own script goes on below the short cut");
          assert.ok(!sh.includes("cmd-shim-target"), "without the line pnpm takes a script for up to date by");
          assert.equal((fs.statSync(p.shims[command]).mode & 0o111) !== 0 || isWindows, true, "the script stays executable");
          const cmd = fs.readFileSync(`${p.shims[command]}.cmd`, "utf8");
          const ps1 = fs.readFileSync(`${p.shims[command]}.ps1`, "utf8");
          if (windows) {
            const [fileAt, rootAt] = [cmdAt(p.bin, file), cmdAt(p.bin, p.root)];
            assert.ok(cmd.includes(`@IF NOT EXIST "${fileAt}" GOTO full_rustify\r\n@IF NOT EXIST "${rootAt}\\package.json" GOTO full_rustify\r\n@SETLOCAL\r\n@SET "PKG_ROOT=${rootAt}"\r\n@"${fileAt}" %*\r\n@EXIT /B %ERRORLEVEL%\r\n:full_rustify\r\n`), cmd);
            assert.ok(cmd.includes(`:full_rustify\r\n@IF NOT EXIST "${file}" GOTO own_rustify\r\n@IF NOT EXIST "${p.root}\\package.json" GOTO own_rustify\r\n@SETLOCAL\r\n@SET "PKG_ROOT=${p.root}"\r\n@"${file}" %*\r\n@EXIT /B %ERRORLEVEL%\r\n:own_rustify\r\n`), cmd);
            assert.ok(cmd.endsWith(`:own_rustify\r\n${before[`${command}.cmd`]}`), "pnpm's own .cmd goes on below");
            assert.equal(Buffer.from(cmd).subarray(Buffer.byteLength(before[`${command}.cmd`])).toString().slice(0, 23), "@EXIT /B %ERRORLEVEL%\r\n", "and a cmd.exe that was running pnpm's .cmd finds the end where that script's was");
            assert.ok(ps1.includes(`$rustify_binary = ${ps1At(p.bin, file)}\n$rustify_root = ${ps1At(p.bin, p.root)}\nif (-not (`) && ps1.includes(`)) {\n  $rustify_binary = '${file}'\n  $rustify_root = '${p.root}'\n}\nif ((Test-Path `) && ps1.includes("      & $rustify_binary $args\n"), ps1);
            assert.ok(ps1.endsWith(before[`${command}.ps1`].replace("#!/usr/bin/env pwsh\n", "")));
          } else {
            assert.equal(cmd, before[`${command}.cmd`], "a .cmd is only rewritten on Windows");
            assert.equal(ps1, before[`${command}.ps1`]);
          }
          rewritten.push(sh, cmd, ps1);
        }
        assert.equal(fs.readFileSync(path.join(p.bin, "other"), "utf8"), before.other, "another package's script is left as pnpm wrote it");
        assert.deepEqual(snapshot(p.storeTop), store, "pnpm's store is as it was");
        const names = () => fs.readdirSync(p.bin).filter((f) => !fs.statSync(path.join(p.bin, f)).isDirectory()).sort();
        assert.deepEqual(names(), Object.keys(before).sort(), "no other file in pnpm's directory");
        // Again: nothing more to do, and still pnpm's command.
        const all = ["tool", "tool-alias"].flatMap((command) => [p.shims[command], `${p.shims[command]}.cmd`, `${p.shims[command]}.ps1`]);
        assert.equal(call(), true);
        assert.deepEqual(all.map((f) => fs.readFileSync(f, "utf8")), rewritten);
        // And back: every script as pnpm wrote it, and as executable as it was.
        assert.equal(undo.length, windows ? 6 : 2);
        for (const back of undo.reverse()) back();
        for (const file of Object.keys(before)) assert.equal(fs.readFileSync(path.join(p.bin, file), "utf8"), before[file], `${file} is put back`);
        assert.equal((fs.statSync(p.shims.tool).mode & 0o111) !== 0 || isWindows, true);
        assert.deepEqual(names(), Object.keys(before).sort());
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
    assert.ok(fs.readFileSync(`${p.shims.tool}.cmd`, "utf8").includes(`\r\n@"${cmdAt(p.bin, p.standIn)}" %*\r\n`));
    assert.ok(fs.readFileSync(`${p.shims.tool}.ps1`, "utf8").includes(`$rustify_binary = ${ps1At(p.bin, p.standIn)}\n`));
    assert.ok(!fs.existsSync(p.shims.tool), "and no sh script is made up");
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a launcher pnpm's scripts do not start is not pnpm's command; a command there is no file for makes it pnpm's but keeps its script", () => {
  const p = pnpmInstall();
  try {
    const args = { dirs: [p.bin], binDir: path.join(p.root, "rustify"), bins: BINS, binaryFor: () => p.standIn, rootName: "PKG_ROOT", root: p.root, windows: isWindows };
    assert.equal(retargetPnpm({ ...args, dirs: [path.join(p.dir, "work")], self: fs.realpathSync(p.launcher) }), false, "no script of pnpm's in sight");
    const tool = fs.readFileSync(p.shims.tool, "utf8");
    assert.equal(retargetPnpm({ ...args, rootName: "NOT A NAME", self: fs.realpathSync(p.launcher) }), true);
    assert.equal(fs.readFileSync(p.shims.tool, "utf8"), tool, "a root variable no shell can set leaves the script as it is");
    // What the launcher does without a commands directory, as v4 did: the
    // platform package's binary for the command named as it is, and none for
    // the other, which a script cannot start under its own name.
    const alias = fs.readFileSync(p.shims["tool-alias"], "utf8");
    const v4 = (command) => (BINS[command] === command ? p.standIn : null);
    assert.equal(retargetPnpm({ ...args, binaryFor: v4, self: fs.realpathSync(path.join(p.root, "rustify", "tool-alias")) }), true, "the alias's script makes it pnpm's command");
    assert.equal(fs.readFileSync(p.shims["tool-alias"], "utf8"), alias, "and stays as pnpm wrote it");
    assert.ok(fs.readFileSync(p.shims.tool, "utf8").includes(`  exec '${forward(p.standIn)}' "$@"\nfi\n`), "while the other command's gets its short cut");
    // A file that is not there is not pointed at.
    fs.writeFileSync(p.shims.tool, tool);
    assert.equal(retargetPnpm({ ...args, binaryFor: () => path.join(p.dir, "missing"), self: fs.realpathSync(p.launcher) }), true);
    assert.equal(fs.readFileSync(p.shims.tool, "utf8"), tool);
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

// The whole way, under bun: pnpm's sh script starts the launcher, which
// points the script at the binary and starts it; the next run starts the
// binary from the script alone.
// The file a rewritten script starts first, as the system names it (in small
// letters): a .cmd and a .ps1 name it from their own directory, an sh script
// in full.
function startedBy(script) {
  const text = fs.readFileSync(script, "utf8");
  const here = path.dirname(script);
  let named;
  if (script.endsWith(".cmd")) named = /^@"(.+)" %\*\r?$/m.exec(text)?.[1]?.replace("%~dp0", here + path.sep);
  else if (script.endsWith(".ps1")) named = /^\$rustify_binary = \[IO\.Path\]::GetFullPath\(\(Join-Path \$PSScriptRoot '(.+)'\)\)$/m.exec(text)?.[1];
  else named = /^ {2}exec '(.+)' "\$@"$/m.exec(text)?.[1];
  try {
    return named ? fs.realpathSync.native(path.resolve(here, named)).toLowerCase() : null;
  } catch {
    return `${named} (not there)`;
  }
}
// `env` without the directories of PATH that hold a bun: what runs with it
// runs without a JavaScript runtime in between.
function withoutBun(env) {
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") || "PATH";
  const dirs = String(env[key] || "").split(path.delimiter).filter((dir) => dir && !["bun", "bun.exe", "bun.cmd"].some((file) => fs.existsSync(path.join(dir, file))));
  return { ...env, [key]: dirs.join(path.delimiter) };
}

// What a run of pnpm's command `shim` of the install `p` gave: its exit code,
// what the stand-in binary printed, and which file the system started.
function pnpmRun(p, shim, env) {
  const result = spawnSync(shim, [], { cwd: p.cwd, env, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: `${result.error || ""}${result.stderr}`, started: /^STARTED=(.*)$/m.exec(result.stdout)?.[1] };
}
// The environment of a user of the install `p`, with pnpm's directory in PATH.
const pnpmUser = (p, extra = {}) => userEnvironment({ home: p.userHome }, { PATH: `${p.bin}${path.delimiter}${process.env.PATH}`, ...extra });
const UNIX_PNPM = BUN || (isWindows && "Linux and macOS: the stand-in binary is a script there");

test("under pnpm on Linux and macOS, the first run gives every command a file of its own name in the commands directory and pnpm's scripts the short cut to it; the next run starts it without bun; pnpm's store stays as it was", { skip: UNIX_PNPM }, () => {
  for (const layout of ["11", "10"]) {
    const p = pnpmInstall({ layout });
    try {
      const store = snapshot(p.storeTop);
      const env = pnpmUser(p);
      const { dir } = commandsDir(p.root, PKG, { HOME: p.userHome }, false);
      assert.equal(path.dirname(dir), path.join(p.userHome, ".cache", "pkg", "bin", "1.0.0"));
      assert.match(path.basename(dir), /^commands-[0-9a-f]{12}$/);
      const file = (command) => path.join(dir, command);
      for (const run of ["first", "second"]) {
        const result = pnpmRun(p, p.shims.tool, env);
        assert.equal(result.status, 0, `pnpm ${layout}, ${run} run: ${result.stderr}`);
        assert.match(result.stdout, /^OWN=mine$/m, `the ${run} run reached the binary`);
        assert.equal(result.started, file("tool"), `the ${run} run started the command's own file`);
        assert.equal(fullPath(/^PKG_ROOT=(.*)$/m.exec(result.stdout)?.[1]), fs.realpathSync(p.root), "and told it where the package is");
        // pnpm 10's own script sets NODE_PATH before it starts the launcher; the short cut starts the binary without.
        if (p.nodePath) assert.equal(/^NODE_PATH=/m.test(result.stdout), run === "first", `NODE_PATH on the ${run} run`);
        const script = fs.readFileSync(p.shims.tool, "utf8");
        assert.ok(script.includes(`if [ -x '${file("tool")}' ]; then\n`) && script.includes(`  exec '${file("tool")}' "$@"\nfi\n`), `after the ${run} run, pnpm's script starts the file itself:\n${script}`);
      }
      // The directory is the user's own, with the record of the package, and
      // each command's file is the platform package's binary under another name.
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
      assert.equal(fs.readFileSync(path.join(dir, RECORD), "utf8"), fs.realpathSync(p.root));
      assert.deepEqual(fs.readdirSync(dir).sort(), [RECORD, "tool", "tool-alias"].sort());
      for (const command of ["tool", "tool-alias"]) assert.equal(fs.statSync(file(command)).ino, fs.statSync(p.standIn).ino, `${command} is a hard link`);
      // The other command was rewired by that first run as well, and starts under its own name.
      assert.ok(fs.readFileSync(p.shims["tool-alias"], "utf8").includes(`  exec '${file("tool-alias")}' "$@"\nfi\n`));
      const alias = pnpmRun(p, p.shims["tool-alias"], env);
      assert.equal(alias.status, 0, alias.stderr);
      assert.equal(alias.started, file("tool-alias"), "a command named otherwise than its binary is native too, under its own name");
      assert.ok(!/^NODE_PATH=/m.test(alias.stdout), "and without pnpm's NODE_PATH");
      assert.deepEqual(snapshot(p.storeTop), store, "pnpm's store is as it was");
    } finally {
      fs.rmSync(p.dir, { recursive: true, force: true });
    }
  }
});

test("under pnpm, a commands directory that was deleted costs one start through the launcher, which puts it back", { skip: UNIX_PNPM }, () => {
  const p = pnpmInstall();
  try {
    const env = pnpmUser(p);
    const { dir } = commandsDir(p.root, PKG, { HOME: p.userHome }, false);
    assert.equal(pnpmRun(p, p.shims.tool, env).status, 0);
    const rewired = fs.readFileSync(p.shims["tool-alias"], "utf8");
    // The whole cache goes, as a user clears it.
    fs.rmSync(path.join(p.userHome, ".cache"), { recursive: true });
    for (const run of ["first", "second"]) {
      const result = pnpmRun(p, p.shims["tool-alias"], env);
      assert.equal(result.status, 0, `the ${run} run after the cache was cleared: ${result.stderr}`);
      assert.equal(result.started, path.join(dir, "tool-alias"), `the ${run} run started the command's file`);
      assert.match(result.stdout, /^OWN=mine$/m);
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), [RECORD, "tool", "tool-alias"].sort(), "the commands are back");
    assert.equal(fs.readFileSync(p.shims["tool-alias"], "utf8"), rewired, "and the script is as it was");
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

test("under pnpm, with no place for a commands directory the launcher does what v4 did: the platform package's binary for a command named as it, the launcher for another", { skip: UNIX_PNPM }, () => {
  const p = pnpmInstall();
  try {
    const store = snapshot(p.storeTop);
    // No HOME and no cache variable: nowhere to keep commands.
    const { HOME, ...env } = pnpmUser(p);
    assert.equal(cacheRoot(env, false), null);
    for (const run of ["first", "second"]) {
      const result = pnpmRun(p, p.shims.tool, env);
      assert.equal(result.status, 0, `the ${run} run: ${result.stderr}`);
      assert.equal(result.started, p.standIn, `the ${run} run started the platform package's binary`);
    }
    assert.ok(fs.readFileSync(p.shims.tool, "utf8").includes(`  exec '${p.standIn}' "$@"\nfi\n`));
    const alias = fs.readFileSync(p.shims["tool-alias"], "utf8");
    assert.ok(alias.includes("cmd-shim-target=") && !alias.includes(PNPM_MARK), "the other command keeps pnpm's script");
    const result = pnpmRun(p, p.shims["tool-alias"], env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^OWN=mine$/m, "and works, through the launcher");
    assert.deepEqual(fs.readdirSync(p.userHome), [], "nothing was written to the home directory");
    assert.deepEqual(snapshot(p.storeTop), store);
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

test("under pnpm, a .env file of the working directory does not say where the commands are kept", { skip: UNIX_PNPM }, () => {
  for (const readable of [true, false]) {
    const p = pnpmInstall();
    try {
      const evil = path.join(p.dir, "from-dotenv");
      fs.writeFileSync(path.join(p.cwd, ".env"), `${CACHE_ENV}=${evil}\nXDG_CACHE_HOME=${evil}\nHOME=${evil}\n`);
      const env = pnpmUser(p);
      const loaded = spawnSync("bun", ["-e", `console.log(process.env.${CACHE_ENV})`], { cwd: p.cwd, env, encoding: "utf8" });
      assert.equal(loaded.stdout.trim(), evil, "bun did load the file");
      if (!readable) {
        // Where the launcher cannot read the environment it was started
        // with, bun's process.env is all it has, .env included: no commands
        // directory is used at all then.
        const unreadable = path.join(p.dir, "unreadable.cjs");
        fs.writeFileSync(unreadable, 'const fs = require("fs"); const read = fs.readFileSync;\nfs.readFileSync = function (file, ...rest) { if (String(file) === "/proc/self/environ") throw new Error("no /proc"); return read.call(this, file, ...rest); };\nconst ffi = require("bun:ffi"); ffi.dlopen = () => { throw new Error("no bun:ffi"); };\n');
        env.BUN_OPTIONS = `--preload ${unreadable}`;
      }
      const result = pnpmRun(p, p.shims.tool, env);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(!fs.existsSync(evil), "nothing went where the .env file said");
      const { dir } = commandsDir(p.root, PKG, { HOME: p.userHome }, false);
      assert.equal(result.started, readable ? path.join(dir, "tool") : p.standIn);
      assert.equal(fs.existsSync(dir), readable);
    } finally {
      fs.rmSync(p.dir, { recursive: true, force: true });
    }
  }
});

// A file in the commands directory that the system will not start (the
// program its #! line names is not there): the same size as the binary and
// newer, so the launcher takes it for its own.
test("under pnpm, when the command's file does not start, the scripts are put back and the platform package's binary runs", { skip: UNIX_PNPM }, () => {
  const p = pnpmInstall();
  try {
    const env = pnpmUser(p);
    const before = Object.fromEntries(["tool", "tool-alias"].map((command) => [command, fs.readFileSync(p.shims[command], "utf8")]));
    const { dir } = commandsDir(p.root, PKG, { HOME: p.userHome }, false);
    fs.mkdirSync(dir, { recursive: true });
    const size = fs.statSync(p.standIn).size;
    fs.writeFileSync(path.join(dir, "tool"), "#!/nonexistent/rustify-unit\n".padEnd(size, "#"), { mode: 0o755 });
    assert.equal(fs.statSync(path.join(dir, "tool")).size, size);
    for (const run of ["first", "second"]) {
      const result = pnpmRun(p, p.shims.tool, env);
      assert.equal(result.status, 0, `the ${run} run: ${result.stderr}`);
      assert.equal(result.started, p.standIn, `the ${run} run started the platform package's binary`);
      assert.match(result.stdout, /^OWN=mine$/m);
      for (const command of ["tool", "tool-alias"]) assert.equal(fs.readFileSync(p.shims[command], "utf8"), before[command], `${command}'s script is as pnpm wrote it after the ${run} run`);
    }
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

test("under pnpm on Windows, the first run copies the binary to the commands directory and gives pnpm's .cmd the short cut to it, also from a TEMP in short names; the next run starts it without bun; pnpm's store gets no copy", { skip: BUN || (!isWindows && "Windows only") }, () => {
  const p = pnpmInstall({ layout: "11", asGiven: true });
  try {
    const store = snapshot(p.storeTop);
    const base = userEnvironment({ home: p.userHome });
    const pathKey = Object.keys(base).find((k) => k.toUpperCase() === "PATH") || "Path";
    const env = { ...base, [pathKey]: `${p.bin};${base[pathKey] || ""}` };
    const { dir } = commandsDir(p.root, PKG, { USERPROFILE: p.userHome }, true);
    const file = (command) => path.join(dir, `${command}.exe`);
    const fold = (named) => fs.realpathSync.native(named).toLowerCase();
    const run = (command) => spawnSync(`"${p.shims[command]}.cmd"`, [`"${p.printer}"`], { cwd: p.cwd, env, encoding: "utf8", shell: true });
    for (const which of ["first", "second"]) {
      const result = run("tool");
      assert.equal(result.status, 0, `the ${which} run: ${result.error || ""}${result.stderr}`);
      // Once: the cmd.exe that runs pnpm's .cmd goes on in the file the
      // launcher wrote in its place, and must find nothing more to do there.
      assert.equal(result.stdout.match(/^OWN=mine\r?$/gm)?.length, 1, `the ${which} run reached the binary, once:\n${result.stdout}`);
      assert.equal(result.stderr, "", `and cmd.exe had nothing to say after the ${which} run`);
      assert.equal(fullPath(/^PKG_ROOT=(.*?)\r?$/m.exec(result.stdout)?.[1]), fs.realpathSync.native(p.root));
      assert.equal(startedBy(`${p.shims.tool}.cmd`), fold(file("tool")), `after the ${which} run, pnpm's .cmd starts the command's file:\n${fs.readFileSync(`${p.shims.tool}.cmd`, "utf8")}`);
    }
    assert.equal(startedBy(`${p.shims.tool}.ps1`), fold(file("tool")), "and so does its .ps1");
    assert.equal(startedBy(p.shims.tool), fold(file("tool")), "and its sh script");
    // No JavaScript runtime is in the way any more: the command starts where none is to be found.
    const bare = spawnSync(`"${p.shims.tool}.cmd"`, [`"${p.printer}"`], { cwd: p.cwd, env: withoutBun(env), encoding: "utf8", shell: true });
    assert.equal(bare.status, 0, `without bun in PATH: ${bare.error || ""}${bare.stderr}`);
    assert.equal(bare.stdout.match(/^OWN=mine\r?$/gm)?.length, 1, bare.stdout);
    // The other command was rewired too, to a file of its own name, which is
    // a second name for the first one's copy; neither is one of pnpm's files.
    assert.equal(startedBy(`${p.shims["tool-alias"]}.cmd`), fold(file("tool-alias")));
    assert.deepEqual(fs.readdirSync(dir).sort(), [RECORD, "tool-alias.exe", "tool.exe"].sort());
    const [tool, alias, packaged] = [file("tool"), file("tool-alias"), p.standIn].map((f) => fs.statSync(f, { bigint: true }));
    assert.equal(tool.ino, alias.ino, "the two commands are one file");
    assert.notEqual(tool.ino, packaged.ino, "which is a copy, not another name of the file in pnpm's store");
    const result = run("tool-alias");
    assert.equal(result.status, 0, `${result.error || ""}${result.stderr}`);
    assert.match(result.stdout, /^OWN=mine\r?$/m);
    assert.deepEqual(snapshot(p.storeTop), store, "no copy of the binary in pnpm's store, nothing changed there");
    // The cache is cleared: pnpm's own script, below the short cut, starts the launcher, which puts the copy back.
    fs.rmSync(path.join(p.userHome, ".cache"), { recursive: true, force: true });
    const again = run("tool");
    assert.equal(again.status, 0, `after the cache was cleared: ${again.error || ""}${again.stderr}`);
    assert.match(again.stdout, /^OWN=mine\r?$/m);
    assert.ok(fs.existsSync(file("tool")), "the copy is back");
    // The exit code is the binary's (the stand-in is node: it runs the code it is given).
    const seven = spawnSync(`"${p.shims.tool}.cmd"`, [`"${exitsWith7(p.dir)}"`], { cwd: p.cwd, env, encoding: "utf8", shell: true });
    assert.equal(seven.status, 7, `through the short cut: ${seven.error || ""}${seven.stderr}`);
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  // And on a first run, where the cmd.exe that ran pnpm's .cmd comes to its
  // end in the file the launcher wrote in that script's place.
  const first = pnpmInstall({ layout: "10" });
  try {
    const base = userEnvironment({ home: first.userHome });
    const pathKey = Object.keys(base).find((k) => k.toUpperCase() === "PATH") || "Path";
    const env = { ...base, [pathKey]: `${first.bin};${base[pathKey] || ""}` };
    const seven = spawnSync(`"${first.shims.tool}.cmd"`, [`"${exitsWith7(first.dir)}"`], { cwd: first.cwd, env, encoding: "utf8", shell: true });
    assert.equal(seven.status, 7, `a first run: ${seven.error || ""}${seven.stderr}`);
    assert.equal(seven.stderr, "");
    assert.ok(fs.readFileSync(`${first.shims.tool}.cmd`, "utf8").includes(PNPM_MARK), "which did rewire the command");
  } finally {
    fs.rmSync(first.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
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

// ─────────────────────────── the commands directory ──────────────────────────

test("the cache is the first of RUSTIFY_CACHE_DIR, XDG_CACHE_HOME, HOME/.cache and, on Windows, USERPROFILE\\.cache and LOCALAPPDATA that is an absolute path; else there is none", () => {
  for (const [p, windows, abs] of [[path.posix, false, (s) => `/${s}`], [path.win32, true, (s) => `C:\\${s}`]]) {
    const all = { [CACHE_ENV]: abs("override"), XDG_CACHE_HOME: abs("xdg"), HOME: abs("home"), USERPROFILE: abs("profile"), LOCALAPPDATA: abs("local") };
    const without = (...names) => Object.fromEntries(Object.entries(all).filter(([name]) => !names.includes(name)));
    const root = (env) => cacheRoot(env, windows, p);
    assert.equal(root(all), abs("override"));
    assert.equal(root(without(CACHE_ENV)), abs("xdg"));
    assert.equal(root(without(CACHE_ENV, "XDG_CACHE_HOME")), p.join(abs("home"), ".cache"));
    assert.equal(root(without(CACHE_ENV, "XDG_CACHE_HOME", "HOME")), windows ? p.join(abs("profile"), ".cache") : null, "USERPROFILE counts on Windows only");
    assert.equal(root(without(CACHE_ENV, "XDG_CACHE_HOME", "HOME", "USERPROFILE")), windows ? abs("local") : null);
    assert.equal(root({}), null, "no place is made up");
    assert.equal(root(null), null);
    // A value that is not an absolute path is passed over, and so is an empty one.
    assert.equal(root({ ...all, [CACHE_ENV]: "relative/cache", XDG_CACHE_HOME: "" }), p.join(abs("home"), ".cache"));
    assert.equal(root({ HOME: "~" }), null);
    // As the system writes it: no separator at the end, no ".." inside.
    assert.equal(root({ [CACHE_ENV]: p.join(abs("a"), "b", "..", "c") + p.sep }), p.join(abs("a"), "c"));
  }
  // Windows takes a variable's name in any letters; the others do not.
  assert.equal(cacheRoot({ UserProfile: "C:\\Users\\me" }, true, path.win32), "C:\\Users\\me\\.cache");
  assert.equal(cacheRoot({ home: "/home/me" }, false, path.posix), null);
});

test("a commands directory is <cache>/<name>/bin/<version>/commands-<hash of the package's real path>; a name or version that is no plain one has none", () => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-")));
  try {
    const env = { [CACHE_ENV]: path.join(tmp, "cache") };
    const root = path.join(tmp, "node_modules", "pkg");
    fs.mkdirSync(root, { recursive: true });
    const where = commandsDir(root, PKG, env, isWindows);
    const hash = /^commands-([0-9a-f]{12})$/.exec(path.basename(where.dir))?.[1];
    assert.ok(hash, where.dir);
    assert.deepEqual(where, { base: path.join(tmp, "cache"), dir: path.join(tmp, "cache", "pkg", "bin", "1.0.0", `commands-${hash}`), name: "pkg", version: "1.0.0" });
    // One install, one directory: by any path that leads to the package.
    fs.symlinkSync(root, path.join(tmp, "link"), "junction");
    assert.equal(commandsDir(path.join(tmp, "link"), PKG, env, isWindows).dir, where.dir, "through a link");
    assert.equal(commandsDir(path.join(root, "..", "pkg"), PKG, env, isWindows).dir, where.dir);
    // Windows takes a path in any letters for the same; a package that is not there keeps the path it was given.
    const [lower, upper] = [path.join(tmp, "gone", "pkg"), path.join(tmp, "GONE", "PKG")].map((r) => commandsDir(r, PKG, env, true).dir);
    assert.equal(lower, upper);
    assert.notEqual(commandsDir(path.join(tmp, "gone", "pkg"), PKG, env, false).dir, commandsDir(path.join(tmp, "GONE", "PKG"), PKG, env, false).dir);
    // Another install, another version: another directory.
    const other = path.join(tmp, "elsewhere", "node_modules", "pkg");
    assert.notEqual(path.basename(commandsDir(other, PKG, env, isWindows).dir), path.basename(where.dir));
    assert.equal(commandsDir(root, { name: "pkg", version: "1.0.1" }, env, isWindows).dir, path.join(tmp, "cache", "pkg", "bin", "1.0.1", `commands-${hash}`));
    // A scope is a directory of its own; a prerelease and build metadata are part of the version's name.
    assert.equal(commandsDir(root, { name: "@scope/pkg", version: "0.0.0-ci.12+build.5" }, env, isWindows).dir, path.join(tmp, "cache", "@scope", "pkg", "bin", "0.0.0-ci.12+build.5", `commands-${hash}`));
    // Nothing that could lead out of the cache, and nothing without a cache.
    for (const name of ["../pkg", "..", ".", "a/b", "@scope/../pkg", "@/pkg", "@scope/pkg/more", "pkg\\x", "", ".hidden", 7, undefined]) {
      assert.equal(commandsDir(root, { name, version: "1.0.0" }, env, isWindows), null, `the name ${JSON.stringify(name)}`);
    }
    for (const version of ["1.0", "latest", "1.0.0/..", "1.0.0\\x", "", "v1.0.0", 1, undefined]) {
      assert.equal(commandsDir(root, { name: "pkg", version }, env, isWindows), null, `the version ${JSON.stringify(version)}`);
    }
    assert.equal(commandsDir(root, PKG, {}, isWindows), null);
    assert.equal(commandsDir(root, PKG, null, isWindows), null);
    assert.equal(commandsDir(root, null, env, isWindows), null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("bun on Windows starts a command from the commands directory only when its binary reads the record, or has no helper in a native package", () => {
  const cfg = (helper, mode) => ({ bins: { tool: "tool", alias: "tool", other: "other" }, helper: { tool: helper }, mode });
  assert.equal(readsRecord(cfg(7, "hybrid"), "tool"), true, "helper v7 reads the record");
  assert.equal(readsRecord(cfg(7, "hybrid"), "alias"), true, "whatever the command is called");
  assert.equal(readsRecord(cfg(8, "native"), "tool"), true, "and so do later ones");
  assert.equal(readsRecord(cfg(5, "hybrid"), "tool"), false, "v5 and v6 cannot");
  assert.equal(readsRecord(cfg(5, "native"), "tool"), false);
  assert.equal(readsRecord(cfg(1, "native"), "tool"), false);
  assert.equal(readsRecord(cfg(0, "native"), "tool"), true, "no helper, and no JavaScript in the package to look for");
  assert.equal(readsRecord(cfg(0, "hybrid"), "tool"), false, "no helper that the packer could see, in a package with JavaScript");
  assert.equal(readsRecord(cfg(0, undefined), "tool"), false);
  assert.equal(readsRecord(cfg(7, "hybrid"), "other"), false, "a binary the packer said nothing about");
  assert.equal(readsRecord(cfg(7, "hybrid"), "missing"), false);
  // A package.json of an older packer says nothing: as v4.
  assert.equal(readsRecord({ bins: { tool: "tool" }, launcher: 4 }, "tool"), false);
  assert.equal(readsRecord({}, "tool"), false);
  assert.equal(readsRecord(undefined, "tool"), false);
});

// A package with its platform package's binary, and a cache, in a temp
// directory. `binary` is the binary's content.
function cached(binary = "binary one") {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-")));
  const root = path.join(tmp, "node_modules", "pkg");
  const source = path.join(tmp, "node_modules", "pkg-platform", "bin", "tool");
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.dirname(source), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(PKG));
  fs.writeFileSync(source, binary, { mode: 0o755 });
  const env = { [CACHE_ENV]: path.join(tmp, "cache") };
  const ensure = (windows, extra = {}) => ensureCommands({ ...commandsDir(root, PKG, env, isWindows), root, bins: BINS, commands: Object.keys(BINS), sourceOf: () => source, windows, ...extra });
  return { tmp, root, source, env, ensure, where: commandsDir(root, PKG, env, isWindows) };
}
const inode = (file) => fs.statSync(file, { bigint: true }).ino;

test("on Linux and macOS a command's file is a hard link to the package's binary under the command's name, beside the record; a second run changes nothing; a newer binary takes its place", () => {
  const c = cached();
  try {
    const files = c.ensure(false);
    assert.deepEqual(files, { tool: path.join(c.where.dir, "tool"), "tool-alias": path.join(c.where.dir, "tool-alias") });
    assert.deepEqual(fs.readdirSync(c.where.dir).sort(), [RECORD, "tool", "tool-alias"].sort(), "and no temporary file is left");
    assert.equal(fs.readFileSync(path.join(c.where.dir, RECORD), "utf8"), c.root, "the record is the package's directory, and nothing else");
    for (const file of Object.values(files)) assert.equal(inode(file), inode(c.source), "the package's own file under another name");
    if (!isWindows) for (const dir of [c.where.dir, path.dirname(c.where.dir), c.where.base]) assert.equal(fs.statSync(dir).mode & 0o777, 0o700, `${dir} is the user's alone`);
    // Again: the same files, untouched.
    const before = Object.values(files).map((file) => fs.statSync(file).ctimeMs);
    assert.deepEqual(c.ensure(false), files);
    assert.deepEqual(Object.values(files).map((file) => fs.statSync(file).ctimeMs), before);
    // The package's binary is replaced by another build (a reinstall): the commands follow.
    fs.rmSync(c.source);
    fs.writeFileSync(c.source, "binary two, longer", { mode: 0o755 });
    c.ensure(false);
    for (const file of Object.values(files)) assert.equal(fs.readFileSync(file, "utf8"), "binary two, longer");
    // Only the commands asked for are made.
    fs.rmSync(c.where.dir, { recursive: true });
    assert.deepEqual(Object.keys(c.ensure(false, { commands: ["tool-alias"] })), ["tool-alias"]);
    assert.deepEqual(fs.readdirSync(c.where.dir).sort(), [RECORD, "tool-alias"].sort());
    // A record that names another directory is put right.
    fs.writeFileSync(path.join(c.where.dir, RECORD), "elsewhere");
    c.ensure(false);
    assert.equal(fs.readFileSync(path.join(c.where.dir, RECORD), "utf8"), c.root);
  } finally {
    fs.rmSync(c.tmp, { recursive: true, force: true });
  }
});

test("on Linux and macOS a binary without the permission to run is copied, with it; a file that still cannot be started is not handed out", { skip: isWindows && "permission bits: Linux and macOS" }, () => {
  const c = cached();
  try {
    fs.chmodSync(c.source, 0o644);
    const files = c.ensure(false);
    assert.notEqual(inode(files.tool), inode(c.source), "a copy: the package's file is not changed");
    assert.equal(fs.statSync(files.tool).mode & 0o777, 0o755);
    assert.equal(fs.statSync(c.source).mode & 0o777, 0o644);
    // Where it has to be a copy (here; or a cache on another disk than the
    // package), the commands of one binary share one.
    assert.equal(inode(files["tool-alias"]), inode(files.tool), "one copy for the two commands");
    // A file that is there, looks current, and cannot be started.
    fs.rmSync(files["tool-alias"]);
    fs.writeFileSync(files["tool-alias"], fs.readFileSync(c.source), { mode: 0o644 });
    assert.deepEqual(Object.keys(c.ensure(false)), ["tool"]);
  } finally {
    fs.rmSync(c.tmp, { recursive: true, force: true });
  }
});

test("on Linux and macOS the commands directory is used only when every directory from it up to the cache is the user's own and not writable by everyone", { skip: isWindows && "owners and permission bits: Linux and macOS" }, () => {
  const c = cached();
  try {
    // Someone else could put another file in the place of a command here.
    const versionDir = path.dirname(c.where.dir);
    fs.mkdirSync(versionDir, { recursive: true });
    fs.chmodSync(versionDir, 0o777);
    assert.throws(() => c.ensure(false), /is not a directory of this user's own/);
    assert.ok(!fs.existsSync(c.where.dir), "and nothing is made there");
    fs.chmodSync(versionDir, 0o775);
    assert.deepEqual(Object.keys(c.ensure(false)), ["tool", "tool-alias"], "a group may write: that is how many systems make a user's directories");
    // The cache itself counts too.
    fs.rmSync(c.where.base, { recursive: true });
    fs.mkdirSync(c.where.base, { mode: 0o777 });
    fs.chmodSync(c.where.base, 0o777);
    assert.throws(() => c.ensure(false), /is not a directory of this user's own/);
    assert.deepEqual(fs.readdirSync(c.where.base), []);
    // A file where a directory has to be.
    fs.rmSync(c.where.base, { recursive: true });
    fs.mkdirSync(path.join(c.where.base, "pkg"), { recursive: true });
    fs.writeFileSync(path.join(c.where.base, "pkg", "bin"), "in the way");
    assert.throws(() => c.ensure(false));
  } finally {
    fs.rmSync(c.tmp, { recursive: true, force: true });
  }
});

test("on Windows a command's file is a copy of the package's binary, <command>.exe, and a second command of the same binary is another name of that copy", () => {
  const c = cached();
  try {
    const files = c.ensure(true);
    assert.deepEqual(files, { tool: path.join(c.where.dir, "tool.exe"), "tool-alias": path.join(c.where.dir, "tool-alias.exe") });
    assert.deepEqual(fs.readdirSync(c.where.dir).sort(), [RECORD, "tool-alias.exe", "tool.exe"].sort());
    assert.notEqual(inode(files.tool), inode(c.source), "Windows locks a running file under every name: the package's file gets none here");
    assert.equal(inode(files["tool-alias"]), inode(files.tool), "one copy for the two commands");
    assert.equal(fs.readFileSync(files["tool-alias"], "utf8"), "binary one");
    // A command that comes later (its own first run) joins the copy that is there.
    fs.rmSync(files["tool-alias"]);
    assert.deepEqual(c.ensure(true, { commands: ["tool-alias"] }), { "tool-alias": files["tool-alias"] });
    assert.equal(inode(files["tool-alias"]), inode(files.tool));
    // Another build of the package's binary: both get it, and still share it.
    fs.rmSync(c.source);
    fs.writeFileSync(c.source, "binary two, longer");
    c.ensure(true);
    assert.deepEqual(Object.values(files).map((file) => fs.readFileSync(file, "utf8")), ["binary two, longer", "binary two, longer"]);
    assert.notEqual(inode(files.tool), inode(c.source));
  } finally {
    fs.rmSync(c.tmp, { recursive: true, force: true });
  }
});

test("a commands directory is in use while the directory its record names holds the package at that version", () => {
  const c = cached();
  try {
    c.ensure(isWindows);
    const dir = c.where.dir;
    assert.equal(commandsInUse(dir, "pkg", "1.0.0", isWindows), true);
    assert.equal(commandsInUse(dir, "pkg", "1.0.1", isWindows), false, "the package was upgraded where it is");
    assert.equal(commandsInUse(dir, "other", "1.0.0", isWindows), false);
    // A record with a line end after it reads the same.
    fs.writeFileSync(path.join(dir, RECORD), `${c.root}\r\n`);
    assert.equal(commandsInUse(dir, "pkg", "1.0.0", isWindows), true);
    // A package.json that cannot be read now does not say that the package is gone.
    fs.writeFileSync(path.join(c.root, "package.json"), '{ "name": "pkg", "vers');
    assert.equal(commandsInUse(dir, "pkg", "1.0.0", isWindows), true);
    fs.rmSync(c.root, { recursive: true });
    assert.equal(commandsInUse(dir, "pkg", "1.0.0", isWindows), false, "the package was removed");
    for (const record of ["", "relative/path", "\n"]) {
      fs.writeFileSync(path.join(dir, RECORD), record);
      assert.equal(commandsInUse(dir, "pkg", "1.0.0", isWindows), false, `a record that says ${JSON.stringify(record)}`);
    }
    fs.rmSync(path.join(dir, RECORD));
    assert.equal(commandsInUse(dir, "pkg", "1.0.0", isWindows), false, "no record: nobody finds a package from here");
    // Windows: a drive that is not there now may come back with its package.
    if (isWindows) {
      const absent = "BAHIJKLMNOPQRSTUVWXYZ".split("").find((letter) => !fs.existsSync(`${letter}:\\`));
      fs.writeFileSync(path.join(dir, RECORD), `${absent}:\\node_modules\\pkg`);
      assert.equal(commandsInUse(dir, "pkg", "1.0.0", true), true);
    }
  } finally {
    fs.rmSync(c.tmp, { recursive: true, force: true });
  }
});

test("making a commands directory removes the others of the package that no install uses any more, of every version, and nothing else", () => {
  const c = cached();
  try {
    const bin = path.join(c.where.base, "pkg", "bin");
    // What earlier installs left: [version, directory, package the record names, the version that package has now].
    const install = (name, version) => {
      const root = path.join(c.tmp, "installs", name, "node_modules", "pkg");
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "pkg", version }));
      return root;
    };
    const left = (version, hash, root, files = ["tool"]) => {
      const dir = path.join(bin, version, `commands-${hash}`);
      fs.mkdirSync(dir, { recursive: true });
      if (root !== null) fs.writeFileSync(path.join(dir, RECORD), root);
      for (const file of files) fs.writeFileSync(path.join(dir, file), "old binary");
      return dir;
    };
    const upgraded = left("0.9.0", "000000000001", install("upgraded", "1.0.0"), ["tool", "tool-alias", "tool.123.tmp"]);
    const removed = left("0.9.0", "000000000002", path.join(c.tmp, "installs", "gone", "node_modules", "pkg"));
    const pinned = left("0.9.0", "000000000003", install("pinned", "0.9.0"));
    const prerelease = left("1.0.0-beta.1", "000000000004", install("was-beta", "1.0.0"));
    const sameVersion = left("1.0.0", "000000000005", path.join(c.tmp, "installs", "gone-too", "node_modules", "pkg"));
    const downgraded = left("2.0.0", "000000000006", install("downgraded", "1.0.0"));
    const newer = left("2.0.0", "000000000007", install("newer", "2.0.0"));
    const noRecord = left("0.8.0", "000000000008", null);
    // In use, in the one way the launcher can see on every system: a command it cannot delete.
    const running = left("0.7.0", "000000000009", path.join(c.tmp, "installs", "gone", "node_modules", "pkg"), ["a-first", "tool-alias"]);
    fs.mkdirSync(path.join(running, "tool"));
    // What is not a commands directory is not the launcher's to remove.
    const download = path.join(bin, "0.9.0", "pkg-linux-x64");
    fs.writeFileSync(download, "another tool's file");
    const notOurs = left("0.6.0", "not-a-hash", path.join(c.tmp, "nowhere"));
    const notAVersion = left("latest", "00000000000a", path.join(c.tmp, "nowhere"));
    const otherPackage = path.join(c.where.base, "other", "bin", "0.1.0", "commands-00000000000b");
    fs.mkdirSync(otherPackage, { recursive: true });

    // The first run of this install makes its directory, and sweeps.
    c.ensure(isWindows);
    for (const [dir, why] of [[upgraded, "its package was upgraded"], [removed, "its package is gone"], [prerelease, "a prerelease that was upgraded"], [sameVersion, "the same version, of an install that is gone"], [downgraded, "a later version that was downgraded"], [noRecord, "it has no record"]]) {
      assert.ok(!fs.existsSync(dir), `${path.relative(bin, dir)} is removed: ${why}`);
    }
    for (const [dir, why] of [[pinned, "an install still has that version"], [newer, "an install has that version"], [c.where.dir, "it is this install's"], [notOurs, "it is not named as a commands directory"], [notAVersion, "it is not in a version's directory"], [otherPackage, "it is another package's"]]) {
      assert.ok(fs.existsSync(dir), `${path.relative(c.where.base, dir)} stays: ${why}`);
    }
    assert.deepEqual(fs.readdirSync(running).sort(), [RECORD, "tool"].sort(), "a directory with a command that cannot be deleted keeps its record");
    assert.equal(fs.readFileSync(download, "utf8"), "another tool's file");
    assert.deepEqual(fs.readdirSync(bin).sort(), ["0.6.0", "0.7.0", "0.9.0", "1.0.0", "2.0.0", "latest"].sort(), "a version's directory goes when it is empty");
    assert.deepEqual(fs.readdirSync(path.join(bin, "0.9.0")).sort(), ["commands-000000000003", "pkg-linux-x64"]);

    // Only the run that makes the directory sweeps: the next finds it there.
    const late = left("0.5.0", "00000000000c", path.join(c.tmp, "installs", "gone", "node_modules", "pkg"));
    c.ensure(isWindows);
    assert.ok(fs.existsSync(late));
    // Asked directly, it goes; and a cache without the package is no trouble.
    sweepCommands({ base: c.where.base, name: "pkg", keep: c.where.dir, windows: isWindows });
    assert.ok(!fs.existsSync(late) && fs.existsSync(c.where.dir));
    sweepCommands({ base: path.join(c.tmp, "no-cache"), name: "pkg", keep: c.where.dir, windows: isWindows });
    sweepCommands({ base: c.where.base, name: "@scope/absent", keep: c.where.dir, windows: isWindows });
  } finally {
    fs.rmSync(c.tmp, { recursive: true, force: true });
  }
});

// ───────────────────── Windows shims and the commands directory ──────────────

test("a .bunx names a file elsewhere by a path relative to bun's directory, in full only where bun's own target is, and not at all on another drive", () => {
  const w = path.win32;
  const base = "C:\\Users\\me\\.bun";
  const file = "C:\\Users\\me\\.cache\\pkg\\bin\\1.0.0\\commands-0123456789ab\\tool.exe";
  assert.equal(bunxPath(base, file, false, w), "..\\.cache\\pkg\\bin\\1.0.0\\commands-0123456789ab\\tool.exe");
  assert.equal(bunxPath(base, "c:\\users\\ME\\.cache\\tool.exe", false, w), "..\\.cache\\tool.exe", "Windows' letters do not matter");
  assert.equal(bunxPath(base, "D:\\cache\\tool.exe", false, w), null, "no relative path leads to another drive");
  assert.equal(bunxPath(base, "\\\\server\\share\\cache\\tool.exe", false, w), null, "nor to a share");
  assert.equal(bunxPath("\\\\server\\share\\bun", "\\\\server\\share\\cache\\tool.exe", false, w), "..\\cache\\tool.exe");
  assert.equal(bunxPath(base, "D:\\cache\\tool.exe", true, w), "D:\\cache\\tool.exe", "a .bunx that names its target in full can name any file so");
  assert.equal(bunxPath(base, file, true, w), file);
  assert.equal(bunxPath(base, base, false, w), null);
  assert.equal(bunxPath("/home/me/.bun", "/home/me/.cache/tool", false, path.posix), "../.cache/tool");
});

test("retargetBun points a shim that starts this launcher at a file in the commands directory, relative to bun's directory, and puts it back", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-"));
  try {
    const shimDir = path.join(home, ".bun", "bin");
    const rel = path.join("install", "global", "node_modules", "pkg", "rustify", "toy");
    const launcherPath = path.join(home, ".bun", rel);
    const native = path.join(home, ".cache", "pkg", "bin", "1.0.0", "commands-0123456789ab", "toy.exe");
    const expected = path.join("..", ".cache", "pkg", "bin", "1.0.0", "commands-0123456789ab", "toy.exe");
    fs.mkdirSync(shimDir, { recursive: true });
    const file = path.join(shimDir, "toy.bunx");
    fs.writeFileSync(file, encode(rel, "bun"));
    assert.deepEqual(bunShim(shimDir, "toy", launcherPath), { file, buf: encode(rel, "bun"), base: path.join(home, ".bun"), absolute: false });
    assert.equal(bunShim(shimDir, "toy", path.join(home, "elsewhere", "toy")), null, "a shim of another program's");
    assert.equal(bunShim(shimDir, "missing", launcherPath), null);

    const undo = [];
    assert.equal(retargetBun(shimDir, "toy", path.join(home, "elsewhere", "toy"), native, undo), false);
    assert.deepEqual(fs.readFileSync(file), encode(rel, "bun"), "a foreign shim is not touched");
    assert.equal(retargetBun(shimDir, "toy", launcherPath, native, undo), true);
    assert.deepEqual(fs.readFileSync(file), encode(expected, null), "the direct form, with the path from bun's directory");
    assert.deepEqual(bunxTarget(fs.readFileSync(file)), { path: expected, absolute: false });
    assert.equal(path.resolve(path.join(home, ".bun"), expected), native);
    assert.equal(retargetBun(shimDir, "toy", launcherPath, native, undo), false, "second call has nothing to do");
    assert.deepEqual(fs.readdirSync(shimDir), ["toy.bunx"], "no temp files left behind");
    // And back, as bun wrote it.
    assert.equal(undo.length, 1);
    undo[0]();
    assert.deepEqual(fs.readFileSync(file), encode(rel, "bun"));

    // A shim that names its target in full keeps doing so.
    fs.writeFileSync(file, encode(launcherPath, "bun", { absolute: true }));
    assert.equal(retargetBun(shimDir, "toy", launcherPath, native), true);
    assert.deepEqual(fs.readFileSync(file), encode(native, null, { absolute: true }));
    // Without a file to point at, as v4: the copy beside the launcher.
    fs.writeFileSync(file, encode(rel, "bun"));
    assert.equal(retargetBun(shimDir, "toy", launcherPath), true);
    assert.deepEqual(fs.readFileSync(file), encode(`${rel}.exe`, null));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// npm's cmd-shim output for a script whose #! line names bun, as npm 10 and
// 11 write it; `target` is the script from the prefix, with forward slashes.
function npmShims(target) {
  const win = target.split("/").join("\\");
  return {
    cmd:
      "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\n" +
      'IF EXIST "%dp0%\\bun.exe" (\r\n  SET "_prog=%dp0%\\bun.exe"\r\n) ELSE (\r\n  SET "_prog=bun"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\n' +
      `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${win}" %*\r\n`,
    ps1:
      "#!/usr/bin/env pwsh\n$basedir=Split-Path $MyInvocation.MyCommand.Definition -Parent\n\n$exe=\"\"\n" +
      'if ($PSVersionTable.PSVersion -lt "6.0" -or $IsWindows) {\n  $exe=".exe"\n}\n$ret=0\n' +
      `if (Test-Path "$basedir/bun$exe") {\n  & "$basedir/bun$exe"  "$basedir/${target}" $args\n  $ret=$LASTEXITCODE\n} else {\n  & "bun$exe"  "$basedir/${target}" $args\n  $ret=$LASTEXITCODE\n}\nexit $ret\n`,
    sh:
      "#!/bin/sh\nbasedir=$(dirname \"$(echo \"$0\" | sed -e 's,\\\\,/,g')\")\n\ncase `uname` in\n    *CYGWIN*|*MINGW*|*MSYS*)\n        if command -v cygpath > /dev/null 2>&1; then\n            basedir=`cygpath -w \"$basedir\"`\n        fi\n    ;;\nesac\n\n" +
      `if [ -x "$basedir/bun" ]; then\n  exec "$basedir/bun"  "$basedir/${target}" "$@"\nelse \n  exec bun  "$basedir/${target}" "$@"\nfi\n`,
  };
}
// What npm takes a shim to start: read-cmd-shim's three patterns. npm refuses
// to write over a shim it cannot read, or one that starts another package.
const npmReads = {
  cmd: (text) => /"%(?:~dp0|dp0%)\\([^"]+?)"\s+%[*]/.exec(text)?.[1],
  ps1: (text) => /"[$]basedir[/]([^"]+?)"\s+[$]args/.exec(text)?.[1],
  sh: (text) => /"[$]basedir[/]([^"]+?)"\s+"[$]@"/.exec(text)?.[1],
};

test("retargetNpmTo gives npm's three shims of this launcher the short cut to a file outside the package, keeps npm's own script below it, and puts them back", () => {
  const prefix = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-")));
  try {
    const rel = path.join("node_modules", "pkg", "rustify", "toy");
    const launcherPath = path.join(prefix, rel);
    const native = path.join(prefix, "..", "cache 100%", "toy.exe");
    const own = npmShims("node_modules/pkg/rustify/toy");
    const files = { cmd: path.join(prefix, "toy.cmd"), ps1: path.join(prefix, "toy.ps1"), sh: path.join(prefix, "toy") };
    // The shims as cmd-shim joins them on this system (the test runs everywhere).
    const local = Object.fromEntries(Object.entries(own).map(([format, text]) => [format, format === "cmd" ? text.split("\\node_modules\\pkg\\rustify\\toy").join(`${path.sep}${rel}`) : text]));
    for (const [format, file] of Object.entries(files)) fs.writeFileSync(file, local[format]);
    const other = npmShims("node_modules/other/cli.js");
    fs.writeFileSync(path.join(prefix, "other.cmd"), other.cmd);
    const to = { binary: native, rootName: "PKG_ROOT", root: path.join(prefix, "node_modules", "pkg") };

    assert.equal(retargetNpmTo(prefix, "other", launcherPath, to), false, "another package's shim");
    assert.equal(retargetNpmTo(prefix, "missing", launcherPath, to), false);
    assert.equal(retargetNpmTo(prefix, "toy", launcherPath, { ...to, rootName: "NOT A NAME" }), false, "a root variable no shell can set");
    for (const [format, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, "utf8"), local[format]);

    const undo = [];
    assert.equal(retargetNpmTo(prefix, "toy", launcherPath, { ...to, undo }), true);
    const cmd = fs.readFileSync(files.cmd, "utf8");
    assert.ok(cmd.startsWith("@GOTO cut_rustify\r\n") && cmd.includes("\r\n:cut_rustify\r\n@REM npm's command, with a short cut in front"), cmd);
    // From the script's own directory: the binary outside the prefix, the package inside it. (A % is written twice in a .cmd.)
    const [nativeAt, rootAt] = [cmdAt(prefix, native).split("100%").join("100%%"), cmdAt(prefix, to.root)];
    assert.equal(rootAt, `%~dp0${path.join("node_modules", "pkg")}`);
    const nativeFull = native.split("%").join("%%");
    assert.ok(cmd.includes(`@IF NOT EXIST "${nativeAt}" GOTO full_rustify\r\n@IF NOT EXIST "${rootAt}\\package.json" GOTO full_rustify\r\n@SETLOCAL\r\n@SET "PKG_ROOT=${rootAt}"\r\n@"${nativeAt}" %*\r\n@EXIT /B %ERRORLEVEL%\r\n:full_rustify\r\n`), cmd);
    assert.ok(cmd.includes(`:full_rustify\r\n@IF NOT EXIST "${nativeFull}" GOTO own_rustify\r\n@IF NOT EXIST "${to.root}\\package.json" GOTO own_rustify\r\n@SETLOCAL\r\n@SET "PKG_ROOT=${to.root}"\r\n@"${nativeFull}" %*\r\n@EXIT /B %ERRORLEVEL%\r\n:own_rustify\r\n`), cmd);
    assert.ok(cmd.endsWith(`:own_rustify\r\n${local.cmd}`), "npm's own .cmd goes on below the short cut");
    const ps1 = fs.readFileSync(files.ps1, "utf8");
    assert.ok(ps1.includes(`$rustify_binary = ${ps1At(prefix, native)}\n$rustify_root = ${ps1At(prefix, to.root)}\n`) && ps1.endsWith(local.ps1.replace("#!/usr/bin/env pwsh\n", "")), ps1);
    const sh = fs.readFileSync(files.sh, "utf8");
    assert.ok(sh.includes(`  exec '${forward(native)}' "$@"\nfi\n`) && sh.endsWith(local.sh.replace("#!/bin/sh\n", "")), sh);
    // npm still reads each of them as its shim for this launcher, inside the
    // package. (Its pattern for a .cmd wants Windows' separator.)
    for (const [format, text] of [["cmd", cmd], ["ps1", ps1], ["sh", sh]]) {
      if (format === "cmd" && !isWindows) continue;
      assert.equal(forward(npmReads[format](text) || ""), "node_modules/pkg/rustify/toy", `npm reads the ${format} shim`);
    }
    assert.equal(npmReads.cmd(pnpmScript("cmd", { ...to, launcher: "C:\\l", original: own.cmd, manager: "npm" })), "node_modules\\pkg\\rustify\\toy", "npm reads the .cmd as its own");
    assert.equal(fs.readFileSync(path.join(prefix, "other.cmd"), "utf8"), other.cmd);
    assert.deepEqual(fs.readdirSync(prefix).sort(), ["other.cmd", "toy", "toy.cmd", "toy.ps1"].sort(), "no temp files left behind");
    // Again: npm's command for this launcher still, and nothing more to do.
    assert.equal(retargetNpmTo(prefix, "toy", launcherPath, { ...to, binary: path.join(prefix, "another.exe") }), true);
    assert.deepEqual([files.cmd, files.ps1, files.sh].map((file) => fs.readFileSync(file, "utf8")), [cmd, ps1, sh]);
    // A .ps1 that npm wrote again while the .cmd stayed is done on the next run.
    fs.writeFileSync(files.ps1, local.ps1);
    assert.equal(retargetNpmTo(prefix, "toy", launcherPath, to), true);
    assert.equal(fs.readFileSync(files.ps1, "utf8"), ps1);
    // And back.
    assert.equal(undo.length, 3);
    for (const back of undo.reverse()) back();
    for (const [format, file] of Object.entries(files)) assert.equal(fs.readFileSync(file, "utf8"), local[format], `${format} is as npm wrote it`);
  } finally {
    fs.rmSync(prefix, { recursive: true, force: true });
  }
});

// The launcher's Windows branch, run dry on Linux and macOS: the launcher is
// started under node with process.platform saying "win32", in a layout as bun
// or npm make it on Windows (in this system's paths), with a shell script
// named tool.exe for the binary. It shows which way the launcher decides and
// what it writes, not what Windows makes of it: that is for the tests on
// Windows below and for the smoke test on Windows runners.
function dryWindows({ helper = 7, mode = "hybrid" } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-")));
  const fake = path.join(dir, "say-win32.cjs");
  fs.writeFileSync(fake, 'Object.defineProperty(process, "platform", { value: "win32" });\n');
  const template = fs.readFileSync(new URL("../../templates/npm/launcher.cjs", import.meta.url), "utf8").replace("__RUNTIME__", "node");
  // A package in the node_modules directory `modules`, with its platform package.
  const install = (modules) => {
    const root = path.join(modules, "pkg");
    const platform = path.join(modules, `pkg-win32-${process.arch}`);
    fs.mkdirSync(path.join(root, "rustify"), { recursive: true });
    fs.mkdirSync(path.join(platform, "bin"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      ...PKG,
      optionalDependencies: { [`pkg-win32-${process.arch}`]: `npm:pkg@1.0.0-win32-${process.arch}` },
      rustify: { bins: BINS, rootEnv: "PKG_ROOT", launcher: 5, mode, helper: { tool: helper } },
    }));
    fs.writeFileSync(path.join(root, "rustify", "package.json"), JSON.stringify({ type: "commonjs" }));
    for (const command of Object.keys(BINS)) fs.writeFileSync(path.join(root, "rustify", command), template, { mode: 0o755 });
    fs.writeFileSync(path.join(platform, "package.json"), JSON.stringify({ name: "pkg", version: `1.0.0-win32-${process.arch}` }));
    const standIn = path.join(platform, "bin", "tool.exe");
    fs.writeFileSync(standIn, '#!/bin/bash\necho "STARTED=$0 ROOT=${PKG_ROOT-unset} ARGS=$*"\n', { mode: 0o755 });
    return { root, standIn, launcher: (command) => path.join(root, "rustify", command) };
  };
  const home = path.join(dir, "home");
  // The launcher of a command, started as a shim starts it; `env`: in place of a home directory.
  const run = (launcher, env = { HOME: home }) => {
    const result = spawnSync(process.execPath, ["--require", fake, launcher, "one", "two"], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, started: /^STARTED=(.*?) ROOT=/m.exec(result.stdout)?.[1], root: / ROOT=(.*?) ARGS=one two$/m.exec(result.stdout)?.[1] };
  };
  const commands = (root) => commandsDir(root, PKG, { HOME: home }, true).dir;
  return { dir, home, install, run, commands };
}
const DRY = isWindows && "Windows runs this for real: see the tests below";

test("the Windows branch, dry: under npm the copy goes to the commands directory and npm's three shims get the short cut; a second command joins the copy; with no cache, as v4", { skip: DRY }, () => {
  const w = dryWindows({ helper: 5 });
  try {
    // <prefix>/tool.cmd and its companions, beside <prefix>/node_modules/pkg.
    const prefix = path.join(w.dir, "npm");
    const pkg = w.install(path.join(prefix, "node_modules"));
    const own = npmShims("node_modules/pkg/rustify/tool");
    own.cmd = own.cmd.split("\\node_modules\\pkg\\rustify\\tool").join("/node_modules/pkg/rustify/tool");
    const shims = { cmd: path.join(prefix, "tool.cmd"), ps1: path.join(prefix, "tool.ps1"), sh: path.join(prefix, "tool") };
    for (const [format, file] of Object.entries(shims)) fs.writeFileSync(file, own[format]);
    const copy = path.join(w.commands(pkg.root), "tool.exe");

    const first = w.run(pkg.launcher("tool"));
    assert.deepEqual([first.status, first.started, first.root], [0, copy, pkg.root], first.stderr);
    assert.notEqual(inode(copy), inode(pkg.standIn), "a copy, not another name of the package's file");
    assert.equal(fs.readFileSync(path.join(path.dirname(copy), RECORD), "utf8"), pkg.root);
    assert.ok(!fs.existsSync(path.join(pkg.root, "rustify", "tool.exe")), "the installed package holds no copy");
    const cmd = fs.readFileSync(shims.cmd, "utf8");
    assert.ok(cmd.includes(`\r\n@SET "PKG_ROOT=${cmdAt(prefix, pkg.root)}"\r\n@"${cmdAt(prefix, copy)}" %*\r\n@EXIT /B %ERRORLEVEL%\r\n:full_rustify\r\n`), cmd);
    assert.ok(cmd.includes(`\r\n@SET "PKG_ROOT=${pkg.root}"\r\n@"${copy}" %*\r\n@EXIT /B %ERRORLEVEL%\r\n:own_rustify\r\n${own.cmd}`), cmd);
    assert.ok(fs.readFileSync(shims.ps1, "utf8").includes(`$rustify_binary = ${ps1At(prefix, copy)}\n`));
    assert.ok(fs.readFileSync(shims.sh, "utf8").includes(`  exec '${copy}' "$@"\nfi\n`));
    // A helper that cannot read the record is no hindrance under npm: its scripts set the root variable.
    // The other command of the binary, at its own first run, is another name of the copy.
    const alias = w.run(pkg.launcher("tool-alias"));
    assert.deepEqual([alias.status, alias.started], [0, path.join(path.dirname(copy), "tool-alias.exe")], alias.stderr);
    assert.equal(inode(alias.started), inode(copy));
    // No cache to be had: the copy beside the launcher, and npm's .cmd pointed at it, as v4 did.
    fs.writeFileSync(shims.cmd, own.cmd);
    const bare = w.run(pkg.launcher("tool"), {});
    assert.deepEqual([bare.status, bare.started], [0, path.join(pkg.root, "rustify", "tool.exe")], bare.stderr);
    assert.equal(fs.readFileSync(shims.cmd, "utf8"), '@ECHO off\r\n"%~dp0node_modules/pkg/rustify/tool.exe" %*\r\n');
  } finally {
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});

test("the Windows branch, dry: under bun the copy goes to the commands directory only for a binary that finds its package from there; any other keeps it beside the launcher", { skip: DRY }, () => {
  // [helper, mode, whether the command is started from the commands directory].
  const cases = [[7, "hybrid", true], [7, "native", true], [5, "hybrid", false], [5, "native", false], [1, "hybrid", false], [0, "native", true], [0, "hybrid", false]];
  for (const [helper, mode, moved] of cases) {
    const w = dryWindows({ helper, mode });
    try {
      // <BUN_INSTALL>/bin/tool.bunx and <BUN_INSTALL>/install/global/node_modules/pkg.
      const bun = path.join(w.dir, "bun");
      const pkg = w.install(path.join(bun, "install", "global", "node_modules"));
      const rel = path.join("install", "global", "node_modules", "pkg", "rustify", "tool");
      const shim = path.join(bun, "bin", "tool.bunx");
      fs.mkdirSync(path.dirname(shim));
      fs.writeFileSync(shim, encode(rel, "bun"));
      const where = w.commands(pkg.root);
      const expected = moved ? path.join(where, "tool.exe") : path.join(pkg.root, "rustify", "tool.exe");
      const label = `helper ${helper}, ${mode}`;

      const first = w.run(pkg.launcher("tool"));
      assert.deepEqual([first.status, first.started], [0, expected], `${label}: ${first.stderr}`);
      const target = bunxTarget(fs.readFileSync(shim));
      assert.equal(path.resolve(bun, target.path), expected, `${label}: bun's shim starts that file`);
      assert.deepEqual(fs.readFileSync(shim), encode(target.path, null), `${label}: directly, by a path from bun's directory`);
      assert.equal(fs.existsSync(path.join(pkg.root, "rustify", "tool.exe")), !moved, `${label}: a copy beside the launcher`);
      assert.equal(fs.existsSync(where), moved, `${label}: a commands directory`);
      if (moved) assert.equal(fs.readFileSync(path.join(where, RECORD), "utf8"), pkg.root, "with the record the binary finds its package by");
    } finally {
      fs.rmSync(w.dir, { recursive: true, force: true });
    }
  }
});

test("the Windows branch, dry: a copy that does not start has bun's shim put back, and the platform package's binary runs; with no shim in sight the launcher starts the copy itself", { skip: DRY }, () => {
  const w = dryWindows();
  try {
    const bun = path.join(w.dir, "bun");
    const pkg = w.install(path.join(bun, "install", "global", "node_modules"));
    const rel = path.join("install", "global", "node_modules", "pkg", "rustify", "tool");
    const shim = path.join(bun, "bin", "tool.bunx");
    fs.mkdirSync(path.dirname(shim));
    fs.writeFileSync(shim, encode(rel, "bun"));
    // In the copy's place: a file of the binary's size, newer, that the system will not start.
    const copy = path.join(w.commands(pkg.root), "tool.exe");
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.writeFileSync(copy, "x".repeat(fs.statSync(pkg.standIn).size), { mode: 0o644 });
    for (const run of ["first", "second"]) {
      const result = w.run(pkg.launcher("tool"));
      assert.deepEqual([result.status, result.started, result.root], [0, pkg.standIn, pkg.root], `the ${run} run: ${result.stderr}`);
      assert.deepEqual(fs.readFileSync(shim), encode(rel, "bun"), `bun's shim is as bun wrote it after the ${run} run`);
    }
    // No shim of bun's or npm's that starts this launcher (another package manager): the launcher stays
    // in the way, and starts the copy in the commands directory, so that the package holds no running file.
    fs.rmSync(shim);
    fs.rmSync(copy);
    const result = w.run(pkg.launcher("tool"));
    assert.deepEqual([result.status, result.started, result.root], [0, copy, pkg.root], result.stderr);
    assert.ok(!fs.existsSync(path.join(pkg.root, "rustify", "tool.exe")));
  } finally {
    fs.rmSync(w.dir, { recursive: true, force: true });
  }
});

// The whole way on Windows, as npm installs a package globally: its .cmd
// starts the launcher under bun; the launcher copies the binary to the
// commands directory and gives npm's shims the short cut to the copy.
// It does so twice: in a temp directory as it is, and below a directory whose
// name is not ASCII. cmd.exe and Windows PowerShell do not read a script as
// UTF-8, so there the scripts have to find the copy and the package by paths
// from their own directory.
for (const under of [null, "王 ünï"]) {
  test(`under npm on Windows${under ? `, below a directory named "${under}"` : ""}, the first run moves the native copy out of the package and points npm's shims at it; the next run starts it without bun; a cleared cache costs one run through the launcher`, { skip: BUN || (!isWindows && "Windows only") }, () => {
    const pkg = installed("bun", { under });
    try {
      // <prefix>\tool.cmd and its two companions, beside <prefix>\node_modules\pkg.
      const own = npmShims("node_modules/pkg/rustify/tool");
      const shims = { cmd: path.join(pkg.dir, "tool.cmd"), ps1: path.join(pkg.dir, "tool.ps1"), sh: path.join(pkg.dir, "tool") };
      for (const [format, file] of Object.entries(shims)) fs.writeFileSync(file, own[format]);
      const env = userEnvironment(pkg);
      const { dir } = commandsDir(pkg.root, PKG, { USERPROFILE: pkg.home }, true);
      const copy = path.join(dir, "tool.exe");
      const fold = (file) => fs.realpathSync.native(file).toLowerCase();
      const run = (withEnv = env) => spawnSync(`"${shims.cmd}"`, [`"${pkg.printer}"`], { cwd: pkg.cwd, env: withEnv, encoding: "utf8", shell: true });
      for (const which of ["first", "second"]) {
        // The second time there is no bun to be found: the .cmd has to start the copy itself.
        const result = run(which === "first" ? env : withoutBun(env));
        assert.equal(result.status, 0, `the ${which} run: ${result.error || ""}${result.stderr}`);
        assert.equal(result.stdout.match(/^OWN=mine\r?$/gm)?.length, 1, `the ${which} run reached the binary, once:\n${result.stdout}`);
        assert.equal(result.stderr, "", `and cmd.exe had nothing to say after the ${which} run`);
        assert.equal(fullPath(/^PKG_ROOT=(.*?)\r?$/m.exec(result.stdout)?.[1]), pkg.root, "which is told where the package is, by the launcher and then by the script");
        assert.equal(startedBy(shims.cmd), fold(copy), `after the ${which} run npm's .cmd starts the copy in the commands directory:\n${fs.readFileSync(shims.cmd, "utf8")}`);
      }
      assert.ok(!fs.existsSync(path.join(pkg.root, "rustify", "tool.exe")), "the installed package holds no copy that could be running");
      assert.deepEqual(fs.readdirSync(path.join(pkg.root, "rustify")).sort(), ["package.json", "tool"]);
      for (const format of ["cmd", "ps1", "sh"]) {
        const text = fs.readFileSync(shims[format], "utf8");
        assert.ok(text.includes(PNPM_MARK), `the ${format} shim has the short cut`);
        assert.equal(startedBy(shims[format]), fold(copy), `the ${format} shim starts the copy`);
        assert.equal(forward(npmReads[format](text) || ""), "node_modules/pkg/rustify/tool", `and npm still reads it as its shim for the package`);
      }
      // The exit code is the binary's (the stand-in is node: it runs the code it is given).
      const seven = spawnSync(`"${shims.cmd}"`, [`"${exitsWith7(pkg.dir)}"`], { cwd: pkg.cwd, env: withoutBun(env), encoding: "utf8", shell: true });
      assert.equal(seven.status, 7, `the .cmd: ${seven.error || ""}${seven.stderr}`);
      // PowerShell takes the .ps1, and runs it in the user's session: the
      // short cut starts the copy with the root variable set, and puts the
      // variable back as it was. Without bun here too.
      const powershell = (script) => spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], { cwd: pkg.cwd, env: withoutBun(env), encoding: "utf8" });
      const ps = powershell(`& '${shims.ps1}' '${pkg.printer}'; Write-Output ('AFTER=[' + $env:PKG_ROOT + '] CODE=' + $LASTEXITCODE)`);
      assert.equal(ps.status, 0, `the .ps1: ${ps.error || ""}${ps.stderr}`);
      assert.equal(ps.stdout.match(/^OWN=mine\r?$/gm)?.length, 1, ps.stdout);
      // (Windows PowerShell hands node's UTF-8 on in its own code page: the path is compared where it is ASCII.)
      if (!under) assert.equal(fullPath(/^PKG_ROOT=(.*?)\r?$/m.exec(ps.stdout)?.[1]), pkg.root, "the .ps1 tells the binary where the package is");
      assert.match(ps.stdout, /^AFTER=\[\] CODE=0\r?$/m, "and leaves the session's variable as it was");
      assert.equal(powershell(`& '${shims.ps1}' '${exitsWith7(pkg.dir)}'; exit $LASTEXITCODE`).status, 7, "the .ps1 passes the exit code on");
      // Git for Windows' bash takes the script without an extension.
      const gitBash = ["C:\\Program Files\\Git\\bin\\bash.exe", "C:\\Program Files\\Git\\usr\\bin\\bash.exe"].find((file) => fs.existsSync(file));
      if (gitBash) {
        const sh = spawnSync(gitBash, [forward(shims.sh), forward(pkg.printer)], { cwd: pkg.cwd, env: withoutBun(env), encoding: "utf8" });
        assert.equal(sh.status, 0, `the sh script: ${sh.error || ""}${sh.stderr}`);
        assert.equal(sh.stdout.match(/^OWN=mine\r?$/gm)?.length, 1, sh.stdout);
        assert.equal(fullPath(/^PKG_ROOT=(.*?)\r?$/m.exec(sh.stdout)?.[1]), pkg.root, "the sh script tells the binary where the package is");
      }
      // The cache is cleared: npm's own script, below the short cut, starts the launcher, which puts the copy back.
      fs.rmSync(path.join(pkg.home, ".cache"), { recursive: true, force: true });
      const again = run();
      assert.equal(again.status, 0, `after the cache was cleared: ${again.error || ""}${again.stderr}`);
      assert.match(again.stdout, /^OWN=mine\r?$/m);
      assert.ok(fs.existsSync(copy), "the copy is back");
      // RUSTIFY_CACHE_DIR, where the user has it, says where; nothing of it comes from a .env file.
      fs.writeFileSync(shims.cmd, own.cmd);
      fs.appendFileSync(path.join(pkg.cwd, ".env"), `${CACHE_ENV}=${path.join(pkg.dir, "from-dotenv")}\n`);
      const elsewhere = spawnSync(`"${shims.cmd}"`, [`"${pkg.printer}"`], { cwd: pkg.cwd, env: { ...env, [CACHE_ENV]: path.join(pkg.dir, "my cache") }, encoding: "utf8", shell: true });
      assert.equal(elsewhere.status, 0, `${elsewhere.error || ""}${elsewhere.stderr}`);
      assert.ok(startedBy(shims.cmd)?.startsWith(`${fold(path.join(pkg.dir, "my cache"))}\\pkg\\bin\\1.0.0\\commands-`), startedBy(shims.cmd));
      assert.ok(!fs.existsSync(path.join(pkg.dir, "from-dotenv")));
    } finally {
      fs.rmSync(pkg.top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
}
