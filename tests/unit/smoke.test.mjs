// Unit tests for templates/npm/smoke-command.mjs: how the install smoke test
// reads an `--also` line, and the home directory it gives a command.
//
// The Windows rules are tested on every system by naming the platform. That a
// real Windows machine agrees is what the smoke runs on Windows runners show.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { TRACE_ENV, TRACE_LINE, dependencyScriptFailure, exesInside, homeVariables, parseLine, parseRun, pnpmScriptFailure, preloadVariable, smokeKind, withEnv, withPath } from "../../templates/npm/smoke-command.mjs";

const { readsRecord } = createRequire(import.meta.url)("../../templates/npm/launcher.cjs");

const KEYS = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "win32-x64", "win32-arm64"];
const parse = (text, host = "linux-x64") => parseLine(text, host, KEYS);

test("a line without markers reads as it always did", () => {
  assert.deepEqual(parse("toy  one two => printed text !> forbidden text"), {
    line: "toy  one two",
    name: "toy",
    args: ["one", "two"],
    code: 0,
    wanted: "printed text",
    unwanted: "forbidden text",
    who: null,
    realHome: false,
  });
  assert.deepEqual(parse("toy"), { line: "toy", name: "toy", args: [], code: 0, wanted: "", unwanted: "", who: null, realHome: false });
  const failing = parse('[7] toyjs exit 7 => args=["exit", "7"]');
  assert.deepEqual([failing.code, failing.line, failing.wanted], [7, "toyjs exit 7", 'args=["exit", "7"]']);
});

test("[native] and [handback] say who has to answer", () => {
  assert.equal(parse("[native] toy status => ok").who, "native");
  assert.equal(parse("[handback] toy --help => usage").who, "handback");
  assert.equal(parse("[native] toy status => ok").line, "toy status");
});

test("markers combine in any order", () => {
  for (const text of ["[2] [native] [real-home] toy bad => usage", "[real-home] [native] [2] toy bad => usage"]) {
    const { code, who, realHome, name, args } = parse(text);
    assert.deepEqual({ code, who, realHome, name, args }, { code: 2, who: "native", realHome: true, name: "toy", args: ["bad"] });
  }
});

test("a demand can be limited to platforms, by system or by whole key", () => {
  const text = "[native:linux,darwin] [handback:win32] toy status => ok";
  assert.equal(parse(text, "linux-arm64").who, "native");
  assert.equal(parse(text, "darwin-x64").who, "native");
  assert.equal(parse(text, "win32-arm64").who, "handback");
  assert.equal(parse("[native:linux] toy status", "darwin-arm64").who, null, "elsewhere the line makes no demand");
  assert.equal(parse("[native:linux-x64] toy status", "linux-x64").who, "native");
  assert.equal(parse("[native:linux-x64] toy status", "linux-arm64").who, null);
});

test("what cannot be meant is an error, not a command", () => {
  assert.throws(() => parse("[natvie] toy status"), /unknown marker \[natvie\]/);
  assert.throws(() => parse("[native:windows] toy status"), /does not name a platform \("windows"\)/);
  assert.throws(() => parse("[native:] toy status"), /does not name a platform/);
  assert.throws(() => parse("[native] [handback] toy status"), /a native answer and for a hand-back on linux-x64/);
  assert.throws(() => parse("[native:linux] [handback:linux-x64] toy status"), /a native answer and for a hand-back/);
  assert.throws(() => parse("[native] => text"), /names no command/);
});

test("the smoke test and the Rust helper agree on the variable and the line", () => {
  const helper = fs.readFileSync(new URL("../../templates/rust/js_fallback.rs", import.meta.url), "utf8");
  assert.match(helper, /^\/\/! rustify JS fallback v(\d+)/);
  assert.ok(Number(helper.match(/^\/\/! rustify JS fallback v(\d+)/)[1]) >= 5);
  assert.ok(helper.includes(`pub const TRACE_ENV: &str = "${TRACE_ENV}";`));
  assert.ok(helper.includes(`pub const TRACE_LINE: &str = "${TRACE_LINE}";`));
});

test("a command's own home directory on Linux and macOS", () => {
  const real = { PATH: "/usr/bin", HOME: "/home/me", XDG_CONFIG_HOME: "/home/me/.config", XDG_DATA_HOME: "/data", XDG_STATE_HOME: "/state", XDG_CACHE_HOME: "/cache", XDG_RUNTIME_DIR: "/run/user/1000", LANG: "C" };
  for (const platform of ["linux", "darwin"]) {
    assert.deepEqual(withEnv(real, homeVariables("/tmp/smoke/home", platform), platform), {
      PATH: "/usr/bin",
      XDG_RUNTIME_DIR: "/run/user/1000",
      LANG: "C",
      HOME: "/tmp/smoke/home",
      USERPROFILE: "/tmp/smoke/home",
    });
  }
});

test("a command's own home directory on Windows", () => {
  const home = "C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\rustify-smoke-x\\home-bun";
  const real = {
    Path: "C:\\Windows",
    USERPROFILE: "C:\\Users\\me",
    HOMEDRIVE: "C:",
    HOMEPATH: "\\Users\\me",
    APPDATA: "C:\\Users\\me\\AppData\\Roaming",
    LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
    TEMP: "C:\\Users\\me\\AppData\\Local\\Temp",
    // Windows ignores case in names; a shell may have set these in another one.
    Home: "C:\\Users\\me",
    xdg_config_home: "C:\\Users\\me\\.config",
  };
  assert.deepEqual(withEnv(real, homeVariables(home, "win32"), "win32"), {
    Path: "C:\\Windows",
    TEMP: "C:\\Users\\me\\AppData\\Local\\Temp",
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: "C:",
    HOMEPATH: "\\Users\\RUNNER~1\\AppData\\Local\\Temp\\rustify-smoke-x\\home-bun",
    APPDATA: `${home}\\AppData\\Roaming`,
    LOCALAPPDATA: `${home}\\AppData\\Local`,
  });
});

test("what the caller sets afterwards wins, on Windows whatever the case", () => {
  const isolated = withEnv({ HOME: "/home/me" }, homeVariables("/tmp/smoke/home", "linux"), "linux");
  assert.deepEqual(withEnv(isolated, { HOME: "/chosen", XDG_CONFIG_HOME: "/chosen/config" }, "linux"), {
    HOME: "/chosen",
    USERPROFILE: "/tmp/smoke/home",
    XDG_CONFIG_HOME: "/chosen/config",
  });
  assert.deepEqual(withEnv({ USERPROFILE: "C:\\throwaway", Path: "C:\\Windows" }, { userprofile: "D:\\chosen" }, "win32"), {
    Path: "C:\\Windows",
    userprofile: "D:\\chosen",
  });
  // Elsewhere names differ by case, and both variables exist.
  assert.deepEqual(withEnv({ HOME: "/a" }, { home: "/b" }, "linux"), { HOME: "/a", home: "/b" });
});

test("a runtime's directory goes first in PATH, under the name PATH already has", () => {
  assert.deepEqual(withPath({ PATH: "/usr/bin:/bin", HOME: "/h" }, ["/opt/bun/bin"], "linux"), { PATH: "/opt/bun/bin:/usr/bin:/bin", HOME: "/h" });
  assert.deepEqual(withPath({ HOME: "/h" }, ["/a", "/b"], "darwin"), { HOME: "/h", PATH: "/a:/b" });
  assert.deepEqual(withPath({ Path: "C:\\Windows" }, ["C:\\node"], "win32"), { Path: "C:\\node;C:\\Windows" });
  // Elsewhere case matters: `Path` is not PATH there.
  assert.deepEqual(withPath({ Path: "x" }, ["/a"], "linux"), { Path: "x", PATH: "/a" });
});

test("the --run command can say which exit code it is meant to end with", () => {
  assert.deepEqual([parseRun("mycli --version", "linux-x64", KEYS).code, parseRun("mycli --version", "linux-x64", KEYS).args], [0, ["--version"]]);
  const failing = parseRun("[1] wtx --version", "linux-x64", KEYS);
  assert.equal(failing.code, 1);
  assert.equal(failing.name, "wtx");
  assert.deepEqual(failing.args, ["--version"]);
  assert.equal(parseRun("[real-home] mycli", "linux-x64", KEYS).realHome, true);
  assert.throws(() => parseRun("[handback] mycli --help", "linux-x64", KEYS), /no \[native\] or \[handback\]/);
  assert.throws(() => parseRun("[native:linux] mycli", "darwin-arm64", KEYS), /no \[native\] or \[handback\]/);
});

test("a dependency's failing install script is told apart from the package's own", () => {
  // npm 10 on Windows, as GitHub's windows-11-arm runner printed it for codehost.
  const windows = [
    "npm error code 1",
    "npm error path C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\rustify-smoke-roLIAp\\npm\\node_modules\\codehost\\node_modules\\oxmgr",
    "npm error command failed",
    "npm error command C:\\Windows\\system32\\cmd.exe /d /s /c node scripts/install.js",
    "npm error Unsupported platform: win32/arm64",
    "npm error A complete log of this run can be found in: C:\\x.log",
  ].join("\n");
  assert.deepEqual(dependencyScriptFailure(windows, "codehost"), { dependency: "oxmgr", top: "oxmgr", reason: "Unsupported platform: win32/arm64" });
  // npm 9 spelling, a scoped package, and a dependency of a dependency.
  const nested = [
    "npm ERR! code 1",
    "npm ERR! path /tmp/p/lib/node_modules/@me/tool/node_modules/a/node_modules/@x/b",
    "npm ERR! command failed",
    "npm ERR! command sh -c node install.js",
    "npm ERR! gyp: no toolchain",
  ].join("\n");
  assert.deepEqual(dependencyScriptFailure(nested, "@me/tool"), { dependency: "@x/b", top: "a", reason: "gyp: no toolchain" });
  // The package's own script, one of its platform packages, or no script at all: not a dependency's.
  assert.equal(dependencyScriptFailure("npm error path /p/lib/node_modules/codehost\nnpm error command failed\nnpm error x", "codehost"), null);
  assert.equal(dependencyScriptFailure("npm error path /p/lib/node_modules/codehost/node_modules/codehost-win32-arm64\nnpm error command failed", "codehost"), null);
  assert.equal(dependencyScriptFailure("npm error code E404\nnpm error 404 Not Found - GET http://x/codehost", "codehost"), null);
  assert.equal(dependencyScriptFailure("npm error path /p/lib/node_modules/other/node_modules/oxmgr\nnpm error command failed", "codehost"), null);
});

test("pnpmScriptFailure reads which install script failed from pnpm 10, 11 and 12", () => {
  // `pnpm add -g` with every build approved, a dependency's postinstall
  // exiting 1, as each pnpm printed it in node:24-slim.
  const v10 = [
    ".pnpm/bad-dep@1.2.3/node_modules/bad-dep postinstall$ node -e \"process.exit(1)\"",
    ".pnpm/bad-dep@1.2.3/node_modules/bad-dep postinstall: Unsupported platform: test/x",
    ".pnpm/bad-dep@1.2.3/node_modules/bad-dep postinstall: Failed",
    " ELIFECYCLE  Command failed with exit code 1.",
  ].join("\n");
  assert.deepEqual(pnpmScriptFailure(v10), { dependency: "bad-dep@1.2.3", reason: "Unsupported platform: test/x" });
  const v11 = [
    ".../node_modules/.pnpm-e8342d26 postinstall$ node -e \"process.exit(1)\"",
    ".../node_modules/.pnpm-e8342d26 postinstall: Unsupported platform: test/x",
    ".../node_modules/.pnpm-e8342d26 postinstall: Failed",
    "[ELIFECYCLE] Command failed with exit code 1.",
  ].join("\n");
  assert.deepEqual(pnpmScriptFailure(v11), { dependency: null, reason: "Unsupported platform: test/x" });
  // pnpm 12 on GitHub's windows-11-arm runner, for codehost.
  const v12 = [
    ".../node_modules/.pnpm-e51f16c9 postinstall$ node scripts/install.js",
    ".../node_modules/.pnpm-e51f16c9 postinstall: Unsupported platform: win32/arm64",
    ".../node_modules/.pnpm-e51f16c9 postinstall: Failed",
    // Another dependency's script, running beside it, with node's warnings.
    ".../node_modules/.pnpm-e51f16c9 install$ prebuild-install -r napi || (npm install --ignore-scripts --production=false && npm run _prebuild)",
    ".../node_modules/.pnpm-e51f16c9 install: (node:984) [DEP0176] DeprecationWarning: fs.R_OK is deprecated, use fs.constants.R_OK instead",
    ".../node_modules/.pnpm-e51f16c9 install: (Use `node --trace-deprecation ...` to show where the warning was created)",
    "",
    "✗ 1 package is deprecated: prebuild-install@7.1.3",
    "",
    "Error: ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED",
    "",
    "  × adding a new package",
    "  ╰─▶ oxmgr@0.4.0 postinstall: `node scripts/install.js` exited with exit code: 1",
  ].join("\r\n");
  assert.deepEqual(pnpmScriptFailure(v12), { dependency: "oxmgr@0.4.0", reason: "Unsupported platform: win32/arm64" });
  // A scoped dependency in pnpm 10's store path.
  assert.equal(pnpmScriptFailure(".pnpm/@x+b@1.0.0/node_modules/@x/b install: Failed\n ELIFECYCLE  Command failed with exit code 1.").dependency, "@x/b@1.0.0");
  // Not an install script: a build nobody approved, or a package that is not there.
  assert.equal(pnpmScriptFailure("Error: ERR_PNPM_IGNORED_BUILDS\n  ╰─▶ Ignored build scripts: toy@1.2.4"), null);
  assert.equal(pnpmScriptFailure(" ERR_PNPM_FETCH_404  GET http://x/toy: Not Found - 404"), null);
});

test("which run there is: native, without the platform package, on a platform without a build (a hybrid package's command with JavaScript only), and on Windows without a commands directory (a binary with helper v7 only)", () => {
  const hybrid = { rustify: { mode: "hybrid", bins: { toy: "toy", alias: "toy", old: "old" }, helper: { toy: 7, old: 5 }, js: { toy: "dist/cli.js", old: "dist/old.js" } } };
  const native = { rustify: { mode: "native", bins: { toy: "toy" }, helper: { toy: 0 } } };
  const kind = (manifest, command, more = {}) => smokeKind({ manifest, command, hostKey: "linux-x64", readsRecord, ...more });
  assert.deepEqual(kind(hybrid, "toy"), { kind: "native" });
  assert.deepEqual(kind(hybrid, "toy", { noBinary: true }), { kind: "no-binary" });
  // No build here: the JavaScript of a hybrid package's command answers; anything else is skipped, as before.
  const off = { unsupported: ["linux-x64"] };
  assert.deepEqual(kind(hybrid, "toy", off), { kind: "no-build" });
  assert.match(kind(hybrid, "alias", off).skip, /does not ship a build for linux-x64/);
  assert.match(kind(native, "toy", off).skip, /does not ship a build for linux-x64/);
  assert.match(kind(hybrid, "toy", { ...off, noBinary: true }).skip, /does not ship a build/);
  assert.match(kind(hybrid, "toy", { ...off, noCommandsDir: true }).skip, /does not ship a build/);
  // --no-commands-dir: Windows, a command with JavaScript, a binary that reads the record.
  assert.match(kind(hybrid, "toy", { noCommandsDir: true }).skip, /a test for Windows/);
  const win = { hostKey: "win32-arm64", noCommandsDir: true };
  assert.deepEqual(kind(hybrid, "toy", win), { kind: "no-commands-dir" });
  assert.match(kind(hybrid, "alias", win).skip, /has no JavaScript of its own/);
  assert.match(kind(hybrid, "old", win).skip, /hand-back helper v7/);
  assert.match(kind(native, "toy", win).skip, /has no JavaScript of its own/);
});

test("the .exe files inside a package are found, those of its own node_modules are not", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-"));
  try {
    for (const file of ["rustify/toy.EXE", "rustify/toy", "bin/deep/x.exe", "node_modules/other/bin/y.exe", "a.exe.txt"]) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), "");
    }
    assert.deepEqual(exesInside(dir), [path.join("bin", "deep", "x.exe"), path.join("rustify", "toy.EXE")]);
    assert.deepEqual(exesInside(path.join(dir, "gone")), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a preload is given to bun in BUN_OPTIONS and to node in NODE_OPTIONS, by a path with forward slashes and no blank", () => {
  assert.deepEqual(preloadVariable("bun", "C:\\t\\p.cjs"), { name: "BUN_OPTIONS", value: "--preload C:/t/p.cjs" });
  assert.deepEqual(preloadVariable("node", "/t/p.cjs"), { name: "NODE_OPTIONS", value: "--require /t/p.cjs" });
  assert.equal(preloadVariable("bun", "/t m/p.cjs"), null);
  assert.equal(preloadVariable("deno", "/t/p.cjs"), null);
});
