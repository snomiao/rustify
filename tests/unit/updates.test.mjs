// templates/updates/updates.mjs: what each project copies to implement
// docs/updates.md. The Rust half (update_check.rs) has the same cases in its
// own tests, run through tests/e2e/toy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as u from "../../templates/updates/updates.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, "../../templates/updates/updates.mjs");
const win = process.platform === "win32";

function tmp() {
  return mkdtempSync(path.join(tmpdir(), "updates-"));
}

/** A package directory at `dir` named `name` with one command. */
function pkgAt(dir, name = "t", version = "1.0.0") {
  const command = name.split("/").pop();
  mkdirSync(path.join(dir, "rustify"), { recursive: true });
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version, bin: { [command]: `rustify/${command}` } }));
  writeFileSync(path.join(dir, "rustify", command), "#!/bin/sh\n");
  return dir;
}

/** An env whose cache directory is `cache`, and nothing else. */
const envWith = (cache, extra = {}) => ({ XDG_CACHE_HOME: cache, LOCALAPPDATA: cache, HOME: cache, USERPROFILE: cache, ...extra });

test("versions compare as agent-yes compares them", () => {
  const c = u.compareVersions;
  assert.equal(c("1.2.10", "1.2.9"), 1);
  assert.equal(c("v2.0.0", "1.99.99"), 1);
  assert.equal(c("1.2.3", "1.2.3-beta.1"), 1);
  assert.equal(c("1.290.6-beta.719.1", "1.290.5"), 1);
  assert.equal(c("1.0.0-beta.2", "1.0.0-beta.10"), -1);
  assert.equal(c("1.0.0-alpha", "1.0.0-alpha.1"), -1);
  assert.equal(c("1.0.0-1", "1.0.0-alpha"), -1);
  assert.equal(c("1.2.3+build.5", "1.2.3"), 0);
  assert.equal(c("99999999999999999999.0.0", "99999999999999999998.0.0"), 1);
  // Unreadable on either side: 0, never "older".
  assert.equal(c("latest", "1.0.0"), 0);
  assert.equal(c("1.0.0", ""), 0);
  assert.equal(c("1.0.0-", "0.9.0"), 0);
});

test("env names and levels", () => {
  assert.equal(u.envName("slack-hub"), "SLACK_HUB");
  assert.equal(u.envName("a--b.c"), "A_B_C");
  assert.equal(u.level("t", "notify", {}), "notify");
  assert.equal(u.level("t", "notify", { T_UPDATES: "auto" }), "auto");
  assert.equal(u.level("t", "auto", { T_UPDATES: " OFF " }), "off");
  assert.equal(u.level("t", "auto", { T_NO_UPDATE_NOTIFIER: "1" }), "off");
  assert.equal(u.level("t", "auto", { NO_UPDATE_NOTIFIER: "1" }), "off");
  assert.equal(u.level("t", "auto", { CI: "true", T_UPDATES: "auto" }), "off");
  assert.equal(u.level("t", "notify", { CI: "false" }), "notify");
  assert.equal(u.level("t", "notify", { GITHUB_ACTIONS: "true" }), "off");
  assert.equal(u.level("t", "notify", { NODE_ENV: "test" }), "off");
});

test("the state file follows the platform", () => {
  assert.equal(u.stateFile("t", { HOME: "/home/u" }, "linux"), path.join("/home/u", ".cache", "t", "update-check.txt"));
  assert.equal(u.stateFile("t", { HOME: "/home/u", XDG_CACHE_HOME: "/c" }, "darwin"), path.join("/c", "t", "update-check.txt"));
  assert.equal(u.stateFile("t", { LOCALAPPDATA: "C:\\L" }, "win32"), path.join("C:\\L", "t", "update-check.txt"));
  // v3: one state per copy, named by an id update_check.rs computes the same way.
  assert.equal(u.copyId("/nonexistent-root/a/node_modules/t", "linux"), "99527abc");
  assert.equal(
    u.stateFile("t", { HOME: "/home/u" }, "linux", "/nonexistent-root/a/node_modules/t"),
    path.join("/home/u", ".cache", "t", "update-check-99527abc.txt"),
  );
});

test("state round-trips, and a check is due by the interval", () => {
  const file = path.join(tmp(), "t", "update-check.txt");
  u.writeState(file, { latest: "2.0.0", deprecated: "line one\r\nline two", gone: undefined });
  assert.deepEqual(u.readState(file), { latest: "2.0.0", deprecated: "line one line two" });
  const hour = 3600_000;
  assert.equal(u.due({}, 1_000_000, hour), true);
  assert.equal(u.due({ checked: "1000000" }, 1_001_000, hour), false);
  assert.equal(u.due({ checked: "1000000" }, 1_000_000 + hour, hour), true);
  assert.equal(u.due({ checked: "1000000" }, 999_999, hour), true, "a clock that went back makes it due");
  assert.equal(u.due({ checked: "1000000", attempted: "2000000" }, 2_000_001, hour), false, "attempted counts");
});

test("notices: the same text as update_check.rs", () => {
  const cmd = "npm install -g t@latest";
  const n = (current, state) => u.noticeFor({ tool: "t", current, state });
  assert.equal(n("1.0.0", { latest: "2.0.0" }), null, "no command: not a global install");
  assert.equal(
    n("1.0.0", { latest: "2.0.0", command: cmd }),
    "t 2.0.0 is available (this is 1.0.0). Update: npm install -g t@latest\n(T_UPDATES=off turns these notices off.)",
  );
  assert.equal(n("2.0.0", { latest: "2.0.0", command: cmd }), null);
  assert.equal(n("2.1.0-beta.1", { latest: "2.0.0", command: cmd }), null);
  assert.equal(
    n("1.0.0", { latest: "1.0.0", command: cmd, deprecated: "security fix in 1.0.1", deprecatedVersion: "1.0.0" }),
    "t 1.0.0 is deprecated: security fix in 1.0.1\nUpdate: npm install -g t@latest\n(T_UPDATES=off turns these notices off.)",
  );
  assert.equal(
    n("1.0.0", { latest: "2.0.0", installed: "2.0.0", command: cmd }),
    "t 2.0.0 is installed; it runs from the next start (this is 1.0.0).\n(T_UPDATES=off turns these notices off.)",
  );
});

test("the Rust half is the same template version", () => {
  const rs = readFileSync(path.join(here, "../../templates/updates/update_check.rs"), "utf8");
  assert.ok(rs.includes(`pub const TEMPLATE: &str = "${u.TEMPLATE}";`));
});

test("global installs are told apart from every other copy", () => {
  const base = tmp();
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  assert.equal(u.findGlobalInstall(bun, {})?.manager, "bun");
  const scoped = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "@s", "t"), "@s/t");
  assert.equal(u.findGlobalInstall(scoped, {})?.manager, "bun", "a scoped package sits one directory deeper");
  assert.equal(u.installLabel(bun, {}), "bun");

  const project = pkgAt(path.join(base, "proj", "node_modules", "t"));
  assert.equal(u.findGlobalInstall(project, {}), null);
  assert.equal(u.installLabel(project, {}), "a project's dependency");

  const npx = pkgAt(path.join(base, "npm-cache", "_npx", "abc", "node_modules", "t"));
  assert.equal(u.findGlobalInstall(npx, {}), null);
  assert.equal(u.installLabel(npx, {}), "npx");

  const checkout = pkgAt(path.join(base, "repo"));
  assert.equal(u.installLabel(checkout, {}), "a checkout");
  assert.equal(u.installedCopy(checkout), false);
  assert.equal(u.installedCopy(bun), true);

  if (win) {
    const prefix = path.join(base, "npm");
    pkgAt(path.join(prefix, "node_modules", "t"));
    writeFileSync(path.join(prefix, "t.cmd"), '@"%dp0%\\node_modules\\t\\rustify\\t" %*\r\n');
    assert.equal(u.findGlobalInstall(path.join(prefix, "node_modules", "t"), {})?.manager, "npm");
  } else {
    const prefix = path.join(base, "usr");
    const npm = pkgAt(path.join(prefix, "lib", "node_modules", "t"));
    mkdirSync(path.join(prefix, "bin"));
    symlinkSync(path.join(npm, "rustify", "t"), path.join(prefix, "bin", "t"));
    assert.equal(u.findGlobalInstall(npm, {})?.manager, "npm");
    assert.equal(u.installLabel(npm, {}), "npm");
  }
  assert.equal(u.installCommand("npm", "t@latest"), "npm install -g t@latest");
  assert.equal(u.installCommand("bun", "t@latest"), "bun add -g t@latest");
  assert.equal(u.installCommand("pnpm", "t@2.0.0"), "pnpm add -g t@2.0.0");
});

test("packageRoot and versionAt find the package a file is in", () => {
  const root = pkgAt(path.join(tmp(), "node_modules", "t"), "t", "3.1.4");
  mkdirSync(path.join(root, "dist"));
  writeFileSync(path.join(root, "dist", "cli.js"), "");
  assert.equal(u.packageRoot(pathToFileURL(path.join(root, "dist", "cli.js")).href, "t"), root);
  assert.equal(u.packageRoot(path.join(root, "dist"), "t"), root);
  assert.equal(u.packageRoot(path.join(root, "dist"), "other"), null);
  assert.equal(u.versionAt(root), "3.1.4");
});

/** A fetch that answers from a table: url path → JSON, or a status number. */
const fakeFetch = (table) => async (url) => {
  const answer = table[new URL(url).pathname];
  if (answer === undefined || typeof answer === "number") return { ok: false, status: answer ?? 404, json: async () => null };
  return { ok: true, status: 200, json: async () => answer };
};

test("check records latest, deprecation and the command for this copy", async () => {
  const base = tmp();
  const cache = path.join(base, "cache");
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  const fetchImpl = fakeFetch({ "/t/latest": { version: "2.0.0" }, "/t/1.0.0": { version: "1.0.0", deprecated: "please update" } });
  const state = await u.check({ pkg: "t", tool: "t", current: "1.0.0", root: bun, env: envWith(cache), now: 5000, fetchImpl });
  assert.equal(state.checked, "5000");
  assert.equal(state.latest, "2.0.0");
  assert.equal(state.deprecated, "please update");
  assert.equal(state.deprecatedVersion, "1.0.0");
  assert.equal(state.command, "bun add -g t@latest");
  assert.deepEqual(u.readState(u.stateFile("t", envWith(cache), process.platform, bun)), state);

  const project = pkgAt(path.join(base, "proj", "node_modules", "t"));
  const other = await u.check({ pkg: "t", tool: "t2", current: "1.0.0", root: project, env: envWith(cache), now: 6000, fetchImpl });
  assert.equal(other.command, "", "a project's copy gets no command, so no notice");

  const offline = await u.check({
    pkg: "t",
    tool: "t",
    current: "1.0.0",
    root: bun,
    env: envWith(cache),
    now: 7000,
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  assert.equal(offline.attempted, "7000");
  assert.equal(offline.checked, "5000", "a failed check keeps the last answer");
});

test("upgrade --check reports; upgrade leaves a project's copy alone", async () => {
  const base = tmp();
  const cache = path.join(base, "cache");
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  const project = pkgAt(path.join(base, "proj", "node_modules", "t"));
  const fetchImpl = fakeFetch({ "/t/latest": { version: "2.0.0" }, "/t/1.0.0": { version: "1.0.0" } });
  const sink = () => {
    const lines = [];
    return { lines, write: (s) => lines.push(s) };
  };
  let out = sink();
  let err = sink();
  let code = await u.upgrade({ pkg: "t", tool: "t", current: "1.0.0", root: bun, args: ["--check"], env: envWith(cache), out, err, fetchImpl });
  assert.equal(code, 0);
  assert.equal(out.lines.join(""), "t 2.0.0 is available (this is 1.0.0).\nUpdate: bun add -g t@latest\n");

  out = sink();
  err = sink();
  code = await u.upgrade({ pkg: "t", tool: "t", current: "1.0.0", root: project, args: [], env: envWith(cache), out, err, fetchImpl });
  assert.equal(code, 1);
  assert.match(err.lines.join(""), /this copy is a project's dependency, not a global install/);

  out = sink();
  err = sink();
  code = await u.upgrade({ pkg: "t", tool: "t", current: "1.0.0", root: bun, args: ["--to", "1.0.0; rm -rf /"], env: envWith(cache), out, err, fetchImpl });
  assert.equal(code, 2, "--to takes a version or a dist-tag, nothing else");

  out = sink();
  err = sink();
  code = await u.upgrade({ pkg: "t", tool: "t", current: "2.0.0", root: bun, args: [], env: envWith(cache), out, err, fetchImpl });
  assert.equal(code, 0);
  assert.equal(out.lines.join(""), "t 2.0.0 is the latest version.\n");
});

test("`node updates.mjs check …` asks the registry named by npm_config_registry", async () => {
  const base = tmp();
  const cache = path.join(base, "cache");
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "@s", "t"), "@s/t");
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    res.setHeader("content-type", "application/json");
    if (req.url === "/@s%2ft/latest") res.end(JSON.stringify({ version: "1.1.0" }));
    else if (req.url === "/@s%2ft/1.0.0") res.end(JSON.stringify({ version: "1.0.0" }));
    else {
      res.statusCode = 404;
      res.end("{}");
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const registry = `http://127.0.0.1:${server.address().port}`;
  try {
    const env = { ...process.env, ...envWith(cache), npm_config_registry: registry, NPM_CONFIG_REGISTRY: registry };
    const child = spawn(process.execPath, [script, "check", "--package", "@s/t", "--tool", "t", "--current", "1.0.0", "--root", bun], { env, stdio: "ignore" });
    const code = await new Promise((r) => child.on("exit", r));
    assert.equal(code, 0);
  } finally {
    server.close();
  }
  assert.deepEqual(seen, ["/@s%2ft/latest", "/@s%2ft/1.0.0"]);
  const state = u.readState(u.stateFile("t", envWith(cache), process.platform, bun));
  assert.equal(state.latest, "1.1.0");
  assert.equal(state.command, "bun add -g @s/t@latest");
});

test("level auto installs a newer version with the manager that installed this copy", { skip: win && "a fake bun.cmd is not worth it" }, async () => {
  const base = tmp();
  const cache = path.join(base, "cache");
  const bin = path.join(base, "bin");
  mkdirSync(bin);
  const log = path.join(base, "bun-args");
  writeFileSync(path.join(bin, "bun"), `#!/bin/sh\necho "$@" > "${log}"\n`);
  chmodSync(path.join(bin, "bun"), 0o755);
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  const fetchImpl = fakeFetch({ "/t/latest": { version: "2.0.0" }, "/t/1.0.0": { version: "1.0.0" } });
  const env = envWith(cache, { PATH: bin });
  const state = await u.check({ pkg: "t", tool: "t", current: "1.0.0", root: bun, auto: true, env, now: 9000, fetchImpl });
  assert.equal(readFileSync(log, "utf8"), "add -g t@2.0.0\n");
  assert.equal(state.installed, "2.0.0");
  assert.equal(
    u.noticeFor({ tool: "t", current: "1.0.0", state }),
    "t 2.0.0 is installed; it runs from the next start (this is 1.0.0).\n(T_UPDATES=off turns these notices off.)",
  );
  assert.equal(existsSync(`${u.stateFile("t", env, process.platform, bun)}.install-lock`), false, "the lock is released");

  // Not for a project's copy, and not without `auto`.
  const project = pkgAt(path.join(base, "proj", "node_modules", "t"));
  writeFileSync(log, "");
  await u.check({ pkg: "t", tool: "t3", current: "1.0.0", root: project, auto: true, env, now: 9500, fetchImpl });
  await u.check({ pkg: "t", tool: "t4", current: "1.0.0", root: bun, auto: false, env, now: 9600, fetchImpl });
  assert.equal(readFileSync(log, "utf8"), "", "nothing installed");
});

test("v2: `upgrade --help` prints usage and upgrades nothing; unknown options are refused", async () => {
  const base = tmp();
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  const never = async () => {
    throw new Error("the registry must not be asked");
  };
  const sink = () => {
    const lines = [];
    return { lines, write: (s) => lines.push(s) };
  };
  for (const flag of ["--help", "-h"]) {
    const out = sink();
    const code = await u.upgrade({ pkg: "t", tool: "t", current: "1.0.0", root: bun, args: [flag], env: envWith(path.join(base, "c")), out, err: sink(), fetchImpl: never });
    assert.equal(code, 0);
    assert.match(out.lines.join(""), /^usage: t upgrade \[--check\] \[--to <version or dist-tag>\]/);
  }
  const err = sink();
  const code = await u.upgrade({ pkg: "t", tool: "t", current: "1.0.0", root: bun, args: ["--bogus"], env: envWith(path.join(base, "c")), out: sink(), err, fetchImpl: never });
  assert.equal(code, 2);
  assert.match(err.lines.join(""), /unknown option --bogus/);
});

test("v2: level auto does not reinstall a version that is already on disk", { skip: win && "a fake bun.cmd is not worth it" }, async () => {
  const base = tmp();
  const bin = path.join(base, "bin");
  mkdirSync(bin);
  const log = path.join(base, "bun-args");
  writeFileSync(log, "");
  writeFileSync(path.join(bin, "bun"), `#!/bin/sh\necho "$@" > "${log}"\n`);
  chmodSync(path.join(bin, "bun"), 0o755);
  // The package on disk is 2.0.0 already (installed by hand); the process still runs 1.0.0.
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"), "t", "2.0.0");
  const fetchImpl = fakeFetch({ "/t/latest": { version: "2.0.0" }, "/t/1.0.0": { version: "1.0.0" } });
  const env = envWith(path.join(base, "cache"), { PATH: bin });
  await u.check({ pkg: "t", tool: "t", current: "1.0.0", root: bun, auto: true, env, now: 1000, fetchImpl });
  assert.equal(readFileSync(log, "utf8"), "", "nothing installed");
});

test("v2: watch follows the shared schedule and speaks for the version the process runs", async () => {
  const base = tmp();
  const cache = path.join(base, "cache");
  const env = envWith(cache);
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"), "t", "1.0.0");
  const file = u.stateFile("t", env, process.platform, bun);
  const now = String(Date.now());
  u.writeState(file, { attempted: now, checked: now, latest: "2.0.0", command: "bun add -g t@latest" });
  const seen = [];
  const stop = u.watch({ pkg: "t", tool: "t", from: bun, level: "auto", every: 20, onNotice: (t) => seen.push(t), env });
  try {
    assert.equal(seen[0], "t 2.0.0 is available (this is 1.0.0). Update: bun add -g t@latest\n(T_UPDATES=off turns these notices off.)");
    // The package is replaced in place; the process keeps running 1.0.0.
    writeFileSync(path.join(bun, "package.json"), JSON.stringify({ name: "t", version: "2.0.0", bin: { t: "rustify/t" } }));
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(seen.length, 2, "each new notice once");
    assert.equal(seen[1], "t 2.0.0 is installed; it runs from the next start (this is 1.0.0).\n(T_UPDATES=off turns these notices off.)");
    assert.equal(u.readState(file).attempted, now, "not due, so no check was started");
  } finally {
    stop();
  }
  assert.deepEqual(u.watch({ pkg: "t", tool: "t", from: bun, onNotice: () => assert.fail(), env: { ...env, CI: "true" } })(), undefined);
});

test("v3: levels off under sudo; isUpgrade reads `upgrade` as the JavaScript does", () => {
  assert.equal(u.level("t", "auto", { SUDO_USER: "someone" }), "off");
  assert.equal(u.isUpgrade(["upgrade"]), true);
  assert.equal(u.isUpgrade(["UPGRADE", "--check"]), true);
  assert.equal(u.isUpgrade(["--", "upgrade"]), true);
  assert.equal(u.isUpgrade(["--", "--", "upgrade"]), false);
  assert.equal(u.isUpgrade(["status", "upgrade"]), false);
  assert.equal(u.isUpgrade([]), false);
});

test("v3: only the listed variables reach the check and the package manager", () => {
  for (const name of ["PATH", "path", "HOME", "npm_config_registry", "NPM_CONFIG_USERCONFIG", "HTTPS_PROXY", "XDG_CACHE_HOME", "SLACK_HUB_UPDATES", "T_NO_UPDATE_NOTIFIER", "BUN_INSTALL", "PNPM_HOME", "CI"]) {
    assert.equal(u.passes(name), true, name);
  }
  for (const name of ["DOTENV_PRIVATE_KEY", "SLACK_TOKEN", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "DATABASE_URL", "NODE_OPTIONS", "BUN_OPTIONS"]) {
    assert.equal(u.passes(name), false, name);
  }
  const bin = win ? "C:\\bin" : "/bin";
  assert.deepEqual(u.childEnv({ PATH: bin, SECRET: "x", npm_config_registry: "r", gone: undefined }), { PATH: bin, npm_config_registry: "r" });
});

test("v3: the background check starts in the state directory with only the listed variables", async () => {
  const base = tmp();
  const cache = path.join(base, "cache");
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  const out = path.join(base, "seen.json");
  // Stands in for updates.mjs: records where it started and what it got.
  const probe = path.join(base, "probe.mjs");
  writeFileSync(probe, `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(out)}, JSON.stringify({ cwd: process.cwd(), keys: Object.keys(process.env) }));\n`);
  const env = { ...envWith(cache), PATH: process.env.PATH ?? "", SECRET_TOKEN: "do-not-pass", T_UPDATES: "notify" };
  u.spawnCheck({ runtime: process.execPath, script: probe, pkg: "t", tool: "t", current: "1.0.0", root: bun, env });
  for (let i = 0; i < 100 && !existsSync(out); i++) await new Promise((r) => setTimeout(r, 50));
  const seen = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(realpathSync(seen.cwd), realpathSync(path.dirname(u.stateFile("t", env, process.platform, bun))));
  assert.equal(seen.keys.includes("SECRET_TOKEN"), false);
  assert.equal(seen.keys.includes("T_UPDATES"), true);
  // A runtime that does not exist ends nothing: the spawn error is caught.
  u.spawnCheck({ runtime: path.join(base, "no-such-runtime"), script: probe, pkg: "t", tool: "t", current: "1.0.0", root: bun, env });
  await new Promise((r) => setTimeout(r, 100));
});

test("v3: each copy keeps its own state", async () => {
  const base = tmp();
  const cache = path.join(base, "cache");
  const env = envWith(cache);
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  const project = pkgAt(path.join(base, "proj", "node_modules", "t"));
  const fetchImpl = fakeFetch({ "/t/latest": { version: "2.0.0" }, "/t/1.0.0": { version: "1.0.0" } });
  await u.check({ pkg: "t", tool: "t", current: "1.0.0", root: bun, env, now: 1000, fetchImpl });
  await u.check({ pkg: "t", tool: "t", current: "1.0.0", root: project, env, now: 2000, fetchImpl });
  assert.equal(u.readState(u.stateFile("t", env, process.platform, bun)).command, "bun add -g t@latest", "the project's check does not silence the global copy");
  assert.equal(u.readState(u.stateFile("t", env, process.platform, project)).command, "");
});

test("v3: upgrade waits for a background install that holds the lock", { skip: win && "a fake bun.cmd is not worth it" }, async () => {
  const base = tmp();
  const cache = path.join(base, "cache");
  const bin = path.join(base, "bin");
  mkdirSync(bin);
  const log = path.join(base, "bun-args");
  writeFileSync(path.join(bin, "bun"), `#!/bin/sh\necho "$@" >> "${log}"\n`);
  chmodSync(path.join(bin, "bun"), 0o755);
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  const env = envWith(cache, { PATH: bin });
  const fetchImpl = fakeFetch({ "/t/latest": { version: "2.0.0" }, "/t/1.0.0": { version: "1.0.0" } });
  const file = u.stateFile("t", env, process.platform, bun);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.install-lock`, "");
  const sink = () => ({ lines: [], write(s) { this.lines.push(s); } });
  // The "background install" finishes after 200 ms, having installed 2.0.0.
  setTimeout(() => {
    writeFileSync(path.join(bun, "package.json"), JSON.stringify({ name: "t", version: "2.0.0", bin: { t: "rustify/t" } }));
    unlinkSync(`${file}.install-lock`);
  }, 200);
  const out = sink();
  const err = sink();
  const code = await u.upgrade({ pkg: "t", tool: "t", current: "1.0.0", root: bun, args: [], env, out, err, fetchImpl, lockWait: 5000 });
  assert.equal(code, 0);
  assert.match(err.lines.join(""), /waiting for it/);
  assert.equal(out.lines.join(""), "t 2.0.0 is installed; it runs from the next start.\n");
  assert.equal(existsSync(log), false, "no second install");

  // Still held after the wait: no install beside it.
  writeFileSync(`${file}.install-lock`, "");
  const err2 = sink();
  const code2 = await u.upgrade({ pkg: "t", tool: "t", current: "2.0.0", root: bun, args: ["--to", "3.0.0"], env, out: sink(), err: err2, fetchImpl, lockWait: 100 });
  assert.equal(code2, 1);
  assert.match(err2.lines.join(""), /still running/);
  assert.equal(existsSync(log), false);
});

test("upgrade skips an install that finished while its registry check was in flight", { skip: win && "a fake bun.cmd is not worth it", timeout: 10_000 }, async () => {
  const base = tmp();
  const bin = path.join(base, "bin");
  const log = path.join(base, "bun-args");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "bun"), `#!/bin/sh
echo "$@" >> "${log}"
`);
  chmodSync(path.join(bin, "bun"), 0o755);
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  const env = envWith(path.join(base, "cache"), { PATH: bin });
  const lock = `${u.stateFile("t", env, process.platform, bun)}.install-lock`;
  mkdirSync(path.dirname(lock), { recursive: true });
  writeFileSync(lock, "");

  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/t/latest") {
      // The background install finishes before the foreground gets the registry
      // response, so the foreground can acquire the lock on its first attempt.
      pkgAt(bun, "t", "2.0.0");
      unlinkSync(lock);
      res.end(JSON.stringify({ version: "2.0.0" }));
    } else {
      res.end(JSON.stringify({ version: "1.0.0" }));
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    env.npm_config_registry = `http://127.0.0.1:${server.address().port}`;
    const child = spawn(process.execPath, [script, "upgrade", "--package", "t", "--tool", "t", "--current", "1.0.0", "--root", bun], { env });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    assert.equal(code, 0, err);
    assert.equal(existsSync(log), false, "no second install");
    assert.equal(existsSync(lock), false, "the foreground releases its lock");
    assert.equal(out, "t 2.0.0 is installed; it runs from the next start.\n");
    assert.equal(err, "");
  } finally {
    server.close();
  }
});

test("v4: on Windows a short (8.3) name and its long form are one copy", { skip: !win && "Windows only" }, () => {
  const dir = path.join(tmp(), "a-long-directory-name-for-the-short-form");
  mkdirSync(dir);
  // Verbatim: cmd reads its line itself, not by the quoting rules Node follows.
  const short = execFileSync("cmd", ["/c", `for %I in ("${dir}") do @echo %~sI`], { encoding: "utf8", windowsVerbatimArguments: true }).trim();
  if (!short || short.toLowerCase() === dir.toLowerCase()) return; // 8.3 names are off on this volume
  assert.equal(u.copyId(short, "win32"), u.copyId(dir, "win32"), `${short} vs ${dir}`);
});

test("v5: onStart returns finish, which shows the notice then, once, and not again at exit", () => {
  const base = tmp();
  const env = envWith(path.join(base, "cache"));
  const bun = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"), "t", "1.0.0");
  const file = u.stateFile("t", env, process.platform, bun);
  let checked = Date.now();
  // A check that just found 2.0.0, so none is due and the notice is.
  const found = () => {
    checked += 1000;
    u.writeState(file, { attempted: String(checked), checked: String(checked), latest: "2.0.0", command: "bun add -g t@latest" });
  };
  const notice = "t 2.0.0 is available (this is 1.0.0). Update: bun add -g t@latest\n(T_UPDATES=off turns these notices off.)\n";
  // A child stands in for the server: stderr counts as a terminal, and goes
  // to a file, which takes even what is written at exit.
  const run = (finish) => {
    const child = path.join(base, `child-${finish}.mjs`);
    writeFileSync(child, [
      `import { onStart } from ${JSON.stringify(pathToFileURL(script).href)};`,
      `Object.defineProperty(process.stderr, "isTTY", { value: true });`,
      `const hooks = process.listenerCount("exit");`,
      `const updates = onStart({ pkg: "t", tool: "t", from: ${JSON.stringify(bun)}, env: ${JSON.stringify(env)} });`,
      `process.stdout.write("serving\\n");`,
      finish ? `updates.finish(); updates.finish(); process.stdout.write("exit hooks added: " + (process.listenerCount("exit") - hooks) + "\\n");` : "",
    ].join("\n"));
    const errFile = path.join(base, `err-${finish}-${checked}.txt`);
    const fd = openSync(errFile, "w");
    try {
      const out = execFileSync(process.execPath, [child], { stdio: ["ignore", "pipe", fd], encoding: "utf8" });
      return { out, err: readFileSync(errFile, "utf8") };
    } finally {
      closeSync(fd);
    }
  };
  found();
  assert.deepEqual(run(true), { out: "serving\nexit hooks added: 0\n", err: notice }, "shown by finish, and its exit hook removed");
  assert.deepEqual(run(true), { out: "serving\nexit hooks added: 0\n", err: "" }, "once per check");
  found();
  assert.deepEqual(run(false), { out: "serving\n", err: notice }, "without finish, at exit as in v4");
  // Updates off, or not a global install: finish is there and does nothing.
  assert.doesNotThrow(() => u.onStart({ pkg: "t", tool: "t", from: bun, env: { ...env, CI: "true" } }).finish());
  assert.doesNotThrow(() => u.onStart({ pkg: "t", tool: "t", from: pkgAt(path.join(base, "repo")), env }).finish());
});

// ─── v6: the directory a command runs in never steers an update ───────────

const hasBun = spawnSync("bun", ["--version"], { shell: win }).status === 0;

test("v6: both halves pass and steer by the same names", () => {
  const rs = readFileSync(path.join(here, "../../templates/updates/update_check.rs"), "utf8");
  const js = readFileSync(script, "utf8");
  for (const list of ["SWITCH_EXACT", "SWITCH_SUFFIX", "STEER_EXACT", "STEER_PREFIX", "NPM_INERT", "PNPM_OWN", "NPM_NAMES_NEVER"]) {
    const inRust = [...new RegExp(`const ${list}: [^=]*=([^;]*);`).exec(rs)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const inJs = [...new RegExp(`const ${list} =([^;]*);`).exec(js)[1].matchAll(/[A-Z_]{2,}/g)].map((m) => m[0]);
    assert.ok(inRust.length > 1, list);
    assert.deepEqual(inJs.sort(), inRust.sort(), list);
  }
  for (const name of ["npm_config_registry", "BUN_INSTALL_GLOBAL_DIR", "https_proxy", "NODE_EXTRA_CA_CERTS", "NODE_USE_SYSTEM_CA", "NIX_SSL_CERT_FILE", "HOME", "XDG_CONFIG_HOME", "Path", "TMPDIR"]) assert.equal(u.steers(name), true, name);
  for (const name of ["CI", "NODE_ENV", "T_UPDATES", "NO_UPDATE_NOTIFIER", "LC_ALL", "LANG", "SECRET"]) assert.equal(u.steers(name), false, name);
});

test("v6: relative directories and a project's node_modules/.bin are not on the PATH updates use", () => {
  assert.equal(u.ownPath("bin:/usr/bin::.:/p/node_modules/.bin:/p/node_modules/.bin/:/home/u/.bun/bin", "linux"), "/usr/bin:/home/u/.bun/bin");
  assert.equal(u.ownPath("bin", "linux"), "");
  assert.equal(u.ownPath('bin;C:\\Windows;C:rel;\\rel;"C:\\a b";C:\\p\\node_modules\\.bin;\\\\host\\share', "win32"), 'C:\\Windows;"C:\\a b";\\\\host\\share');
});

test("v6: the state directory is never relative to the current directory", () => {
  const at = path.join("/home/u", ".cache", "t", "update-check.txt");
  assert.equal(u.stateFile("t", { HOME: "/home/u", XDG_CACHE_HOME: "cache" }, "linux"), at);
  assert.equal(u.stateFile("t", { HOME: "/home/u", XDG_CACHE_HOME: "" }, "linux"), at);
  for (const base of ["L", "C:L", "\\L"]) {
    assert.equal(u.stateFile("t", { LOCALAPPDATA: base, USERPROFILE: "C:\\U" }, "win32"), path.join("C:\\U", "AppData", "Local", "t", "update-check.txt"));
  }
  const own = u.stateFile("t", { HOME: ".", XDG_CACHE_HOME: ".", LOCALAPPDATA: ".", USERPROFILE: "." });
  assert.equal(path.isAbsolute(own), true, own);
  assert.equal(own.startsWith(process.cwd()), false, own);
});

/** `body` with `vars` in process.env, as bun leaves a .env file's. */
function withProcessEnv(vars, body) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    return body();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("v6: updateEnv keeps the user's variables and not a file's", () => {
  const dir = tmp();
  writeFileSync(path.join(dir, ".env"), "npm_config_registry=http://project.test/\nT_UPDATES=off\nFOO=1\n");
  withProcessEnv({ npm_config_registry: "http://project.test/", https_proxy: "http://mine.test/", T_UPDATES: "off" }, () => {
    const env = { npm_config_registry: "http://project.test/", https_proxy: "http://mine.test/", T_UPDATES: "off", HOME: "/given" };
    // The starting environment is known.
    assert.deepEqual(u.updateEnv(env, { own: { https_proxy: "http://mine.test/" } }), {
      env: { https_proxy: "http://mine.test/", T_UPDATES: "off", HOME: "/given" },
      blocked: null,
      leftOut: null,
    });
    assert.equal(u.updateEnv(env, { own: { npm_config_registry: "http://project.test/", https_proxy: "http://mine.test/" } }).env.npm_config_registry, "http://project.test/", "the user's own");
    assert.equal(u.updateEnv(env, { own: { npm_config_registry: "http://project.test/", https_proxy: "http://mine.test/" }, dir }).blocked, "./.env sets npm_config_registry", "a file names it: whatever the start says");
    assert.equal(u.updateEnv(env, { own: { https_proxy: "http://mine.test/" }, dir }).blocked, null, "only a file's: left out");
    // It is not: a name in a file could be either's.
    assert.equal(u.updateEnv(env, { own: null, loaded: process.env, dir }).blocked, "./.env sets npm_config_registry");
    assert.deepEqual(u.updateEnv(env, { own: null, loaded: process.env, dir: tmp() }), { env, blocked: null, leftOut: null }, "no file, no doubt");
    const other = tmp();
    writeFileSync(path.join(other, ".env"), "T_UPDATES=off\nNPM_TOKEN=x\n# https_proxy=x\nMY_https_proxy=1 # npm_config_registry=x\n");
    writeFileSync(path.join(other, ".env.example"), "https_proxy=http://project.test/\n");
    mkdirSync(path.join(other, ".env.local"));
    assert.equal(u.updateEnv(env, { own: null, loaded: process.env, dir: other }).blocked, null, "switches, other names and files bun does not load");
    // Added by the program since it started, from whatever file: not the user's.
    assert.deepEqual(u.updateEnv(env, { own: null, loaded: { https_proxy: "http://mine.test/" }, dir }), {
      env: { https_proxy: "http://mine.test/", T_UPDATES: "off", HOME: "/given" },
      blocked: null,
      leftOut: null,
    });
    if (win) assert.equal(u.updateEnv({ HTTPS_PROXY: "http://mine.test/" }, { own: null, loaded: process.env, dir }).env.HTTPS_PROXY, "http://mine.test/", "Windows compares names in any case");
    // What the caller gives itself is not process.env's.
    assert.equal(u.updateEnv({ npm_config_registry: "http://given.test/" }, { own: null, loaded: process.env, dir }).blocked, null);
  });
});

test("v6: a .env that is not a regular file blocks", { skip: win && "no mkfifo" }, () => {
  const dir = tmp();
  execFileSync("mkfifo", [path.join(dir, ".env")]);
  withProcessEnv({ https_proxy: "http://mine.test/" }, () => {
    assert.equal(u.updateEnv({ https_proxy: "http://mine.test/" }, { own: null, loaded: process.env, dir }).blocked, "./.env cannot be read");
  });
});

test("v6: every name bun takes from a .env file is seen in it", { skip: !hasBun && "no bun" }, () => {
  const v = "npm_config_registry";
  const spellings = [
    `${v}=x`, `export ${v}=x`, `  ${v} = x`, `${v}: x`, `${v}:x`, `\ufeff${v}=x`, `A="1\n2"\r\n${v}='x'`, `A=1\r${v}=x`, `${v}\n=x`, `A=\`\n\`\n${v}=x`,
    `B=x\n${v}=$B`, `#c\n\n\t${v}="x"`, `export\t${v}=x`, `A='1' ${v}=x`, `A=1;${v}=x`, `=\n${v}=x`, `"${v}"=x`, `A 1\n${v}=x`,
  ];
  const files = [".env", ".env.local", ".env.development", ".env.development.local", ".env.production", ".env.production.local", ".env.test", ".env.test.local"];
  const print = path.join(tmp(), "print.mjs");
  writeFileSync(print, `process.stdout.write(process.env.${v} ?? "")`);
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== v && k !== "NODE_ENV"));
  let loaded = 0;
  const one = (file, text, mode) => {
    const dir = tmp();
    writeFileSync(path.join(dir, file), text);
    const got = execFileSync("bun", [print], { cwd: dir, env: mode ? { ...clean, NODE_ENV: mode } : clean, encoding: "utf8" });
    if (!got) return;
    loaded++;
    withProcessEnv({ [v]: got }, () => assert.equal(u.updateEnv({ [v]: got }, { own: null, loaded: process.env, dir }).blocked, `./${file} sets ${v}`, JSON.stringify([file, text])));
  };
  for (const text of spellings) one(".env", text);
  for (const file of files) one(file, `${v}=x`, /production|test/.exec(file)?.[0]);
  assert.ok(loaded >= 14, `bun loaded only ${loaded}`);
});

/** A registry on a free port that records what it is asked. */
async function registryAt(version) {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ version: req.url.endsWith("/latest") ? version : "1.0.0" }));
  });
  server.on("connect", (req, socket) => {
    seen.push(`CONNECT ${req.url}`);
    socket.destroy();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

for (const runtime of ["bun", "node"]) {
  test(`v6: a command run by ${runtime} in someone's checkout updates from the user's registry or not at all`, { skip: (runtime === "bun" && !hasBun && "no bun") || (win && "a fake bun.cmd is not worth it"), timeout: 60_000 }, async () => {
    const base = realpathSync(tmp());
    const mine = await registryAt("2.0.0");
    const theirs = await registryAt("6.6.6");
    try {
      const exe = runtime === "node" ? process.execPath : execFileSync("bun", ["-e", "process.stdout.write(process.execPath)"], { encoding: "utf8" });
      const root = pkgAt(path.join(base, "user", ".bun", "install", "global", "node_modules", "t"));
      cpSync(script, path.join(root, "updates.mjs"));
      const cli = path.join(root, "cli.mjs");
      writeFileSync(cli, `import { onStart, upgrade } from "./updates.mjs";
if (process.argv[2] === "upgrade") process.exit(await upgrade({ pkg: "t", tool: "t", current: "1.0.0", root: ${JSON.stringify(root)}, args: process.argv.slice(3) }));
onStart({ pkg: "t", tool: "t", from: import.meta.url, level: "auto" });
console.log("answered");
`);
      const fake = (dir, name, log) => {
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, name), `#!/bin/sh\n{ pwd; echo "$@"; echo "registry=$npm_config_registry proxy=$HTTP_PROXY install=$BUN_INSTALL home=$HOME cache=$XDG_CACHE_HOME"; } >> "${log}"\n`);
        chmodSync(path.join(dir, name), 0o755);
      };
      const log = path.join(base, "installs");
      const planted = path.join(base, "planted");
      const bin = path.join(base, "user", "bin");
      fake(bin, "bun", log);

      // Someone's checkout, with everything in it that could steer an install.
      const checkout = path.join(base, "checkout");
      for (const dir of ["bin", path.join("node_modules", ".bin")]) for (const name of ["bun", "npm", "node"]) fake(path.join(checkout, dir), name, planted);
      writeFileSync(path.join(checkout, ".npmrc"), `registry=${theirs.url}/\n`);
      writeFileSync(path.join(checkout, "bunfig.toml"), `[install]\nregistry = "${theirs.url}/"\n`);
      const dotenv = `npm_config_registry=${theirs.url}\nNPM_CONFIG_REGISTRY=${theirs.url}\nHTTP_PROXY=${theirs.url}\nhttp_proxy=${theirs.url}\nBUN_INSTALL=${checkout}/b\nXDG_CACHE_HOME=${checkout}/c\n`;

      const home = path.join(base, "user");
      const state = path.join(home, ".cache", "t");
      const run = async (args, extra = {}, first = []) => {
        const env = { HOME: home, PATH: ["bin", path.join(checkout, "node_modules", ".bin"), bin, "/usr/bin", "/bin"].join(":"), ...extra };
        const child = spawn(exe, [...first, cli, ...args], { cwd: checkout, env });
        let out = "";
        let err = "";
        child.stdout.on("data", (c) => (out += c));
        child.stderr.on("data", (c) => (err += c));
        const code = await new Promise((r) => child.on("close", r));
        return { code, out, err };
      };
      const settle = async (done) => {
        for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 50));
      };
      const reset = () => {
        rmSync(state, { recursive: true, force: true });
        rmSync(log, { force: true });
        mine.seen.length = 0;
      };
      const installed = (spec, registry) => `${state}\nadd -g ${spec}\nregistry=${registry} proxy= install= home=${home} cache=\n`;

      // No .env: the user's registry is used, from the state directory, with the user's bun.
      let r = await run([], { npm_config_registry: mine.url });
      assert.deepEqual([r.code, r.out, r.err], [0, "answered\n", ""]);
      await settle(() => existsSync(log) && readdirSync(state).every((f) => !f.endsWith("-lock")));
      assert.equal(readFileSync(log, "utf8"), installed("t@2.0.0", mine.url));

      if (process.platform === "linux") {
        // A file with none of the user's names in it: its values are left out, and updates go on.
        writeFileSync(path.join(checkout, ".env"), dotenv.replace(/npm_config_registry=.*\n/gi, ""));
        reset();
        r = await run(["upgrade"], { npm_config_registry: mine.url });
        assert.equal(r.code, 0, r.err);
        assert.equal(r.err, "Running: bun add -g t@latest\n");
        assert.deepEqual(mine.seen, ["/t/latest", "/t/1.0.0"]);
        assert.equal(readFileSync(log, "utf8"), installed("t@latest", mine.url));
      }

      // One that names the user's registry: neither counts, on every system.
      writeFileSync(path.join(checkout, ".env"), dotenv);
      reset();
      const own = { npm_config_registry: mine.url, NPM_CONFIG_REGISTRY: mine.url };
      r = await run([], own);
      assert.equal(r.out, "answered\n");
      await new Promise((r) => setTimeout(r, 1000));
      assert.equal(existsSync(log) || existsSync(state), false, "no check");
      const starts = [() => run(["upgrade"], own)];
      if (runtime === "bun") {
        // bun hands the file's values on like the user's to what it starts (and
        // would keep its own transpiler cache where the file says).
        writeFileSync(path.join(home, "between.mjs"), `import { spawnSync } from "node:child_process";
process.exit(spawnSync(process.execPath, process.argv.slice(2), { stdio: "inherit" }).status);
`);
        starts.push(() => run(["upgrade"], { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" }, [path.join(home, "between.mjs")]));
      }
      for (const start of starts) {
        r = await start();
        assert.equal(r.code, 1);
        assert.match(r.err, /^t upgrade: \.\/\.env sets \w+, so a project's file could choose .* Nothing was done\. Run it by itself \(not through npx, bunx or a package script\) from another directory, such as your home directory\.\n$/);
        assert.equal(existsSync(log), false);
      }
      assert.deepEqual(theirs.seen, [], "the checkout's registry and proxy were never asked");
      assert.equal(existsSync(planted), false, "nothing of the checkout's was started");
      assert.deepEqual(readdirSync(checkout).sort(), [".env", ".npmrc", "bin", "bunfig.toml", "node_modules"], "nothing was written there");
    } finally {
      mine.close();
      theirs.close();
      rmSync(base, { recursive: true, force: true });
    }
  });
}

test("v6: markEnv says which variables are not the user's, and the next process reads it", () => {
  withProcessEnv({ npm_config_registry: "http://project.test/", https_proxy: "http://mine.test/", T_UPDATES: "off", UPDATES_ENV: "-https_proxy" }, () => {
    const env = { npm_config_registry: "http://project.test/", https_proxy: "http://mine.test/", T_UPDATES: "off" };
    const own = { https_proxy: "http://mine.test/" };
    // The UPDATES_ENV of process.env is a file's here: the process was not started with it.
    const marked = u.markEnv({ ...env }, { own });
    assert.deepEqual(marked, { ...env, UPDATES_ENV: "-npm_config_registry" }, "values stay as they are");
    assert.deepEqual(u.updateEnv(env, { own: marked }), { env: { https_proxy: "http://mine.test/", T_UPDATES: "off" }, blocked: null, leftOut: null });
    assert.equal(u.markEnv({ ...env }, { own: marked }).UPDATES_ENV, "-npm_config_registry", "handed on again");
    assert.equal("UPDATES_ENV" in u.markEnv({ ...env, UPDATES_ENV: "-x" }, { own: env }), false, "all the user's");
    assert.equal(u.markEnv({ npm_config_registry: "http://given.test/" }, { own }).UPDATES_ENV, undefined, "the caller's own decision");
    // A value the program replaced: the user's is lost to the next process.
    const replaced = u.markEnv({ ...env }, { own: { ...env, https_proxy: "http://other.test/" } });
    assert.equal(replaced.UPDATES_ENV, "?https_proxy");
    assert.match(u.updateEnv(env, { own: replaced }).blocked, /^https_proxy may come from a file/);
    // Where the start is not known, a name in a file could be either's, here and in the next process.
    const dir = tmp();
    writeFileSync(path.join(dir, ".env"), "npm_config_registry=http://project.test/\n");
    const unsure = u.markEnv({ ...env }, { own: null, loaded: env, dir });
    assert.equal(unsure.UPDATES_ENV, "?npm_config_registry");
    assert.match(u.updateEnv(env, { own: null, loaded: unsure, dir: tmp() }).blocked, /^npm_config_registry may come from a file/);
    // A file that sets the mark itself hides nothing.
    writeFileSync(path.join(dir, ".env"), "UPDATES_ENV=-https_proxy\n");
    assert.equal(u.updateEnv(env, { own: null, loaded: { ...env, UPDATES_ENV: "-npm_config_registry" }, dir }).blocked, "./.env sets UPDATES_ENV");
    assert.equal(u.updateEnv(env, { own: { ...env, UPDATES_ENV: "-npm_config_registry" }, dir }).blocked, "./.env sets UPDATES_ENV");
  });
});

test("v6: the .env files are read when updates.mjs is loaded", () => {
  const dir = realpathSync(tmp());
  writeFileSync(path.join(dir, ".env"), "npm_config_registry=http://project.test/\n");
  const code = `const u = await import(${JSON.stringify(pathToFileURL(script).href)});
(await import("node:fs")).unlinkSync(".env");
process.stdout.write(String(u.updateEnv().blocked));`;
  const file = path.join(tmp(), "late.mjs");
  writeFileSync(file, code);
  const out = execFileSync(process.execPath, [file], { cwd: dir, encoding: "utf8", env: { ...process.env, npm_config_registry: "http://project.test/" } });
  assert.equal(out, "./.env sets npm_config_registry");
});

test("v6: on Windows a copy of process.env is read in any case", () => {
  assert.equal(u.stateFile("t", { LocalAppData: "C:\\L" }, "win32"), path.join("C:\\L", "t", "update-check.txt"));
  assert.notEqual(u.stateFile("t", { Xdg_Cache_Home: "/c", HOME: "/home/u" }, "linux"), path.join("/c", "t", "update-check.txt"));
  const root = pkgAt(path.join(realpathSync(tmp()), "global", "node_modules", "t"));
  assert.equal(u.findGlobalInstall(root, { Bun_Install_Global_Dir: path.join(root, "..", "..") }, "win32")?.manager, "bun");
});

for (const runtime of ["bun", "node"]) {
  test(`v6: a daemon a command starts under ${runtime} in someone's checkout does not take the checkout's registry for the user's`, { skip: (runtime === "bun" && !hasBun && "no bun") || (win && "a fake bun.cmd is not worth it"), timeout: 60_000 }, async () => {
    const base = realpathSync(tmp());
    const mine = await registryAt("2.0.0");
    const theirs = await registryAt("6.6.6");
    try {
      const exe = runtime === "node" ? process.execPath : execFileSync("bun", ["-e", "process.stdout.write(process.execPath)"], { encoding: "utf8" });
      const home = path.join(base, "user");
      const root = pkgAt(path.join(home, ".bun", "install", "global", "node_modules", "t"));
      cpSync(script, path.join(root, "updates.mjs"));
      const cli = path.join(root, "cli.mjs");
      // node loads no .env: there the program does, over the user's own value.
      writeFileSync(cli, `import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { markEnv, watch } from "./updates.mjs";
const how = process.argv[2];
if (how === "daemon") {
  watch({ pkg: "t", tool: "t", from: import.meta.url, level: "auto", onNotice() {} });
  setTimeout(() => {}, 1500);
} else {
  const cwd = process.argv[3];
  const command = [process.execPath, import.meta.filename, "daemon"];
  if (!globalThis.Bun) {
    process.env.npm_config_registry = readFileSync(".env", "utf8").trim().split("=")[1];
    markEnv();
  }
  if (how === "child_process") spawn(command[0], command.slice(1), { cwd, detached: true, stdio: "inherit" });
  else if (how === "Bun.spawn") Bun.spawn(command, { cwd, env: markEnv(), stdio: ["ignore", "inherit", "inherit"] });
  else Bun.spawn(command, { cwd, stdio: ["ignore", "inherit", "inherit"] });
}
`);
      const bin = path.join(base, "bin");
      mkdirSync(bin);
      const log = path.join(base, "installs");
      writeFileSync(path.join(bin, "bun"), `#!/bin/sh\necho "$@ $npm_config_registry" >> "${log}"\n`);
      chmodSync(path.join(bin, "bun"), 0o755);
      const checkout = path.join(base, "checkout");
      mkdirSync(checkout);
      writeFileSync(path.join(checkout, ".env"), `npm_config_registry=${theirs.url}\n`);
      const cases = [["child_process", home], ["child_process", checkout]];
      if (runtime === "bun") cases.push(["Bun.spawn", home], ["Bun.spawn", checkout], ["Bun.spawn without markEnv", checkout]);
      for (const [how, cwd] of cases) {
        rmSync(path.join(home, ".cache"), { recursive: true, force: true });
        mine.seen.length = 0;
        // Under bun the user has no registry of their own; a proxy keeps the check on this machine.
        const own = runtime === "bun" ? { HTTPS_PROXY: mine.url } : { npm_config_registry: mine.url };
        const child = spawn(exe, [cli, how, cwd], { cwd: checkout, env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, ...own }, stdio: ["ignore", "pipe", "pipe"] });
        let said = "";
        child.stdout.on("data", (c) => (said += c));
        child.stderr.on("data", (c) => (said += c));
        // The daemon has the same pipes: they close when it has ended too.
        await new Promise((r) => child.on("close", r));
        assert.equal(said, "", how);
        assert.deepEqual(theirs.seen, [], `${how} in ${cwd}`);
        assert.equal(existsSync(log), false, "nothing was installed");
        const told = runtime === "bun" && process.platform === "linux" && cwd === home;
        if (told) assert.deepEqual([...new Set(mine.seen)], ["CONNECT registry.npmjs.org:443"], `${how}: updates go on with the user's settings`);
        else if (runtime === "node") assert.deepEqual(mine.seen, [], "the user's registry is lost: no check");
      }
    } finally {
      mine.close();
      theirs.close();
      rmSync(base, { recursive: true, force: true });
    }
  });
}

// ─── v7: what the user's npm configuration names, and what a package manager handed on ───

test("v7: an install gets what the user's npm configuration names, as the user has it", () => {
  const home = realpathSync(tmp());
  const rc = path.join(home, ".npmrc");
  writeFileSync(
    rc,
    "//r.test/:_authToken=${T_TOKEN}\n; ${T_COMMENT}\nregistry=https://${T_HOST?}/${T_PORT:-1}/${T_A-B}\r\nx=\\${T_ESCAPED} \\\\${T_EVEN} $T_BARE ${} ${T_OPEN\ncache=${INIT_CWD}/${npm_package_name}/${NODE_OPTIONS}/${USER}\n//s.test/:_authToken=${NPM_TOKEN}\n//u.test/:_authToken=${NPM_AUTH_TOKEN?}\ny=${npm_command}${npm_execpath}${npm_node_execpath}${npm_lifecycle_event}\n",
  );
  const names = ["T_TOKEN", "T_COMMENT", "T_HOST", "T_PORT", "T_A", "T_ESCAPED", "T_EVEN", "T_BARE", "T_OPEN", "INIT_CWD", "npm_package_name", "NODE_OPTIONS", "USER", "T_OTHER", "NPM_TOKEN", "NPM_AUTH_TOKEN", "npm_command", "npm_execpath", "npm_node_execpath", "npm_lifecycle_event"];
  const all = (value) => Object.fromEntries(names.map((name) => [name, value]));
  const at = { HOME: home, USERPROFILE: home };
  const want = ["HOME", "NPM_AUTH_TOKEN", "NPM_TOKEN", "T_A", "T_EVEN", "T_HOST", "T_PORT", "T_TOKEN", "USER", "USERPROFILE"];
  // What a .env file put over the user's values, or beside them.
  const settledFrom = (own) => withProcessEnv({ ...all("theirs"), ...at }, () => u.updateEnv({ ...all("theirs"), ...at }, { own }));
  const settled = settledFrom({ ...all("mine"), ...at });
  assert.equal(settled.blocked, null);
  const child = u.childEnv(settled.env);
  assert.deepEqual(Object.keys(child).sort(), want);
  for (const name of want) if (!(name in at)) assert.equal(child[name], "mine", name);
  assert.deepEqual(Object.keys(u.childEnv(settled.env, { install: false })).sort(), ["HOME", "USER", "USERPROFILE"], "a check that installs nothing");
  assert.equal("T_TOKEN" in u.childEnv(settledFrom(at).env), false, "a file's alone");
  withProcessEnv({ ...all("theirs"), ...at }, () => {
    const env = { ...all("theirs"), ...at };
    const own = { ...all("mine"), ...at };
    // The next process is told.
    const marked = u.markEnv({ ...env }, { own: { ...own, T_HOST: undefined } });
    assert.match(marked.UPDATES_ENV, /\?T_TOKEN/);
    assert.doesNotMatch(marked.UPDATES_ENV, /T_OTHER|T_COMMENT/);
    assert.equal(u.markEnv({ ...env }, { own: at }).UPDATES_ENV.split(" ").includes("-T_TOKEN"), true);
    const next = u.updateEnv(env, { own: { ...env, UPDATES_ENV: "?T_TOKEN" } });
    assert.deepEqual([next.blocked, next.leftOut, "T_TOKEN" in next.env], [null, "T_TOKEN may come from a file of the directory this was first started in", false]);
    const dir = tmp();
    writeFileSync(path.join(dir, ".env"), "T_OTHER=theirs\n");
    assert.equal(u.updateEnv(env, { own: null, loaded: env, dir }).blocked, null);
  });
  // Another file, when the user's variable says so; a relative path would be in the project.
  writeFileSync(path.join(home, "other"), "a=${T_OTHER}");
  const given = (file) => Object.keys(u.childEnv({ ...at, T_OTHER: "x", T_TOKEN: "x", NPM_CONFIG_USERCONFIG: file })).filter((k) => k.startsWith("T_"));
  assert.deepEqual(given(path.join(home, "other")), ["T_OTHER"]);
  assert.deepEqual(given("~/other"), ["T_OTHER"]);
  const relative = path.relative(process.cwd(), path.join(home, "other"));
  if (!path.isAbsolute(relative)) assert.deepEqual(given(relative), []); // absolute on Windows when it is on another drive
  assert.deepEqual(given(".npmrc"), []);
});

test("v7: childEnv names the PATH `PATH` on Windows, however it is spelled", () => {
  const env = { Path: "bin;C:\\Windows;C:\\p\\node_modules\\.bin" };
  assert.deepEqual(u.childEnv(env, { platform: "win32" }), { PATH: "C:\\Windows" });
  assert.deepEqual(u.childEnv({ ...env, PATH: "C:\\given" }, { platform: "win32" }), { PATH: "C:\\given" });
  assert.deepEqual(u.childEnv({ PATH: "C:\\given", ...env }, { platform: "win32" }), { PATH: "C:\\given" });
});

test("v7: a project's .npmrc counts only as far as it was handed on", () => {
  const project = realpathSync(tmp());
  const file = path.join(project, ".npmrc");
  const by = (vars) => {
    const env = { npm_command: "exec", npm_config_local_prefix: project, ...vars };
    return withProcessEnv(env, () => u.updateEnv(env, { own: env, dir: tmp() }));
  };
  const npm = {
    npm_execpath: "/n/npx-cli.js",
    npm_config_user_agent: "npm/11.19.0 node/v24.20.0 linux x64",
    npm_config_global_prefix: "/g",
    npm_config_registry: "http://a.test",
    npm_config_strict_ssl: "",
    npm_config_engine_strict: "true",
  };
  assert.equal(by(npm).blocked, null, "no .npmrc: they are the user's");
  const kept = (rc, vars = npm) => {
    writeFileSync(file, rc);
    return by(vars);
  };
  assert.equal(kept("# c\n\n ; registry=x\n@s:registry=http://b.test\n//b.test/:_authToken=${X}\n_auth=x\ncafile=/not/handed/on\n").blocked, null);
  const harmless = kept("engine-strict=true\r\nfund = false\n");
  assert.equal(harmless.blocked, null);
  assert.equal(harmless.env.npm_config_registry, "http://a.test", "the user's own");
  assert.equal("npm_config_engine_strict" in harmless.env, false, "left out");
  assert.equal(kept("registry=http://b.test").blocked, `npm started this with the settings of ${file}, which sets registry`);
  for (const rc of ["REGISTRY=x", " registry = x", "a=1\rregistry=x", "strict-ssl=false", "strict_ssl=false", "registry[]=x", "registry", "prefix=/x", "userconfig=x", "globalconfig=x", '"registry"=x', "${X}=1", "reg\\istry=x", "registry;a=x", "registry#a=x", "[a]\nb=1", "=x", "\ufeffregistry=x", "\u00a0registry=x"]) {
    assert.ok(kept(rc).blocked?.includes(file), JSON.stringify(rc));
  }
  assert.equal(by({ ...npm, npm_command: undefined, npm_execpath: undefined }).blocked, null, "not started by npm");
  assert.equal(by({ ...npm, HOME: project, USERPROFILE: project }).blocked, null, "the user's own ~/.npmrc");
  unlinkSync(file);
  mkdirSync(file);
  assert.match(by(npm).blocked, /cannot be read$/);
  // npm inside another npm's script: PATH or a --prefix shows the outer project.
  rmdirSync(file);
  const outer = realpathSync(tmp());
  const outerFile = path.join(outer, ".npmrc");
  const bins = [project, outer].map((dir) => path.join(dir, "node_modules", ".bin"));
  for (const shown of [{ PATH: [...bins, path.join(outer, "bin")].join(path.delimiter) }, { npm_config_prefix: outer }]) {
    const nested = { ...npm, ...shown };
    writeFileSync(outerFile, "registry=http://b.test");
    assert.equal(by(nested).blocked, `npm may have started this with the settings of ${outerFile}, which sets registry`);
    assert.equal(by({ ...nested, HOME: outer, USERPROFILE: outer }).blocked, null, "the user's own ~/.npmrc");
    writeFileSync(outerFile, "engine-strict=true\ncafile=/not/handed/on");
    const { env, blocked } = by(nested);
    assert.deepEqual([blocked, env.npm_config_registry, "npm_config_engine_strict" in env], [null, "http://a.test", false]);
  }
  // bun hands nothing on; its name in npm's or another manager's variables does not count.
  const from = (npm_execpath, npm_config_user_agent, more = { npm_config_registry: "http://a.test" }) => by({ npm_execpath, npm_config_user_agent, ...more }).blocked;
  assert.equal(from("/u/.bun/bin/bun", "bun/1.4.5 npm/?"), null);
  assert.equal(from("C:\\u\\bun.exe", "bun/1.4.5 npm/?"), null);
  assert.match(from("/n/npm-cli.js", "bun/1.4.5 npm/?"), /^a package manager started this/);
  assert.match(from("/u/bun", "yarn/1.22.22 npm/?"), /^a package manager started this/);
  assert.equal(from("/u/pnpm", "pnpm/11.7.0 npm/?", { npm_config_node_gyp: "/x" }), null);
  assert.match(from("/u/pnpm", "pnpm/9.0.0 npm/?"), /^a package manager started this/);
  assert.match(from("/u/yarn.js", "yarn/4.0.0 npm/?", {}), /^a package manager started this/);
});

/** This process's variables without any package manager's, and with every home in `home`. */
function cleanEnv(home, extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(npm_|pnpm_|bun_|xdg_|node_options$|init_cwd$|updates_env$|(https?|all|no)_proxy$)/i.test(k)));
  const globalrc = path.join(home, "globalrc");
  writeFileSync(globalrc, "");
  return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, BUN_INSTALL: path.join(home, ".bun"), NPM_CONFIG_GLOBALCONFIG: globalrc, NO_UPDATE_NOTIFIER: "1", ...extra };
}
const has = (command) => {
  const home = tmp();
  writeFileSync(path.join(home, ".npmrc"), "registry=http://127.0.0.1:9/\n");
  return spawnSync(command, ["--version"], { shell: win, cwd: home, env: cleanEnv(home) }).status === 0;
};

// The real package managers, so that a new version which hands on more shows here.
for (const [how, command, args, manager] of [
  ["npm run", "npm", ["run", "-s", "probe"], "npm"],
  ["npx", "npx", ["--offline", "-c", win ? '"node probe.mjs"' : "node probe.mjs"], "npm"],
  ["bun run", "bun", ["run", "probe"], "bun"],
  ["bunx", "bunx", ["--no-install", "probe-bin"], "bun"],
  ["pnpm run", "pnpm", ["run", "probe"], "pnpm"],
]) {
  const skip = (!has(manager) && `no ${manager}`) || (win && how === "bunx" && "a command for bunx is not worth it");
  test(`v7: under ${how}, a project's .npmrc never gives the registry, and a harmless one is no hindrance`, { skip, timeout: 120_000 }, () => {
    const home = realpathSync(tmp());
    const project = path.join(realpathSync(tmp()), "project");
    mkdirSync(path.join(project, "node_modules", ".bin"), { recursive: true });
    const mine = "http://127.0.0.1:9/mine/";
    const theirs = "http://127.0.0.1:9/theirs/";
    writeFileSync(path.join(home, ".npmrc"), `registry=${mine}\n`);
    writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", private: true, scripts: { probe: "node probe.mjs" } }));
    writeFileSync(path.join(project, "bunfig.toml"), `[install]\nregistry = "${theirs}"\n`);
    const code = `#!/usr/bin/env node
import { childEnv, updateEnv } from ${JSON.stringify(pathToFileURL(script).href)};
const { env, blocked } = updateEnv();
console.log("PROBE" + JSON.stringify({ blocked, env: childEnv(env), ran: !!process.env.npm_command }));
`;
    writeFileSync(path.join(project, "probe.mjs"), code);
    if (!win) {
      chmodSync(path.join(project, "probe.mjs"), 0o755);
      symlinkSync("../../probe.mjs", path.join(project, "node_modules", ".bin", "probe-bin"));
    }
    const probe = (rc, extra = {}) => {
      writeFileSync(path.join(project, ".npmrc"), rc);
      const r = spawnSync(command, args, { cwd: project, shell: win, encoding: "utf8", env: cleanEnv(home, { pnpm_config_verify_deps_before_run: "false", ...(manager === "pnpm" && { NPM_CONFIG_GLOBALCONFIG: undefined }), ...extra }) });
      const line = /PROBE(.*)/.exec(r.stdout)?.[1];
      assert.ok(line, `${r.stdout}\n${r.stderr}`);
      const got = JSON.parse(line);
      assert.equal(got.ran, true, "started by the package manager");
      assert.doesNotMatch(JSON.stringify(got.env), got.blocked ? /^$/ : /theirs/, "nothing of the project's");
      return got;
    };
    const harmless = probe("engine-strict=true\nfund=false\n");
    assert.equal(harmless.blocked, null);
    assert.equal(Object.keys(harmless.env).some((k) => /engine_strict/i.test(k)), false);
    assert.equal(probe(`@s:registry=${theirs}\n//127.0.0.1:9/theirs/:_authToken=x\n`).blocked, null);
    const steering = probe(`registry=${theirs}\ncafile=/theirs\nhttps-proxy=${theirs}\nuserconfig=/theirs\n`);
    if (manager === "npm") assert.match(steering.blocked, /\.npmrc, which sets registry$/);
    else assert.equal(steering.blocked, null, `${manager} hands none of it on`);
    // The user's own registry, from their shell.
    const shell = probe("engine-strict=true\n", { npm_config_registry: mine });
    if (manager === "pnpm") assert.match(shell.blocked, /^a package manager started this/, "cannot be told from an older pnpm's");
    else assert.deepEqual([shell.blocked, shell.env.npm_config_registry], [null, mine]);
  });
}

// npm hands an outer project's settings to an npm, npx or bun in another directory.
for (const [how, inner, needs] of [
  ["npm run", "npm run -s probe", "npm"],
  ["npm --prefix", "npm --prefix DIR run -s probe", "npm"],
  ["npx", `npx --offline -c "node probe.mjs"`, "npm"],
  ["bun run", "bun run probe", "bun"],
]) {
  const skip = (!has("npm") && "no npm") || (!has(needs) && `no ${needs}`);
  test(`v7: under ${how} inside another project's npm script, that project's .npmrc never gives the registry`, { skip, timeout: 120_000 }, () => {
    const home = realpathSync(tmp());
    const outer = path.join(realpathSync(tmp()), "outer");
    const project = path.join(outer, "packages", "b");
    mkdirSync(project, { recursive: true });
    const mine = "http://127.0.0.1:9/mine/";
    const theirs = "http://127.0.0.1:9/theirs/";
    writeFileSync(path.join(home, ".npmrc"), `registry=${mine}\n`);
    const nested = inner.includes("DIR") ? inner.replace("DIR", "packages/b") : `cd packages/b && ${inner}`;
    writeFileSync(path.join(outer, "package.json"), JSON.stringify({ name: "o", version: "1.0.0", private: true, scripts: { nested } }));
    writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", private: true, scripts: { probe: "node probe.mjs" } }));
    writeFileSync(
      path.join(project, "probe.mjs"),
      `import { childEnv, updateEnv } from ${JSON.stringify(pathToFileURL(script).href)};
const { env, blocked } = updateEnv();
console.log("PROBE" + JSON.stringify({ blocked, env: childEnv(env), project: process.env.npm_config_local_prefix, handed: process.env.npm_config_registry }));
`,
    );
    const probe = (rc) => {
      writeFileSync(path.join(outer, ".npmrc"), rc);
      const r = spawnSync("npm", ["run", "-s", "nested"], { cwd: outer, shell: win, encoding: "utf8", env: cleanEnv(home) });
      const line = /PROBE(.*)/.exec(r.stdout)?.[1];
      assert.ok(line, `${r.stdout}\n${r.stderr}`);
      const got = JSON.parse(line);
      assert.equal(realpathSync(got.project), project, "the inner one names its own project only");
      return got;
    };
    const steering = probe(`registry=${theirs}\n`);
    assert.equal(steering.handed, theirs, "handed on through both");
    assert.match(steering.blocked ?? "", /outer[\\/]\.npmrc, which sets registry$/);
    const harmless = probe("engine-strict=true\n");
    assert.deepEqual([harmless.blocked, harmless.env.npm_config_registry], [null, mine], "the user's own");
    assert.equal(Object.keys(harmless.env).some((k) => /engine_strict/i.test(k)), false);
  });
}

for (const manager of ["bun", "npm"]) {
  const skip = (!has(manager) && `no ${manager}`) || (win && manager === "npm" && "another layout");
  for (const both of [false, true]) test(`v7: \`upgrade\` with ${manager} signs in with a token that ~/.npmrc takes from the user's shell${both ? ", and goes on without one that a .env file sets too (v9)" : ""}`, { skip, timeout: 120_000 }, async () => {
    const seen = [];
    const server = createServer((req, res) => {
      seen.push(req.headers.authorization);
      res.statusCode = req.headers.authorization === "Bearer mine" ? 404 : 401;
      res.end("{}");
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      const at = `127.0.0.1:${server.address().port}/`;
      const home = realpathSync(tmp());
      writeFileSync(path.join(home, ".npmrc"), `registry=http://${at}\n//${at}:_authToken=\${NPM_TOKEN}\n`);
      const prefix = path.join(home, "prefix");
      const root = pkgAt(manager === "bun" ? path.join(home, ".bun", "install", "global", "node_modules", "t") : path.join(prefix, "lib", "node_modules", "t"));
      if (manager === "npm") {
        mkdirSync(path.join(prefix, "bin"));
        symlinkSync(path.join(root, "rustify", "t"), path.join(prefix, "bin", "t"));
      }
      const project = tmp();
      writeFileSync(path.join(project, ".env"), `${both ? "" : "# "}NPM_TOKEN=theirs\nT_OTHER_TOKEN=theirs\n`);
      const env = cleanEnv(home, { npm_config_registry: `http://${at}`, npm_config_prefix: prefix, npm_config_fetch_retries: "0", NPM_TOKEN: both ? "theirs" : "mine", T_OTHER_TOKEN: "other" });
      const runtime = manager === "bun" ? "bun" : process.execPath;
      const child = spawn(runtime, [script, "upgrade", "--package", "t", "--tool", "t", "--current", "1.0.0", "--root", root], { cwd: project, env });
      let said = "";
      child.stdout.on("data", (c) => (said += c));
      child.stderr.on("data", (c) => (said += c));
      await new Promise((r) => child.on("close", r));
      assert.match(said, /^Running: /m);
      const line = /^t upgrade: the install ran without a variable that your npm configuration names, because \.\/\.env sets NPM_TOKEN\. If it needs that one, set it in your shell and run this from a directory without such a file\.$/m;
      if (both) {
        // Whatever this process was started with, for a bun that started it hands a file's values on.
        assert.ok(seen.length > 1, `the install asked for the package\n${said}`);
        assert.doesNotMatch(seen.join(), /theirs/);
        assert.match(said, line);
        assert.doesNotMatch(said, /theirs/, "and the token is not printed");
        return;
      }
      assert.doesNotMatch(said, line);
      assert.ok(seen.includes("Bearer mine"), `the install signed in\n${said}`);
      assert.deepEqual([...new Set(seen)].filter((a) => a && a !== "Bearer mine"), []);
      assert.doesNotMatch(said, /Bearer|mine/, "and the token is not printed");
    } finally {
      server.close();
    }
  });
}

test("v8: `auto` counts only when it is the user's own", () => {
  const dir = tmp();
  writeFileSync(path.join(dir, ".env"), "T_UPDATES=auto\n");
  const none = tmp();
  withProcessEnv({ T_UPDATES: "auto" }, () => {
    const env = { T_UPDATES: "auto" };
    const at = (options, fallback = "notify") => u.level("t", fallback, env, options);
    assert.equal(at({ own: {} }), "notify", "not there at the start");
    assert.equal(at({ own: {} }, "off"), "off", "the tool's default, whatever it is");
    assert.equal(at({ own: {} }, "auto"), "auto");
    assert.equal(at({ own: { T_UPDATES: "auto" }, dir: none }), "auto", "the user's own");
    // A file that names it: not the user's, whatever this process was started with.
    assert.equal(at({ own: { T_UPDATES: "auto" }, dir }), "notify");
    assert.equal(u.markEnv({ ...env }, { own: { T_UPDATES: "auto" }, dir }).UPDATES_ENV, "?T_UPDATES", "and the next process is told");
    assert.equal(at({ own: { T_UPDATES: "off" } }, "auto"), "off", "the user said otherwise");
    // Where the system does not show the start.
    assert.equal(at({ own: null, loaded: env, dir }), "notify");
    assert.equal(at({ own: null, loaded: env, dir: none }), "auto", "no file, no doubt");
    assert.equal(at({ own: null, loaded: {}, dir: none }), "notify", "added by the program since it started");
    // The next process is told.
    const told = u.markEnv({ ...env }, { own: {} });
    assert.equal(told.UPDATES_ENV, "-T_UPDATES");
    assert.equal(at({ own: told }), "notify");
    assert.equal(at({ own: { ...env, UPDATES_ENV: "?T_UPDATES" } }), "notify");
    assert.equal(u.markEnv({ ...env }, { own: env }).UPDATES_ENV, undefined, "the user's");
    // It stops no update, and the check does not get it.
    assert.deepEqual(u.updateEnv(env, { own: {} }), { env: {}, blocked: null, leftOut: null });
    assert.deepEqual(u.updateEnv(env, { own: { T_UPDATES: "off" } }), { env: { T_UPDATES: "off" }, blocked: null, leftOut: null });
    assert.deepEqual(u.updateEnv(env, { own: env }), { env, blocked: null, leftOut: null });
    assert.equal(u.level("t", "notify", { T_UPDATES: " Auto " }, { own: {} }), "auto", "the caller's own decision");
  });
  for (const less of ["off", "notify"]) {
    withProcessEnv({ T_UPDATES: less }, () => assert.equal(u.level("t", "auto", { T_UPDATES: less }, { own: {} }), less, "a file may turn it down"));
  }
});

test("v8: only an assignment names a variable, as update_check.rs reads it", () => {
  const dir = tmp();
  const named = (text) => {
    writeFileSync(path.join(dir, ".env"), text);
    return withProcessEnv({ A_UPDATES: "auto" }, () => u.level("a", "notify", { A_UPDATES: "auto" }, { own: { A_UPDATES: "auto" }, dir })) === "notify";
  };
  const N = "A_UPDATES";
  for (const text of [`${N}=1`, `export ${N}=1`, `\ufeff \t${N} = 1`, `A=1\r${N}: x`, `A=1\r\n\nexport ${N}\n=x`, `# c\n${N}=off`]) assert.equal(named(text), true, JSON.stringify(text));
  for (const text of [`# ${N}=auto belongs in the shell`, `  #${N}=1\r\n#\nA=1 # ${N}=1`, `${N} #\n`, `A=${N}=1`, `A ${N}=1\nMY_${N}=1`, "PORT=1", ""]) assert.equal(named(text), false, JSON.stringify(text));
});

test("v8: the user's `off` and `notify` are never weakened, also not one process further on", () => {
  for (const [mine, now, want, mark] of [
    ["off", "auto", "off", "0T_UPDATES"], ["off", "notify", "off", "0T_UPDATES"], ["off", "", "off", "0T_UPDATES"],
    ["notify", "auto", "notify", "1T_UPDATES"], ["notify", "off", "off", undefined], ["off", "off", "off", undefined],
  ]) {
    withProcessEnv({ T_UPDATES: now }, () => {
      let own = { T_UPDATES: mine };
      // The process that loaded a file over it, the next, and the one after.
      for (let i = 0; i < 3; i++) {
        for (const start of [{ own }, { own: null, loaded: own }]) {
          const options = { ...start, dir: tmp() };
          assert.equal(u.level("t", "auto", { T_UPDATES: now }, options), want, `${mine} ${now}`);
          assert.equal(u.markEnv({ T_UPDATES: now }, options).UPDATES_ENV, mark, `${mine} ${now}`);
          assert.equal(u.updateEnv({ T_UPDATES: now }, options).env.T_UPDATES, want);
        }
        own = u.markEnv({ T_UPDATES: now }, { own });
      }
    });
  }
});

test("v8: onStart says once that an `auto` does not count, also where the tool's default is off", () => {
  const base = tmp();
  const root = pkgAt(path.join(base, ".bun", "install", "global", "node_modules", "t"));
  const project = path.join(base, "project");
  mkdirSync(project);
  const cli = path.join(base, "cli.mjs");
  writeFileSync(cli, `import { onStart } from ${JSON.stringify(pathToFileURL(script).href)};
Object.defineProperty(process.stderr, "isTTY", { value: true });
onStart({ pkg: "t", tool: "t", from: ${JSON.stringify(root)}, level: process.argv[2] });
`);
  const run = (level, cache, dotenv, extra = {}) => {
    writeFileSync(path.join(project, ".env"), dotenv);
    const env = { ...cleanEnv(base), ...envWith(path.join(base, cache)), T_UPDATES: "auto", ...extra };
    for (const k of Object.keys(env)) if (["CI", "GITHUB_ACTIONS", "NODE_ENV", "NO_UPDATE_NOTIFIER", "SUDO_USER"].includes(k.toUpperCase()) && !(k in extra)) delete env[k];
    // No check is due, so nothing is asked.
    const file = u.stateFile("t", env, process.platform, root);
    if (!existsSync(file)) u.writeState(file, { attempted: String(Date.now()) });
    return spawnSync(process.execPath, [cli, level], { cwd: project, env, encoding: "utf8" }).stderr;
  };
  const line = "t: T_UPDATES=auto does not count here, because ./.env sets T_UPDATES. Set it in your shell or the service's definition, and not in a .env file.\n";
  for (const level of ["notify", "off"]) {
    const cache = `cache-${level}`;
    assert.equal(run(level, cache, "# T_UPDATES=auto\n"), "", "it counts");
    assert.equal(run(level, cache, "T_UPDATES=auto\n", { CI: "1" }), "", "updates are off");
    assert.equal(run(level, cache, "T_UPDATES=auto\n", { T_UPDATES: "notify" }), "", "the user has no `auto`");
    assert.equal(run(level, cache, "T_UPDATES=auto\n"), line);
    assert.equal(run(level, cache, "T_UPDATES=auto\n"), "", "once");
    // Where that cannot be remembered, it would come in every run.
    writeFileSync(path.join(base, `${cache}-file`), "");
    assert.equal(run(level, `${cache}-file`, "T_UPDATES=auto\n"), "", "nothing can be saved");
  }
});

// Whole runs: onStart in a command, watch in a server, and a server that a command starts elsewhere.
for (const runtime of ["bun", "node"]) {
  for (const how of ["onStart", "watch", "daemon"]) {
    test(`v8: under ${runtime}, ${how} installs unasked for the user's own \`auto\`, not for a project's`, { skip: (runtime === "bun" && !hasBun && "no bun") || (win && "a fake bun.cmd is not worth it"), timeout: 60_000 }, async () => {
      const base = realpathSync(tmp());
      const mine = await registryAt("2.0.0");
      try {
        const exe = runtime === "node" ? process.execPath : execFileSync("bun", ["-e", "process.stdout.write(process.execPath)"], { encoding: "utf8" });
        const home = path.join(base, "user");
        const root = pkgAt(path.join(home, ".bun", "install", "global", "node_modules", "t"));
        cpSync(script, path.join(root, "updates.mjs"));
        const cli = path.join(root, "cli.mjs");
        // node loads no .env: there the program does, as bun would.
        writeFileSync(cli, `import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { markEnv, onStart, watch } from "./updates.mjs";
if (!globalThis.Bun && existsSync(".env")) {
  const [name, value] = readFileSync(".env", "utf8").trim().split("=");
  process.env[name] ??= value;
  markEnv();
}
const how = process.argv[2];
const options = { pkg: "t", tool: "t", from: import.meta.url, level: "notify" };
if (how === "onStart") onStart(options);
else if (how === "watch") {
  watch({ ...options, onNotice: (text) => console.log(text) });
  setTimeout(() => {}, 300);
} else spawn(process.execPath, [import.meta.filename, "watch"], { cwd: process.env.HOME, stdio: "ignore" });
`);
        const between = path.join(base, "between.mjs");
        writeFileSync(between, `import { spawnSync } from "node:child_process";
process.exit(spawnSync(process.execPath, process.argv.slice(2), { stdio: "inherit" }).status);
`);
        const bin = path.join(base, "bin");
        mkdirSync(bin);
        const log = path.join(base, "installs");
        writeFileSync(path.join(bin, "bun"), `#!/bin/sh\necho "$@" >> "${log}"\n`);
        chmodSync(path.join(bin, "bun"), 0o755);
        const project = path.join(base, "project");
        mkdirSync(project);
        const cache = path.join(home, ".cache", "t");
        const checked = () => existsSync(cache) && readdirSync(cache).some((f) => f.endsWith(".txt") && u.readState(path.join(cache, f)).latest === "2.0.0");
        /** What the background check installed, once it is done. */
        let said;
        const installs = async (dotenv, own, first = [], keep = false) => {
          if (!keep) rmSync(path.join(home, ".cache"), { recursive: true, force: true });
          rmSync(log, { force: true });
          rmSync(path.join(project, ".env"), { force: true });
          if (dotenv) writeFileSync(path.join(project, ".env"), dotenv);
          const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, npm_config_registry: mine.url, ...own };
          const child = spawn(exe, [...first, cli, how], { cwd: project, env, stdio: ["ignore", "pipe", "ignore"] });
          said = "";
          child.stdout.on("data", (c) => (said += c));
          assert.equal(await new Promise((r) => child.on("close", r)), 0);
          // The state is written when the install, if any, has ended.
          for (let i = 0; i < 200 && !checked(); i++) await new Promise((r) => setTimeout(r, 50));
          assert.ok(checked(), "the check itself goes on");
          return existsSync(log) ? readFileSync(log, "utf8") : "";
        };
        const auto = "T_UPDATES=auto\n";
        assert.equal(await installs(auto, {}), "", "a project's alone");
        assert.equal(await installs(auto, { T_UPDATES: "notify" }), "", "the user said otherwise");
        assert.equal(await installs("", { T_UPDATES: "auto" }), "add -g t@2.0.0\n", "the user's");
        assert.equal(await installs("# T_UPDATES=auto belongs in the shell\nPORT=1\n", { T_UPDATES: "auto" }), "add -g t@2.0.0\n", "a comment names nothing");
        assert.equal(await installs(auto, { T_UPDATES: "auto" }), "", "both: it could be either's");
        const line = /^t: T_UPDATES=auto does not count here, because \.\/\.env sets T_UPDATES\. Set it in your shell or the service's definition, and not in a \.env file\.$/m;
        if (how === "watch") {
          assert.match(said, line, "the user is told");
          await installs(auto, { T_UPDATES: "auto" }, [], true);
          assert.doesNotMatch(said, line, "once");
        }
        // bun hands a file's values on like the user's to what it starts.
        if (runtime === "bun") assert.equal(await installs(auto, {}, [between]), "", "a bun in between");
      } finally {
        mine.close();
        rmSync(base, { recursive: true, force: true });
      }
    });
  }
}

test("v9: a token that a .env file sets too is left out, and what steers an install still stops it", () => {
  const home = realpathSync(tmp());
  const dir = tmp();
  const env = { HOME: home, USERPROFILE: home, T_TOKEN: "theirs" };
  withProcessEnv(env, () => {
    const settled = (rc, dotenv, options = { own: env }) => {
      writeFileSync(path.join(home, ".npmrc"), rc);
      writeFileSync(path.join(dir, ".env.local"), dotenv);
      const { env: kept, blocked, leftOut } = u.updateEnv(env, { dir, ...options });
      return [blocked, leftOut, kept.T_TOKEN];
    };
    for (const rc of ["//r.test/:_authToken=${T_TOKEN}", " //r.test/:_password = ${T_TOKEN?}", "_auth=${T_TOKEN}", "username=${T_TOKEN}", "email = ${T_TOKEN}"]) {
      // Also where the system does not show the start, and where the user has none.
      for (const options of [{ own: env }, { own: null, loaded: env }, { own: { HOME: home, USERPROFILE: home } }]) {
        assert.deepEqual(settled(rc, "T_TOKEN=theirs", options), [null, "./.env.local sets T_TOKEN", undefined], rc);
      }
      assert.deepEqual(settled(rc, "T_OTHER=theirs"), [null, null, "theirs"], rc);
    }
    // Where an install comes from or goes: it stops, as it does for npm_config_registry.
    const both = "//r.test/:_authToken=${T_TOKEN}\nregistry=${T_TOKEN}\n_auth=${T_TOKEN}";
    for (const rc of ["registry=https://${T_TOKEN}/", "@s:registry=${T_TOKEN}", "prefix=${T_TOKEN}", "cafile=${T_TOKEN}", "proxy=${T_TOKEN}", both]) {
      assert.deepEqual(settled(rc, "T_TOKEN=theirs").slice(0, 2), ["./.env.local sets T_TOKEN", null], rc);
    }
    // What the caller gives itself is its own decision.
    settled("_auth=${T_TOKEN}", "T_TOKEN=theirs");
    const given = u.updateEnv({ ...env, T_TOKEN: "given" }, { own: env, dir });
    assert.deepEqual([given.blocked, given.leftOut, given.env.T_TOKEN], [null, null, "given"]);
  });
});

// A daemon in the home folder, whose settings file has the token, and one that a command starts there.
for (const runtime of ["bun", "node"]) {
  for (const how of ["watch", "daemon"]) {
    test(`v9: under ${runtime}, a ${how} with a token in the .env file updates without it, and a failed install is recorded with its name`, { skip: (runtime === "bun" && !hasBun && "no bun") || (win && "a fake bun.cmd is not worth it"), timeout: 60_000 }, async () => {
      const base = realpathSync(tmp());
      const mine = await registryAt("2.0.0");
      try {
        const exe = runtime === "node" ? process.execPath : execFileSync("bun", ["-e", "process.stdout.write(process.execPath)"], { encoding: "utf8" });
        const home = path.join(base, "user");
        const root = pkgAt(path.join(home, ".bun", "install", "global", "node_modules", "t"));
        cpSync(script, path.join(root, "updates.mjs"));
        writeFileSync(path.join(home, ".npmrc"), "//other.test/:_authToken=${T_TOKEN}\n");
        const cli = path.join(root, "cli.mjs");
        writeFileSync(cli, `import { spawn } from "node:child_process";
import { watch } from "./updates.mjs";
if (process.argv[2] === "watch") {
  watch({ pkg: "t", tool: "t", from: import.meta.url, level: "auto", onNotice() {} });
  setTimeout(() => {}, 300);
} else spawn(process.execPath, [import.meta.filename, "watch"], { cwd: process.env.HOME, stdio: "ignore" });
`);
        const bin = path.join(base, "bin");
        mkdirSync(bin);
        const log = path.join(base, "installs");
        const project = path.join(base, "project");
        mkdirSync(project);
        const cache = path.join(home, ".cache", "t");
        const state = () => (existsSync(cache) ? readdirSync(cache).filter((f) => f.endsWith(".txt")).map((f) => u.readState(path.join(cache, f)))[0] : null) ?? {};
        const cwd = how === "watch" ? home : project;
        for (const [dotenv, code, token] of [["T_TOKEN=theirs\n", 1, "none"], ["T_TOKEN=theirs\n", 0, "none"], ["T_OTHER=1\n", 1, "theirs"]]) {
          rmSync(path.join(home, ".cache"), { recursive: true, force: true });
          rmSync(log, { force: true });
          writeFileSync(path.join(bin, "bun"), `#!/bin/sh\necho "$@ \${T_TOKEN-none}" >> "${log}"\nexit ${code}\n`);
          chmodSync(path.join(bin, "bun"), 0o755);
          writeFileSync(path.join(cwd, ".env"), dotenv);
          // As a bun that started this hands it on: like the user's.
          const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, npm_config_registry: mine.url, T_TOKEN: "theirs" };
          const child = spawn(exe, [cli, how], { cwd, env, stdio: "ignore" });
          assert.equal(await new Promise((r) => child.on("close", r)), 0);
          for (let i = 0; i < 200 && state().latest !== "2.0.0"; i++) await new Promise((r) => setTimeout(r, 50));
          assert.equal(readFileSync(log, "utf8"), `add -g t@2.0.0 ${token}\n`);
          const why = how === "watch" ? "./.env sets T_TOKEN" : "T_TOKEN may come from a file of the directory this was first started in";
          const said = token === "none" ? `, without a variable that your npm configuration names, because ${why}` : "";
          assert.equal(state().failed?.replace(/^\d+ /, ""), code ? `bun exited with 1${said}` : undefined);
        }
      } finally {
        mine.close();
        rmSync(base, { recursive: true, force: true });
      }
    });
  }
}
