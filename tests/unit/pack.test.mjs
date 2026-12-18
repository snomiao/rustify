// Unit tests for what templates/npm/pack.mjs puts into the main package of a
// "hybrid" project, which ships the project's own files: with --manifest the
// crate's directory stays out of a package that has no `files` list. And for
// what it reads out of the binaries (templates/npm/helper.mjs): which
// hand-back helper each carries, which the packed package.json then says.
//
// Each test packs a small project in a temp directory. Listing a package's
// files asks npm (or bun), so one of the two has to be installed.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import { DEFAULT_ROOT_ENV, RECORD_MARK, RUNTIME_MARK, STANDALONE_TEXT, helperIn, helperName, leastHelper } from "../../templates/npm/helper.mjs";
import { RUSTIFY_POSTINSTALL, TRACE_LINE } from "../../templates/npm/smoke-command.mjs";

const PACK =fileURLToPath(new URL("../../templates/npm/pack.mjs", import.meta.url));
const REGISTRY = fileURLToPath(new URL("../../templates/npm/registry.mjs", import.meta.url));
const key = `${process.platform}-${process.arch}`;
const exe = process.platform === "win32" ? ".exe" : "";

// A project with its JavaScript in src/ and a crate in rs/, packed with the
// given package.json fields and arguments. Returns the files of the main
// package, relative and with forward slashes, and what the packer printed;
// and of the platform package for this machine, its package.json, its files,
// and with `tarball`, what npm puts into its tarball. A file named "../x"
// lies beside the project (where "../.git/HEAD" makes a repository's root).
function packed({ fields = {}, args = [], extraFiles = {}, env = {}, tarball = false } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-pack-"));
  try {
    const project = path.join(work, "project");
    const files = {
      "package.json": JSON.stringify({
        name: "rustify-unit-pack",
        version: "1.0.0",
        license: "MIT",
        bin: { legacy: "src/cli.js" },
        rustify: { mode: "hybrid", bins: { toy: "toy" } },
        ...fields,
      }),
      "src/cli.js": "#!/usr/bin/env node\n",
      "rs/Cargo.toml": '[package]\nname = "toy"\nversion = "1.0.0"\n',
      "rs/src/main.rs": "fn main() {}\n",
      "rs/parity.json": '{ "cases": [] }\n',
      // A neighbour whose name only begins like the crate's directory.
      "rs-notes/readme.txt": "kept\n",
      [`artifacts/${key}/toy${exe}`]: "binary",
      ...extraFiles,
    };
    for (const [file, content] of Object.entries(files)) {
      // The binaries are kept beside the project, as a download step would.
      const target = path.join(file.startsWith("artifacts/") ? work : project, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    const out = path.join(work, "npm-dist");
    const log = execFileSync(
      process.execPath,
      [PACK, "pack", "--artifacts", path.join(work, "artifacts"), "--out", out, "--allow-missing", ...args],
      // Warnings are annotations under GitHub Actions; a test says which it wants.
      { cwd: project, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", ...env } },
    );
    const filesOf = (dir) =>
      fs
        .readdirSync(dir, { recursive: true })
        .map((file) => String(file).split(path.sep).join("/"))
        .filter((file) => fs.statSync(path.join(dir, file)).isFile())
        .sort();
    // What a test reads of a package, read now: the directory goes below.
    const reader = (dir) => {
      const texts = Object.fromEntries(filesOf(dir).filter((file) => !file.startsWith("bin/")).map((file) => [file, fs.readFileSync(path.join(dir, file), "utf8")]));
      return (file) => texts[file];
    };
    const main = path.join(out, "main");
    const list = filesOf(main);
    const here = path.join(out, key);
    const platform = fs.existsSync(here)
      ? {
          list: filesOf(here),
          manifest: JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8")),
          read: reader(here),
          tarball: tarball ? npmPacks(here) : undefined,
        }
      : undefined;
    return { list, log, platform, manifest: JSON.parse(fs.readFileSync(path.join(main, "package.json"), "utf8")), read: reader(main) };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// The files npm puts into the tarball of the package in `dir`.
function npmPacks(dir) {
  const text = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: dir, encoding: "utf8", shell: process.platform === "win32" });
  return JSON.parse(text)[0].files.map((file) => file.path).sort();
}

const CRATE = ["rs/Cargo.toml", "rs/parity.json", "rs/src/main.rs"];
const REST = ["package.json", "rs-notes/readme.txt", "rustify/package.json", "rustify/postinstall.cjs", "rustify/toy", "src/cli.js"];

test("without --manifest the crate is shipped, as before", () => {
  const { list, log } = packed();
  assert.deepEqual(list, [...CRATE, ...REST].sort());
  assert.doesNotMatch(log, /left out/);
});

test("--manifest leaves the crate's directory out of a package without a files list", () => {
  const { list, log } = packed({ args: ["--manifest", "rs/Cargo.toml"] });
  assert.deepEqual(list, REST);
  assert.match(log, /left out: rs\/ \(the crate, 3 files\)/);
});

test("a package with a files list is not affected", () => {
  const { list, log } = packed({ fields: { files: ["src", "rs"] }, args: ["--manifest", "rs/Cargo.toml"] });
  assert.deepEqual(list, [...CRATE, "package.json", "rustify/package.json", "rustify/postinstall.cjs", "rustify/toy", "src/cli.js"].sort());
  assert.doesNotMatch(log, /left out/);
});

test("a crate in the package's own directory leaves nothing out", () => {
  const { list, log } = packed({
    args: ["--manifest", "Cargo.toml"],
    extraFiles: { "Cargo.toml": '[package]\nname = "toy"\nversion = "1.0.0"\n' },
  });
  assert.deepEqual(list, ["Cargo.toml", ...CRATE, ...REST].sort());
  assert.doesNotMatch(log, /left out/);
});

test("a crate outside the package's directory leaves nothing out", () => {
  const { list, log } = packed({ args: ["--manifest", path.join("..", "elsewhere", "Cargo.toml")] });
  assert.deepEqual(list, [...CRATE, ...REST].sort());
  assert.doesNotMatch(log, /left out/);
});

test("a command whose file is inside the crate's directory stops the pack", () => {
  assert.throws(
    () => packed({ fields: { bin: { legacy: "./rs/cli.js" } }, args: ["--manifest", "rs/Cargo.toml"], extraFiles: { "rs/cli.js": "#!/usr/bin/env node\n" } }),
    (error) => /"bin" names rs\/cli\.js, inside the crate's directory rs\/.*Give the package a "files" list/.test(String(error.stderr)),
  );
  // With a files list nothing is left out, so nothing is in the way.
  const { list } = packed({ fields: { bin: { legacy: "rs/cli.js" }, files: ["rs"] }, args: ["--manifest", "rs/Cargo.toml"], extraFiles: { "rs/cli.js": "#!/usr/bin/env node\n" } });
  assert.ok(list.includes("rs/cli.js"));
});

// ───────────────────── the helper a packed binary carries ────────────────────

// A stand-in for a built binary: bytes that are no text, with `texts` among them.
const binaryWith = (...texts) => Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2, 0xff]), ...texts.flatMap((text) => [Buffer.from(text), Buffer.from([0, 0xfe])])]);
// A platform other than this machine's, and where a build of `toy` for a platform goes.
const otherKey = key === "darwin-arm64" ? "linux-x64" : "darwin-arm64";
const artifact = (platform) => `artifacts/${platform}/toy${platform.startsWith("win32") ? ".exe" : ""}`;

test("the packer and the Rust helper agree on the texts a binary is read by", () => {
  const helper = fs.readFileSync(new URL("../../templates/rust/js_fallback.rs", import.meta.url), "utf8");
  assert.ok(Number(helper.match(/^\/\/! rustify JS fallback v(\d+)/)[1]) >= 8);
  assert.ok(helper.includes(`pub const RECORD_MARK: &str = "${RECORD_MARK}";`));
  assert.ok(helper.includes("std::hint::black_box(RECORD_MARK);"), "the helper keeps the text in the binary");
  assert.ok(helper.includes(`pub const RUNTIME_MARK: &str = "${RUNTIME_MARK}";`));
  assert.ok(helper.includes("std::hint::black_box(RUNTIME_MARK);"), "and this one");
  // Rust joins the two lines of the message into one text.
  assert.ok(helper.replace(/\\\r?\n\s*/g, "").includes(`this command ${STANDALONE_TEXT}`));
  assert.ok(helper.includes(`pub const ROOT_ENV: &str = "${DEFAULT_ROOT_ENV}";`));
});

test("a binary's helper is read from the texts in it", () => {
  assert.equal(helperIn(binaryWith(STANDALONE_TEXT, TRACE_LINE, RECORD_MARK, RUNTIME_MARK, DEFAULT_ROOT_ENV)), 8, "v8: node and bun stand in for each other");
  assert.equal(helperIn(binaryWith(STANDALONE_TEXT, TRACE_LINE, RECORD_MARK, DEFAULT_ROOT_ENV)), 7, "v7: every text, the record's among them");
  assert.equal(helperIn(binaryWith(STANDALONE_TEXT, TRACE_LINE, DEFAULT_ROOT_ENV)), 5, "v5 and v6 say when they hand back");
  assert.equal(helperIn(binaryWith(STANDALONE_TEXT, DEFAULT_ROOT_ENV)), 1, "v1 to v4");
  assert.equal(helperIn(binaryWith(DEFAULT_ROOT_ENV)), 1, "no helper, but the root variable by name");
  assert.equal(helperIn(binaryWith("MYCLI_PACKAGE_ROOT"), "MYCLI_PACKAGE_ROOT"), 1, "under the project's own name for it");
  assert.equal(helperIn(binaryWith("MYCLI_PACKAGE_ROOT")), 0, "which is no trace of anything where the project names another");
  assert.equal(helperIn(binaryWith("some other text")), 0);
  assert.equal(helperIn(Buffer.alloc(0)), 0);
  // The builds of every platform count: an older helper anywhere decides.
  assert.equal(leastHelper([7, 7, 7]), 7);
  assert.equal(leastHelper([8, 8]), 8);
  assert.equal(leastHelper([8, 7, 8]), 7, "v7 in one build: not every build has the stand-in");
  assert.equal(leastHelper([8, 5]), 5);
  assert.equal(leastHelper([7, 5, 7]), 5);
  assert.equal(leastHelper([7, 5, 1, 0]), 1);
  assert.equal(leastHelper([7, 0]), 0, "a build without the helper is not one that reads the record");
  assert.equal(leastHelper([0, 0]), 0);
  assert.equal(leastHelper([]), 0, "no build at all");
  assert.deepEqual([8, 7, 5, 1, 0].map(helperName), ["v8 or later", "v7", "v5 or v6", "older than v5, or the binary reads the root variable itself", "none"]);
});

test("the packed package.json names the helper of each command's binary, the mode and launcher 6", () => {
  const v7 = packed({ extraFiles: { [artifact(key)]: binaryWith(STANDALONE_TEXT, TRACE_LINE, RECORD_MARK) } });
  assert.deepEqual(v7.manifest.rustify, { bins: { toy: "toy" }, extra: [], launcher: 6, mode: "hybrid", helper: { toy: 7 } });
  assert.match(v7.log, /hand-back helper: toy v7\n/);
  const v8 = packed({ extraFiles: { [artifact(key)]: binaryWith(STANDALONE_TEXT, TRACE_LINE, RECORD_MARK, RUNTIME_MARK) } });
  assert.equal(v8.manifest.rustify.helper.toy, 8);
  assert.match(v8.log, /hand-back helper: toy v8 or later/);
  assert.doesNotMatch(v7.log, /note: under bun on Windows/);

  // An older helper in the build of one platform is the answer for all of them.
  const mixed = packed({ extraFiles: { [artifact(key)]: binaryWith(RECORD_MARK), [artifact(otherKey)]: binaryWith(STANDALONE_TEXT, TRACE_LINE) } });
  assert.equal(mixed.manifest.rustify.helper.toy, 5);
  assert.match(mixed.log, /hand-back helper: toy v5 or v6/);
  assert.match(mixed.log, /note: under bun on Windows, toy will run from inside the package: its helper cannot find the package/);

  // The root variable under the project's name for it.
  const named = packed({ fields: { rustify: { mode: "hybrid", bins: { toy: "toy" }, rootEnv: "MYCLI_PACKAGE_ROOT" } }, extraFiles: { [artifact(key)]: binaryWith("MYCLI_PACKAGE_ROOT") } });
  assert.equal(named.manifest.rustify.helper.toy, 1);
  assert.equal(named.manifest.rustify.rootEnv, "MYCLI_PACKAGE_ROOT");

  // No helper: said so, and in a hybrid package the binary stays in the package under bun on Windows.
  const bare = packed();
  assert.deepEqual([bare.manifest.rustify.helper, bare.manifest.rustify.mode], [{ toy: 0 }, "hybrid"]);
  assert.match(bare.log, /hand-back helper: toy none/);
  assert.match(bare.log, /note: under bun on Windows, toy will run from inside the package: a binary without the helper/);
});

test("a native package says so, and two commands of one binary share its helper", () => {
  const native = packed({ fields: { bin: undefined, rustify: { bins: { toy: "toy", "toy-alias": "toy" } } } });
  assert.deepEqual(native.manifest.rustify, { bins: { toy: "toy", "toy-alias": "toy" }, extra: [], launcher: 6, mode: "native", helper: { toy: 0 } });
  assert.match(native.log, /hand-back helper: toy none/);
  assert.doesNotMatch(native.log, /note: under bun on Windows/, "a native package's binary without the helper goes to the commands directory");
});

test("a native package with a `files` list ships those files and their fields, and no command of JavaScript", () => {
  const { manifest, list, log } = packed({
    fields: {
      bin: { toy: "src/cli.js" },
      files: ["src/", "lib/", "data/", "updates.mjs"],
      type: "module",
      exports: { "./lib": "./lib/index.js" },
      peerDependencies: { x: "^1" },
      rustify: { mode: "native", bins: { toy: "toy" } },
    },
    extraFiles: { "lib/index.js": "export {};\n", "data/en.json": "{}\n", "updates.mjs": "// updates\n", "notes.txt": "not listed\n" },
  });
  assert.ok(list.includes("lib/index.js") && list.includes("data/en.json") && list.includes("updates.mjs"));
  assert.ok(!list.includes("src/cli.js"), "the file `bin` named is the binary's command now");
  assert.ok(!list.includes("notes.txt") && !list.includes("rs/src/main.rs"));
  assert.deepEqual(manifest.bin, { toy: "rustify/toy" });
  assert.equal(manifest.rustify.js, undefined);
  assert.deepEqual([manifest.type, manifest.exports, manifest.peerDependencies], ["module", { "./lib": "./lib/index.js" }, { x: "^1" }]);
  assert.ok(manifest.files.includes("rustify") && manifest.files.includes("lib/"));
  assert.match(log, /not shipped \(named by "bin", now the binary's\): src\/cli\.js/);
  // Without a `files` list, only the launcher, as before.
  const bare = packed({ fields: { bin: undefined, rustify: { bins: { toy: "toy" } } } });
  assert.ok(!bare.list.includes("src/cli.js") && !bare.list.includes("rs-notes/readme.txt"));
});

// ───────────────── the JavaScript a command was until now ────────────────────

// Launcher v5 starts it where no native binary is installed. The packer
// writes down which file that is, from the project's own `bin`, and keeps the
// file in the package.
const hybridBins = { mode: "hybrid", bins: { toy: "toy", "toy-alias": "toy" } };

test("a hybrid package names, for each command that was a file of the project's own, that file; a command that never was one has none", () => {
  const { manifest, list, log } = packed({ fields: { bin: { toy: "./src/cli.js", legacy: "src/cli.js" }, rustify: hybridBins } });
  assert.deepEqual(manifest.rustify.js, { toy: "src/cli.js" });
  assert.deepEqual(manifest.bin, { toy: "rustify/toy", legacy: "src/cli.js", "toy-alias": "rustify/toy-alias" }, "the launcher takes the command's place");
  assert.ok(list.includes("src/cli.js"));
  assert.match(log, /JavaScript where no native binary is installed: toy → src\/cli\.js\n/);
  // A package whose commands were never files of its own says nothing.
  const none = packed({ fields: { rustify: hybridBins } });
  assert.equal(none.manifest.rustify.js, undefined);
  assert.doesNotMatch(none.log, /JavaScript where no native binary/);
});

test("`bin` as one file names the command after the package, without its scope", () => {
  const plain = packed({ fields: { bin: "src/cli.js", rustify: { mode: "hybrid", bins: { "rustify-unit-pack": "toy" } } } });
  assert.deepEqual(plain.manifest.rustify.js, { "rustify-unit-pack": "src/cli.js" });
  const scoped = packed({ fields: { name: "@rustify-unit/pack", bin: "src/cli.js", rustify: { mode: "hybrid", bins: { pack: "toy" } } } });
  assert.deepEqual(scoped.manifest.rustify.js, { pack: "src/cli.js" });
});

test("a `files` list that left the command's file to npm's rule for `bin` gets it by name, so that it is still shipped", () => {
  // npm ships what `bin` names whatever `files` says, and the launcher is what `bin` names now.
  const left = packed({ fields: { bin: { toy: "src/cli.js" }, files: ["lib"], rustify: hybridBins }, extraFiles: { "lib/index.js": "\n" } });
  assert.deepEqual(left.manifest.rustify.js, { toy: "src/cli.js" });
  assert.deepEqual(left.manifest.files, ["lib", "rustify", "src/cli.js"]);
  assert.ok(left.list.includes("src/cli.js"));
  // A list that names the file, or a directory it lies in, stays as it is.
  for (const files of [["src"], ["./src/"], ["src/cli.js"], ["."]]) {
    const { manifest } = packed({ fields: { bin: { toy: "src/cli.js" }, files, rustify: hybridBins } });
    assert.deepEqual(manifest.files, [...files, "rustify"], JSON.stringify(files));
    assert.deepEqual(manifest.rustify.js, { toy: "src/cli.js" });
  }
  // A pattern is not read: the file is named once more.
  const pattern = packed({ fields: { bin: { toy: "src/cli.js" }, files: ["src/*.js"], rustify: hybridBins } });
  assert.deepEqual(pattern.manifest.files, ["src/*.js", "rustify", "src/cli.js"]);
});

test("a `bin` that names a file the package does not ship, or none inside it, gives the command no JavaScript, and the packer says so", () => {
  const absent = packed({ fields: { bin: { toy: "dist/cli.js", legacy: "src/cli.js" }, rustify: hybridBins } });
  assert.equal(absent.manifest.rustify.js, undefined);
  assert.match(absent.log, /note: "bin" names a file the package does not ship for toy \(dist\/cli\.js\)/);
  for (const target of ["../outside.js", "/abs/cli.js", "C:\\abs\\cli.js", "", "src/"]) {
    const { manifest, log } = packed({ fields: { bin: { toy: target, legacy: "src/cli.js" }, rustify: hybridBins } });
    assert.equal(manifest.rustify.js, undefined, JSON.stringify(target));
    assert.doesNotMatch(log, /JavaScript where no native binary/);
  }
});

// ───────────────────────── the launcher's runtime ────────────────────────────

// The first line of the launcher the packer wrote for `toy`, the packed
// package.json, the files of the main package, and what the packer printed.
function launcherLine(fields, extra = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-pack-"));
  try {
    fs.writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "rustify-unit-pack", version: "1.0.0", license: "MIT", rustify: { bins: { toy: "toy" }, ...fields }, ...extra }));
    fs.mkdirSync(path.join(work, "artifacts", key), { recursive: true });
    fs.writeFileSync(path.join(work, "artifacts", key, `toy${exe}`), "binary");
    const log = execFileSync(process.execPath, [PACK, "pack", "--artifacts", path.join(work, "artifacts"), "--out", path.join(work, "out"), "--allow-missing"], { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const main = path.join(work, "out", "main");
    const manifest = JSON.parse(fs.readFileSync(path.join(main, "package.json"), "utf8"));
    // (On Windows a checkout may give the template CRLF line ends.)
    const line = fs.readFileSync(path.join(main, "rustify", "toy"), "utf8").split(/\r?\n/)[0];
    const shipped = fs.readdirSync(path.join(main, "rustify")).sort();
    const postinstall = shipped.includes("postinstall.cjs") ? fs.readFileSync(path.join(main, "rustify", "postinstall.cjs")) : null;
    return { line, log, manifest, shipped, postinstall };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

test("launchers start with `#!/usr/bin/env bun` and the package gets rustify's postinstall, which names node where no bun is; rustify.runtime node writes node launchers and no script; anything else stops the pack", () => {
  const plain = launcherLine({});
  assert.equal(plain.line, "#!/usr/bin/env bun");
  assert.deepEqual(plain.manifest.scripts, { postinstall: RUSTIFY_POSTINSTALL });
  assert.equal(RUSTIFY_POSTINSTALL, "node rustify/postinstall.cjs || exit 0");
  assert.deepEqual(plain.shipped, ["package.json", "postinstall.cjs", "toy"]);
  assert.ok(plain.postinstall.equals(fs.readFileSync(new URL("../../templates/npm/postinstall.cjs", import.meta.url))), "the template, as it is");
  assert.match(plain.log, /launchers: #!\/usr\/bin\/env bun, made #!\/usr\/bin\/env node by "node rustify\/postinstall\.cjs \|\| exit 0" where no bun is found/);
  assert.equal(launcherLine({ runtime: "bun" }).line, "#!/usr/bin/env bun");
  const node = launcherLine({ runtime: "node" });
  assert.equal(node.line, "#!/usr/bin/env node");
  assert.equal(node.manifest.scripts, undefined);
  assert.deepEqual(node.shipped, ["package.json", "toy"]);
  assert.match(node.log, /note: the launchers name node, so on Linux and macOS with bun and no node no command of the package starts/);
  assert.throws(() => launcherLine({ runtime: "deno" }), (error) => /rustify\.runtime is "deno": use "bun" \(the default\) or "node"/.test(String(error.stderr)));
});

test("a hybrid package with an install script of its own cannot have the launchers' postinstall, and the pack says so", () => {
  for (const name of ["preinstall", "install", "postinstall"]) {
    assert.throws(
      () => packed({ fields: { scripts: { [name]: "echo mine" }, rustify: { mode: "hybrid", bins: { toy: "toy" } } } }),
      (error) => new RegExp(`has a ${name} script of its own; the launchers need "postinstall"`).test(String(error.stderr)),
      name,
    );
  }
  // Other scripts stay as they are.
  const { manifest } = packed({ fields: { scripts: { test: "echo test" }, rustify: { mode: "hybrid", bins: { toy: "toy" } } } });
  assert.deepEqual(manifest.scripts, { test: "echo test", postinstall: RUSTIFY_POSTINSTALL });
});

test("the packer names the commands whose JavaScript only bun runs: TypeScript, and a file whose line names bun where the engines do not name node", () => {
  const ts = packed({ fields: { bin: { toy: "src/cli.ts" }, engines: { node: ">=18" }, rustify: hybridBins }, extraFiles: { "src/cli.ts": "#!/usr/bin/env bun\nconst x: number = 1;\n" } });
  assert.deepEqual(ts.manifest.rustify.js, { toy: "src/cli.ts" });
  assert.match(ts.log, /note: without bun, what the binary hands back to toy \(src\/cli\.ts\) does not run/);
  const bunLine = { "src/cli.js": "#!/usr/bin/env bun\nconsole.log(1)\n" };
  const bun = packed({ fields: { bin: { toy: "src/cli.js" }, engines: { bun: ">=1" }, rustify: hybridBins }, extraFiles: bunLine });
  assert.match(bun.log, /note: without bun, what the binary hands back to toy \(src\/cli\.js\) does not run/);
  const onNode = packed({ fields: { bin: { toy: "src/cli.js" }, engines: { node: ">=18" }, rustify: hybridBins }, extraFiles: bunLine });
  assert.doesNotMatch(onNode.log, /note: without bun/);
  const nodeLine = packed({ fields: { bin: { toy: "src/cli.js" }, rustify: hybridBins } });
  assert.doesNotMatch(nodeLine.log, /note: without bun/);
});

// Each regular file in a .tgz and its mode. npm writes ustar; the names here
// are short, so no pax header carries them.
function tarModes(tgz) {
  const tar = zlib.gunzipSync(tgz);
  const modes = {};
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (from, length) => header.subarray(from, from + length).toString("utf8").replace(/\0[\s\S]*$/, "");
    const name = [field(345, 155), field(0, 100)].filter(Boolean).join("/");
    const size = parseInt(field(124, 12).trim() || "0", 8);
    if (["0", ""].includes(field(156, 1))) modes[name] = parseInt(field(100, 8).trim(), 8);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return modes;
}

test("a file that was executable when packed is executable in the published tarball, also after the packed directory lost its modes on the way, as in a CI artifact", { skip: process.platform === "win32" }, async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-modes-"));
  let registry;
  try {
    const project = path.join(work, "project");
    const files = {
      "package.json": [0o644, JSON.stringify({ name: "rustify-unit-modes", version: "1.0.0", license: "MIT", bin: { legacy: "src/cli.js" }, rustify: { mode: "hybrid", bins: { toy: "toy" } } })],
      "src/cli.js": [0o644, "#!/usr/bin/env node\n"],
      // Run by its path, not through `bin`: nothing but its mode makes it executable.
      "vendor/tool.js": [0o755, "#!/usr/bin/env node\n"],
      "notes.txt": [0o644, "plain\n"],
    };
    for (const [file, [mode, content]] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
      fs.writeFileSync(path.join(project, file), content, { mode });
      fs.chmodSync(path.join(project, file), mode);
    }
    fs.mkdirSync(path.join(work, "artifacts", key), { recursive: true });
    fs.writeFileSync(path.join(work, "artifacts", key, "toy"), "binary");
    const out = path.join(work, "npm-dist");
    execFileSync(process.execPath, [PACK, "pack", "--artifacts", path.join(work, "artifacts"), "--out", out, "--allow-missing"], { cwd: project, encoding: "utf8" });
    const plan = JSON.parse(fs.readFileSync(path.join(out, "publish.json"), "utf8"));
    assert.deepEqual(plan.executables, { [key]: ["bin/toy"], main: ["rustify/toy", "vendor/tool.js"] });

    // What actions/upload-artifact and download-artifact leave: no file executable.
    for (const file of fs.readdirSync(out, { recursive: true })) {
      const target = path.join(out, String(file));
      if (fs.statSync(target).isFile()) fs.chmodSync(target, 0o644);
    }

    const storage = path.join(work, "registry");
    const child = spawn(process.execPath, [REGISTRY, storage], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, RUSTIFY_UPSTREAM_REGISTRY: "" } });
    registry = child;
    const url = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => reject(new Error(`registry exited with ${code}`)));
      child.stdout.once("data", (line) => resolve(String(line).trim()));
    });
    const npmrc = path.join(work, "npmrc");
    fs.writeFileSync(npmrc, `//${url.replace(/^https?:\/\//, "")}/:_authToken=unit\n`);
    const log = execFileSync(process.execPath, [PACK, "publish", "--out", out, "--registry", url, "--await-platforms", "0"], {
      encoding: "utf8",
      env: { ...process.env, NPM_CONFIG_USERCONFIG: npmrc },
    });

    const tarball = (name) => tarModes(fs.readFileSync(path.join(storage, name)));
    const main = tarball("rustify-unit-modes-1.0.0.tgz");
    assert.equal(main["package/vendor/tool.js"]?.toString(8), "755");
    assert.equal(main["package/rustify/toy"]?.toString(8), "755");
    assert.equal(main["package/notes.txt"]?.toString(8), "644");
    assert.equal(main["package/package.json"]?.toString(8), "644");
    const platform = tarball(`rustify-unit-modes-1.0.0-${key}.tgz`);
    assert.equal(platform["package/bin/toy"]?.toString(8), "755");
    assert.match(log, /made 3 files executable again, as packed/);
  } finally {
    registry?.kill();
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ──────────────── the project's license and the crates' notices ──────────────

// Each platform package carries the project's LICENSE and the
// THIRD-PARTY-NOTICES its build left beside the binaries
// (templates/npm/notices.mjs); the main package gets the LICENSE where npm
// would not ship one.
const PLATFORM_KEYS = Object.keys(JSON.parse(fs.readFileSync(new URL("../../templates/npm/platforms.json", import.meta.url), "utf8")));
const notices = (platform) => ({ [`artifacts/${platform}/THIRD-PARTY-NOTICES`]: `notices of the crates in ${platform}'s binaries\n` });

test("every platform package carries the project's LICENSE and the notices its build left beside the binaries, and npm puts both into its tarball", () => {
  const { platform, list, manifest, log } = packed({
    extraFiles: { LICENSE: "MIT License\n\nCopyright (c) the project\n", ...notices(key) },
    tarball: true,
  });
  assert.deepEqual(platform.manifest.files, ["bin", "LICENSE", "THIRD-PARTY-NOTICES"]);
  assert.deepEqual(platform.list, ["LICENSE", "THIRD-PARTY-NOTICES", `bin/toy${exe}`, "package.json"].sort());
  assert.equal(platform.read("LICENSE"), "MIT License\n\nCopyright (c) the project\n");
  assert.equal(platform.read("THIRD-PARTY-NOTICES"), `notices of the crates in ${key}'s binaries\n`);
  assert.deepEqual(platform.tarball, ["LICENSE", "THIRD-PARTY-NOTICES", `bin/toy${exe}`, "package.json"].sort());
  // The main package has the LICENSE npm ships of the project's directory, once.
  assert.equal(list.filter((file) => /licen[cs]e/i.test(file)).join(), "LICENSE");
  assert.equal(manifest.files, undefined);
  assert.match(log, /\n {2}license: LICENSE from \.\/, in every platform build; the main package has its own\n/);
  assert.match(log, new RegExp(`\\n {2}THIRD-PARTY-NOTICES: ${key}\\n`));
  assert.doesNotMatch(log, /warning/);
});

test("a license at the repository's root above the package goes into every package; npm's own rule ships a LICENSE, and a `files` list names the rest", () => {
  // As otoji keeps cli/package.json, and its LICENSE at the root.
  const dual = packed({
    fields: { files: ["src"] },
    extraFiles: { "../.git/HEAD": "ref", "../LICENSE-MIT": "MIT text\n", "../LICENSE-APACHE": "Apache text\n", "../NOTICE": "Apache NOTICE\n", ...notices(key) },
  });
  assert.deepEqual(dual.platform.manifest.files, ["bin", "LICENSE-APACHE", "LICENSE-MIT", "NOTICE", "THIRD-PARTY-NOTICES"]);
  assert.equal(dual.platform.read("NOTICE"), "Apache NOTICE\n");
  assert.ok(["LICENSE-APACHE", "LICENSE-MIT", "NOTICE"].every((file) => dual.list.includes(file)));
  assert.deepEqual(dual.manifest.files, ["src", "rustify", "LICENSE-APACHE", "LICENSE-MIT", "NOTICE"]);
  assert.match(dual.log, /license: LICENSE-APACHE, LICENSE-MIT, NOTICE from \.\.\/, in every platform build; the main package has added: LICENSE-APACHE, LICENSE-MIT, NOTICE\n/);

  const single = packed({ fields: { files: ["src"] }, extraFiles: { "../.git/HEAD": "ref", "../LICENSE": "MIT text\n" } });
  assert.ok(single.list.includes("LICENSE"));
  assert.deepEqual(single.manifest.files, ["src", "rustify"], "npm ships a LICENSE whatever `files` says");
  assert.deepEqual(single.platform.manifest.files, ["bin", "LICENSE"]);

  // A LICENSE at the top wins over a licenses/ directory the package ships.
  const both = packed({ extraFiles: { LICENSE: "the project's\n", "licenses/vendored.txt": "a vendored library's\n" } });
  assert.deepEqual(both.platform.manifest.files, ["bin", "LICENSE"]);

  // Above a directory that is no repository's root nothing is looked at.
  const loose = packed({ extraFiles: { "../LICENSE": "not the project's\n" } });
  assert.deepEqual(loose.platform.manifest.files, ["bin"]);
  assert.ok(!loose.list.includes("LICENSE"));
});

test("a native package's main package gets the license too, and its `files` list names what npm would not ship by itself", () => {
  const { manifest, list, platform } = packed({
    fields: { bin: undefined, rustify: { bins: { toy: "toy" } } },
    extraFiles: { "LICENSE-MIT": "MIT text\n", "LICENSE-APACHE": "Apache text\n" },
  });
  assert.deepEqual(manifest.files, ["rustify", "LICENSE-APACHE", "LICENSE-MIT"]);
  assert.ok(list.includes("LICENSE-MIT") && list.includes("LICENSE-APACHE"));
  assert.deepEqual(platform.manifest.files, ["bin", "LICENSE-APACHE", "LICENSE-MIT"]);
});

test("the crate's license counts where the package's directory has none, and so does the file its license-file names", () => {
  const inCrate = packed({ args: ["--manifest", "rs/Cargo.toml"], extraFiles: { "rs/LICENSE": "the crate's license\n" } });
  assert.equal(inCrate.platform.read("LICENSE"), "the crate's license\n");
  assert.equal(inCrate.read("LICENSE"), "the crate's license\n", "the crate's directory is left out of the main package, its license is not");
  assert.ok(!inCrate.list.includes("rs/LICENSE"));

  const named = packed({
    args: ["--manifest", "rs/Cargo.toml"],
    extraFiles: { "rs/Cargo.toml": '[package]\nname = "toy"\nversion = "1.0.0"\nlicense-file = "../legal/TERMS.txt"\n', "legal/TERMS.txt": "the terms\n" },
  });
  assert.deepEqual(named.platform.manifest.files, ["bin", "TERMS.txt"]);
  assert.equal(named.platform.read("TERMS.txt"), "the terms\n");
});

test("without a license or the notices the pack goes on, and says so: under GitHub Actions as warnings", () => {
  // A NOTICE file alone is no license.
  const { platform, log } = packed({ extraFiles: { NOTICE: "notice\n", [artifact(otherKey)]: "binary" }, env: { GITHUB_ACTIONS: "true" } });
  assert.deepEqual(platform.manifest.files, ["bin"]);
  assert.match(
    log,
    /^::warning title=LICENSE::no license file found for rustify-unit-pack \(looked in \.\): its packages ship without the project's license, though package.json says "MIT"\. Add the license the project is under to its repository \(LICENSE\); the packer does not make one up\.$/m,
  );
  assert.match(log, new RegExp(`^::warning title=THIRD-PARTY-NOTICES::no THIRD-PARTY-NOTICES beside the binaries for ${PLATFORM_KEYS.filter((k) => k === key || k === otherKey).join(", ")}: those builds ship without`, "m"));
  // Elsewhere, lines of the log.
  const local = packed();
  assert.match(local.log, /\n {2}warning \(LICENSE\): no license file found for rustify-unit-pack/);
  assert.match(local.log, new RegExp(`\\n {2}warning \\(THIRD-PARTY-NOTICES\\): no THIRD-PARTY-NOTICES beside the binaries for ${key}: that build ships`));
});
