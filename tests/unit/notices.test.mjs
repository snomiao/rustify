// Unit tests for templates/npm/notices.mjs, which writes THIRD-PARTY-NOTICES:
// the crates compiled into a platform's binaries, with their license texts.
// The last tests run the real `cargo metadata` on a workspace of path
// dependencies (no network); they are skipped where cargo is not installed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { NOTICES_FILE, cratesOf, isLicense, licenseFilesIn, npmShips, render, textsOf, upToRepositoryRoot } from "../../templates/npm/notices.mjs";

const NOTICES = fileURLToPath(new URL("../../templates/npm/notices.mjs", import.meta.url));

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-notices-"));
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (content !== null) fs.writeFileSync(target, content);
  }
  return root;
}

const names = (dir, files) => files.map((file) => path.relative(dir, file).split(path.sep).join("/"));

test("license texts are found by the names they go by, and code that is only named so is not", () => {
  const dir = tree({
    LICENSE: "a",
    "LICENSE-MIT": "b",
    "LICENSE-APACHE": "c",
    "MIT-LICENSE": "d",
    "license.txt": "e",
    COPYING: "f",
    NOTICE: "g",
    "COPYRIGHT.md": "h",
    UNLICENSE: "i",
    "LICENSES/Apache-2.0.txt": "j",
    "license.rs": "no",
    "license-checker.json": "no",
    "licenses.md": "no",
    "src/LICENSE": "no",
    "README.md": "no",
    // A directory named like a license is none.
    "LICENSE.d/readme": "no",
  });
  try {
    assert.deepEqual(names(dir, licenseFilesIn(dir)), [
      "COPYING",
      "COPYRIGHT.md",
      "LICENSE",
      "LICENSE-APACHE",
      "LICENSE-MIT",
      "LICENSES/Apache-2.0.txt",
      "MIT-LICENSE",
      "NOTICE",
      "UNLICENSE",
      "license.txt",
    ]);
    // A NOTICE or COPYRIGHT file goes with a license, and is none itself.
    assert.deepEqual(
      ["LICENSE", "LICENSE-MIT", "MIT-LICENSE", "license.txt", "COPYING", "UNLICENSE", "LICENSES/MIT.txt", "NOTICE", "COPYRIGHT"].map(isLicense),
      [true, true, true, true, true, true, true, false, false],
    );
    // npm ships these whatever a `files` list says, and no other.
    assert.deepEqual(["LICENSE", "license.md", "LICENCE", "COPYING", "LICENSE-MIT", "LICENSES", "NOTICE"].map(npmShips), [true, true, true, true, false, false, false]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the directories above a crate are looked in only up to the repository's root", () => {
  const dir = tree({ "repo/.git/HEAD": "ref", "repo/crates/a/Cargo.toml": "" });
  try {
    const a = path.join(dir, "repo", "crates", "a");
    assert.deepEqual(upToRepositoryRoot(a), [a, path.dirname(a), path.join(dir, "repo")]);
    // Without a repository above it, nothing but the directory itself.
    const loose = path.join(dir, "loose");
    fs.mkdirSync(loose);
    assert.deepEqual(upToRepositoryRoot(loose), [loose]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// `cargo metadata` as it looks for an app with binaries `app` and `tool`, a
// workspace member `app-core`, and a few third-party crates.
const pkg = (name, version, extra = {}) => ({
  id: `registry+https://github.com/rust-lang/crates.io-index#${name}@${version}`,
  name,
  version,
  license: "MIT",
  license_file: null,
  source: "registry+https://github.com/rust-lang/crates.io-index",
  manifest_path: `/registry/${name}-${version}/Cargo.toml`,
  targets: [{ kind: ["lib"], name }],
  authors: [],
  repository: null,
  ...extra,
});
const member = (name, bins = []) =>
  pkg(name, "1.0.0", { id: `path+file:///work/${name}#1.0.0`, source: null, manifest_path: `/work/${name}/Cargo.toml`, targets: bins.map((bin) => ({ kind: ["bin"], name: bin })) });
const edge = (to, ...kinds) => ({ name: to.name, pkg: to.id, dep_kinds: kinds.map((kind) => ({ kind, target: null })) });

function metadata() {
  const app = member("app", ["app", "tool"]);
  const core = member("app-core");
  const unused = member("app-bench");
  const serde = pkg("serde", "1.0.200");
  const derive = pkg("serde_derive", "1.0.200");
  const cc = pkg("cc", "1.1.0");
  const vendored = pkg("libz-src", "1.3.0");
  const itoa = pkg("itoa", "1.0.0");
  const proptest = pkg("proptest", "1.4.0");
  const nodes = [
    { id: app.id, deps: [edge(core, null), edge(serde, null), edge(proptest, "dev"), edge(cc, "build"), edge(itoa, "dev", null)] },
    { id: core.id, deps: [edge(serde, null), edge(vendored, "build")] },
    { id: serde.id, deps: [edge(derive, null)] },
    { id: derive.id, deps: [] },
    { id: cc.id, deps: [] },
    { id: vendored.id, deps: [] },
    { id: itoa.id, deps: [] },
    { id: proptest.id, deps: [edge(serde, null)] },
    { id: unused.id, deps: [edge(proptest, null)] },
  ];
  return {
    packages: [app, core, unused, serde, derive, cc, vendored, itoa, proptest],
    workspace_members: [app.id, core.id, unused.id],
    resolve: { root: null, nodes },
  };
}

test("the crates of a build: what the binaries' package depends on, build-time crates included, dev-dependencies and the project's own left out", () => {
  const { roots, own, crates } = cratesOf(metadata(), ["app", "tool"]);
  assert.deepEqual(roots.map((p) => p.name), ["app"]);
  assert.deepEqual(own.map((p) => p.name), ["app-core"], "a member the binaries use is named as the project's own; one they do not use is not");
  assert.deepEqual(crates.map((p) => p.name), ["cc", "itoa", "libz-src", "serde", "serde_derive"], "a crate that is both a dev- and a normal dependency counts; proptest, a dev-dependency only, does not");
  // Binaries named otherwise (a prebuilt build renamed them): the workspace's members are the roots.
  const renamed = cratesOf(metadata(), ["otoji-full"]);
  assert.deepEqual(renamed.roots.map((p) => p.name), ["app", "app-core", "app-bench"]);
  assert.ok(renamed.crates.some((p) => p.name === "proptest"), "app-bench uses proptest as a normal dependency");
  // A manifest that is a package: its package is the root.
  const meta = metadata();
  meta.resolve.root = meta.packages[1].id;
  assert.deepEqual(cratesOf(meta, []).roots.map((p) => p.name), ["app-core"]);
});

test("the notices list every crate with its license, print each text once, and say where no text was found", () => {
  const meta = metadata();
  meta.packages.find((p) => p.name === "libz-src").license = null;
  meta.packages.find((p) => p.name === "libz-src").license_file = "zlib/LICENSE";
  const cc = meta.packages.find((p) => p.name === "cc");
  cc.license = null;
  cc.authors = ["Alex <alex@example.com>"];
  meta.packages.find((p) => p.name === "serde").repository = "https://github.com/serde-rs/serde";
  const apache = "Apache License\nVersion 2.0, January 2004\n\nTERMS AND CONDITIONS";
  const texts = {
    serde: [{ file: "LICENSE-APACHE", text: apache }, { file: "LICENSE-MIT", text: "Copyright (c) David Tolnay\n\nPermission is hereby granted" }],
    // The same text with other spacing: printed once.
    serde_derive: [{ file: "LICENSE-APACHE", text: apache.replace("\n\n", "\n   \n").replace("Apache License", "  Apache License") }],
    itoa: [{ file: "LICENSE-APACHE", text: apache }],
    "libz-src": [{ file: "zlib/LICENSE", text: "zlib license text" }],
  };
  const { roots, own, crates } = cratesOf(meta, ["app", "tool"]);
  const { text, missing } = render({ target: "x86_64-unknown-linux-musl", bins: ["app", "tool"], roots, own, crates, texts: (p) => texts[p.name] || [] });
  // The prose is wrapped at 80 columns; read it as one line.
  const flat = text.replace(/\s+/g, " ");
  assert.match(text, /^THIRD-PARTY NOTICES\n\nThird-party software in app and tool, built for x86_64-unknown-linux-musl\.\n/);
  assert.match(flat, /These programs are built from app 1\.0\.0 and app-core 1\.0\.0, the project's own \(see its LICENSE\), and from the 5 crates listed below\./);
  assert.match(flat, /`cargo metadata --filter-platform x86_64-unknown-linux-musl`/);
  assert.match(flat, /Not listed: the Rust standard library/);
  assert.match(flat, /No license text was found in the source of 1 crate: cc 1\.1\.0\./);
  assert.ok(text.split("\n").every((line) => line.length <= 80 || !/\s/.test(line.trim())), "no line is longer than 80 columns where it could break");
  assert.deepEqual(missing.map((p) => p.name), ["cc"]);
  assert.match(text, /\ncc 1\.1\.0\n {2}License: none declared in its Cargo\.toml\n {2}From: https:\/\/crates\.io\/crates\/cc\/1\.1\.0\n {2}License texts: NONE FOUND in its source\.\n {2}Authors, per its Cargo\.toml: Alex <alex@example\.com>\n/);
  assert.match(text, /\nlibz-src 1\.3\.0\n {2}License: see its license file \(license-file = "zlib\/LICENSE"\)\n/);
  assert.match(text, /\nserde 1\.0\.200\n {2}License: MIT\n {2}From: https:\/\/github\.com\/serde-rs\/serde\n {2}License texts: 1 \(LICENSE-APACHE\), 3 \(LICENSE-MIT\)\n/);
  assert.match(text, /\nserde_derive 1\.0\.200\n {2}License: MIT\n.*\n {2}License texts: 1 \(LICENSE-APACHE\)\n/);
  assert.match(text, /\n1\. LICENSE-APACHE, of itoa 1\.0\.0, serde 1\.0\.200 and serde_derive 1\.0\.200\n/);
  assert.equal(text.match(/Version 2\.0, January 2004/g).length, 1, "the Apache text once");
  assert.match(text, /License texts \(3\)/);
  assert.doesNotMatch(text, /proptest|app-bench/);
  // Nothing in it changes from one run to the next.
  assert.equal(render({ target: "x86_64-unknown-linux-musl", bins: ["app", "tool"], roots, own, crates, texts: (p) => texts[p.name] || [] }).text, text);
});

test("a build with no third-party crate says so", () => {
  const app = member("app", ["app"]);
  const { text } = render({ target: "aarch64-apple-darwin", bins: ["app"], ...cratesOf({ packages: [app], workspace_members: [app.id], resolve: { root: app.id, nodes: [{ id: app.id, deps: [] }] } }, ["app"]) });
  assert.match(text.replace(/\s+/g, " "), /This program is built from app 1\.0\.0, the project's own \(see its LICENSE\), and from no other crate\./);
  assert.doesNotMatch(text, /Crates \(|No license text/);
});

test("a crate's texts: its license files, the file its license-file names, and for a path dependency the license above it", () => {
  const dir = tree({
    "registry/a-1.0.0/Cargo.toml": "",
    "registry/a-1.0.0/LICENSE-MIT": "MIT text\r\n\r\n",
    "registry/a-1.0.0/legal/TERMS.txt": "terms of a",
    "registry/b-1.0.0/Cargo.toml": "",
    "repo/.git/HEAD": "",
    "repo/LICENSE": "the repository's license",
    "repo/vendor/c/Cargo.toml": "",
    "repo/vendor/d/Cargo.toml": "",
    "repo/vendor/d/COPYING": "d's own",
    "repo/vendor/d/binary-LICENSE": Buffer.from([0x7f, 0, 1, 2]),
    "git/checkouts/e-1a2b/3c4d/.git/HEAD": "",
    "git/checkouts/e-1a2b/3c4d/LICENSE-MIT": "e's repository license",
    "git/checkouts/e-1a2b/3c4d/crates/e/Cargo.toml": "",
  });
  try {
    const at = (rel, extra = {}) => ({ manifest_path: path.join(dir, rel, "Cargo.toml"), source: "registry+https://github.com/rust-lang/crates.io-index", license_file: null, ...extra });
    assert.deepEqual(textsOf(at("registry/a-1.0.0", { license_file: "legal/TERMS.txt" })), [
      { file: "legal/TERMS.txt", text: "terms of a" },
      { file: "LICENSE-MIT", text: "MIT text" },
    ]);
    // A crate from a registry is only its own source.
    assert.deepEqual(textsOf(at("registry/b-1.0.0")), []);
    // A path dependency without a text of its own: the repository's above it.
    assert.deepEqual(textsOf(at("repo/vendor/c", { source: null })), [{ file: "../../LICENSE", text: "the repository's license" }]);
    // One with a text of its own keeps to it; a file that is no text is left out.
    assert.deepEqual(textsOf(at("repo/vendor/d", { source: null })), [{ file: "COPYING", text: "d's own" }]);
    // A crate from a git repository of several: the license at the checkout's root.
    assert.deepEqual(textsOf(at("git/checkouts/e-1a2b/3c4d/crates/e", { source: "git+https://github.com/x/e?rev=3c4d#3c4d" })), [
      { file: "../../LICENSE-MIT", text: "e's repository license" },
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ───────────────────────────── with cargo itself ─────────────────────────────

const hasCargo = spawnSync("cargo", ["--version"], { stdio: "ignore" }).status === 0;
const env = { ...process.env, CARGO_NET_OFFLINE: "true", GITHUB_ACTIONS: "" };

// An app whose dependencies are all paths: one on every system, one on
// Windows only, one for its build script, one for its tests, and two whose
// license is in an odd place or nowhere.
function workspace() {
  const crate = (name, toml = "", files = {}) => ({
    [`${name}/Cargo.toml`]: `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n${toml}`,
    [`${name}/src/lib.rs`]: "",
    ...Object.fromEntries(Object.entries(files).map(([file, content]) => [`${name}/${file}`, content])),
  });
  return tree({
    ...crate(
      "app",
      'license = "MIT"\n' +
        '[[bin]]\nname = "app"\npath = "src/main.rs"\n' +
        '[dependencies]\neverywhere = { path = "../everywhere" }\nodd = { path = "../odd" }\nbare = { path = "../bare" }\n' +
        "[target.'cfg(windows)'.dependencies]\nwinonly = { path = \"../winonly\" }\n" +
        '[build-dependencies]\nbuildtime = { path = "../buildtime" }\n' +
        '[dev-dependencies]\ntestonly = { path = "../testonly" }\n' +
        "[workspace]\n",
      { "src/main.rs": "fn main() {}\n" },
    ),
    ...crate("everywhere", 'license = "MIT OR Apache-2.0"\n', { "LICENSE-MIT": "Copyright everywhere\n", "LICENSE-APACHE": "Apache text\n" }),
    ...crate("odd", 'license-file = "legal/TERMS"\n', { "legal/TERMS": "odd's own terms\n" }),
    ...crate("bare", 'license = "BSD-3-Clause"\nauthors = ["Bare Author"]\n'),
    ...crate("winonly", 'license = "MIT"\n', { LICENSE: "Copyright winonly\n" }),
    ...crate("buildtime", 'license = "Zlib"\n', { LICENSE: "Copyright buildtime\n" }),
    ...crate("testonly", 'license = "MIT"\n', { LICENSE: "Copyright testonly\n" }),
  });
}

test("with cargo: each target gets the crates its build depends on, and the checkout keeps no Cargo.lock it did not have", { skip: !hasCargo && "cargo is not installed" }, () => {
  const dir = workspace();
  try {
    const manifest = path.join(dir, "app", "Cargo.toml");
    const write = (target) => {
      const out = path.join(dir, "out", target);
      const log = execFileSync(process.execPath, [NOTICES, "--manifest", manifest, "--bins", "app", "--target", target, "--out", out], { encoding: "utf8", env });
      return { log, text: fs.readFileSync(out, "utf8") };
    };
    const linux = write("x86_64-unknown-linux-musl");
    const windows = write("aarch64-pc-windows-msvc");
    assert.equal(linux.log, "x86_64-unknown-linux-musl: 4 third-party crates; no license text found for bare 0.1.0\n");
    assert.equal(windows.log, "aarch64-pc-windows-msvc: 5 third-party crates; no license text found for bare 0.1.0\n");
    const listed = (text) => [...text.matchAll(/^([a-z]+) 0\.1\.0$/gm)].map((m) => m[1]);
    assert.deepEqual(listed(linux.text), ["bare", "buildtime", "everywhere", "odd"]);
    assert.deepEqual(listed(windows.text), ["bare", "buildtime", "everywhere", "odd", "winonly"]);
    assert.match(linux.text, /\nodd 0\.1\.0\n {2}License: see its license file \(license-file = "legal\/TERMS"\)\n {2}From: a path dependency of the project\n {2}License texts: \d \(legal\/TERMS\)\n/);
    assert.match(linux.text, /\nbare 0\.1\.0\n {2}License: BSD-3-Clause\n.*\n {2}License texts: NONE FOUND in its source\.\n {2}Authors, per its Cargo\.toml: Bare Author\n/);
    assert.match(linux.text, /odd's own terms/);
    assert.match(windows.text, /Copyright winonly/);
    assert.doesNotMatch(linux.text, /winonly|testonly/);
    assert.match(linux.text.replace(/\s+/g, " "), /The project has no Cargo\.lock, so the versions were resolved anew/);
    assert.ok(!fs.existsSync(path.join(dir, "app", "Cargo.lock")), "the lock file cargo wrote on the way is gone");

    // With a lock file, it stays, and the notices do not mention it.
    execFileSync("cargo", ["generate-lockfile", "--manifest-path", manifest], { env, stdio: "ignore" });
    const lockFile = path.join(dir, "app", "Cargo.lock");
    const fresh = fs.readFileSync(lockFile, "utf8");
    const locked = write("x86_64-unknown-linux-musl");
    assert.equal(fs.readFileSync(lockFile, "utf8"), fresh);
    assert.doesNotMatch(locked.text, /no Cargo\.lock/);
    // A stale one, which cargo brings up to date on the way, is put back as it was.
    const stale = fresh.replace(/\n\[\[package\]\]\nname = "testonly"\n[^[]*/, "\n");
    assert.notEqual(stale, fresh);
    fs.writeFileSync(lockFile, stale);
    write("x86_64-unknown-linux-musl");
    assert.equal(fs.readFileSync(lockFile, "utf8"), stale);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("with cargo: --artifacts writes the notices of each platform that has none, and keeps those that are there", { skip: !hasCargo && "cargo is not installed" }, () => {
  const dir = workspace();
  try {
    const artifacts = path.join(dir, "artifacts");
    for (const key of ["linux-arm64", "win32-x64", "not-a-platform"]) fs.mkdirSync(path.join(artifacts, key), { recursive: true });
    fs.writeFileSync(path.join(artifacts, "win32-x64", NOTICES_FILE), "the build's own\n");
    const log = execFileSync(process.execPath, [NOTICES, "--manifest", path.join(dir, "app", "Cargo.toml"), "--bins", "app", "--artifacts", artifacts], { encoding: "utf8", env });
    assert.match(log, /^linux-arm64: 4 third-party crates; no license text found for bare 0\.1\.0$/m);
    assert.match(log, /^win32-x64: has its THIRD-PARTY-NOTICES already$/m);
    assert.match(fs.readFileSync(path.join(artifacts, "linux-arm64", NOTICES_FILE), "utf8"), /built for aarch64-unknown-linux-musl\./);
    assert.equal(fs.readFileSync(path.join(artifacts, "win32-x64", NOTICES_FILE), "utf8"), "the build's own\n");
    assert.ok(!fs.existsSync(path.join(artifacts, "not-a-platform", NOTICES_FILE)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("with cargo: when cargo cannot read the crate, nothing is written, and under GitHub Actions the reason is a warning", { skip: !hasCargo && "cargo is not installed" }, () => {
  const dir = tree({ "broken/Cargo.toml": "[package\n" });
  try {
    const out = path.join(dir, "out");
    const run = spawnSync(process.execPath, [NOTICES, "--manifest", path.join(dir, "broken", "Cargo.toml"), "--target", "x86_64-apple-darwin", "--out", out], {
      encoding: "utf8",
      env: { ...env, GITHUB_ACTIONS: "true" },
    });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /^::warning title=THIRD-PARTY-NOTICES::not written for x86_64-apple-darwin: cargo metadata failed for x86_64-apple-darwin: /m);
    assert.ok(!fs.existsSync(out));
    // Arguments that make no sense are another exit code.
    assert.equal(spawnSync(process.execPath, [NOTICES, "--manifest", "x", "--target", "y"], { env }).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
