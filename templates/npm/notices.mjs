#!/usr/bin/env node
// rustify third-party notices v1 — zero dependencies, runs on node or bun.
//
// Writes THIRD-PARTY-NOTICES for the Rust binaries of one platform: every
// crate the build of those binaries depends on for that target, with its
// license and the license texts found in its source. MIT, Apache-2.0, BSD and
// their like ask that these go with the binaries, so pack.mjs puts the file
// into each platform package, beside the project's own LICENSE.
//
//   notices.mjs --manifest <Cargo.toml> --target <triple> --out <file> [--bins "a b"]
//   notices.mjs --manifest <Cargo.toml> --artifacts <dir> [--bins "a b"]
//
// The second form fills in pack.mjs's --artifacts directory: each platform
// directory in it (linux-x64, win32-arm64, …) that has no THIRD-PARTY-NOTICES
// yet gets one for that platform's target (platforms.json). That is for
// binaries built somewhere else (`prebuilt`), or where the build job could not
// write it.
//
// The crates come from `cargo metadata --filter-platform <triple>`, run on the
// checkout and Cargo.lock the build used, with the default features, which
// are the ones rust-npm-build.yml builds with. From the crates that own the
// binaries (--bins; without a match, the manifest's own package), every
// dependency is followed except dev-dependencies: build scripts and
// procedural macros run at build time and can put code into the binary (a
// vendored C library usually comes from a build-dependency), so they are
// listed too. The workspace's members are the project's own and are named,
// not listed: its LICENSE covers them.
//
// A crate's license texts are the files its source has for them: LICENSE*,
// LICENCE*, COPYING*, COPYRIGHT*, NOTICE*, UNLICENSE*, the files in a
// LICENSES/ directory, and the file its `license-file` names. For a path or
// git dependency without any, the directories above it are looked in, up to
// the repository's root. Identical texts are printed once.
// Where no text is found, the file says so for that crate; nothing is made up.
//
// Exit code 0: written. 1: cargo could not give the crates (the reason is
// printed, as a warning annotation under GitHub Actions). 2: bad arguments.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NOTICES_FILE = "THIRD-PARTY-NOTICES";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// The names a license text goes by, at the top of a crate or a project:
// LICENSE, LICENSE-MIT, license.txt, MIT-LICENSE, UNLICENSE, LICENCE,
// COPYING, COPYRIGHT, NOTICE (which Apache-2.0 asks to pass on as well).
const LICENSE_NAME = /^(?:(?:[a-z0-9.-]*[-_.])?(?:un)?licen[cs]e|copying|copyright|notice)(?:[-_.].*)?$/i;
// …unless it is code or configuration that only happens to be named so.
const NOT_A_TEXT = /\.(?:rs|toml|json|jsonc|js|mjs|cjs|ts|mts|cts|tsx|jsx|py|sh|bash|ya?ml|lock|c|h|cc|cpp|hpp|go|rb|pl|nix|ps1|bat|cmd|exe|dll|so|dylib|a|lib|o|png|jpe?g|gif|svg|ico|zip|gz|tgz)$/i;
// Bigger than any license; a file this size is something else.
const MAX_TEXT_BYTES = 512 * 1024;

// The files in `dir` that hold license texts, by name, sorted: those at its
// top, and those in a LICENSES/ directory (as the REUSE convention has it).
// Paths are absolute.
export function licenseFilesIn(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (isFile(full) && LICENSE_NAME.test(entry.name) && !NOT_A_TEXT.test(entry.name)) found.push(full);
    else if (/^licen[cs]es?$/i.test(entry.name) && isDirectory(full)) {
      for (const inner of safeReaddir(full)) {
        const file = path.join(full, inner);
        if (isFile(file) && !NOT_A_TEXT.test(inner)) found.push(file);
      }
    }
  }
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// Whether one of licenseFilesIn's files is a license itself, and not only a
// NOTICE or COPYRIGHT file that goes with one.
export function isLicense(file) {
  const parts = file.split(/[\\/]/);
  const name = parts[parts.length - 1];
  return /^(?:(?:[a-z0-9.-]*[-_.])?(?:un)?licen[cs]e|copying)(?:[-_.].*)?$/i.test(name) || /^licen[cs]es?$/i.test(parts[parts.length - 2] || "");
}

// Whether npm puts `name` into a package's tarball whatever its `files` list
// says (npm-packlist: /license{,.*[^~$]}, /licence…, /copying…, case aside).
export function npmShips(name) {
  return /^(?:licen[cs]e|copying)(?:\..*[^~$])?$/i.test(name);
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

// `dir` and the directories above it, up to the first one that holds .git
// (the repository's root), that one included. None when no such root is
// above it: then nothing outside `dir` is looked at.
export function upToRepositoryRoot(dir) {
  const chain = [];
  let at = path.resolve(dir);
  for (;;) {
    chain.push(at);
    if (fs.existsSync(path.join(at, ".git"))) return chain;
    const parent = path.dirname(at);
    if (parent === at) return [path.resolve(dir)];
    at = parent;
  }
}

// A license text as it is compared and printed: LF line ends, no trailing
// blanks, no blank lines around it. Undefined for a file that is no text.
function readText(file) {
  let bytes;
  try {
    if (fs.statSync(file).size > MAX_TEXT_BYTES) return undefined;
    bytes = fs.readFileSync(file);
  } catch {
    return undefined;
  }
  if (bytes.includes(0)) return undefined;
  const text = bytes
    .toString("utf8")
    .replace(/^﻿/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
  return text || undefined;
}

// The crates of the build: the packages that own the binaries (`roots`), the
// workspace's other members they use (`own`, the project's), and every other
// crate they depend on, dev-dependencies aside (`crates`, sorted by name and
// version).
export function cratesOf(metadata, bins = []) {
  const packages = new Map(metadata.packages.map((pkg) => [pkg.id, pkg]));
  const members = new Set(metadata.workspace_members || []);
  const nodes = new Map((metadata.resolve?.nodes || []).map((node) => [node.id, node]));
  let roots = [...members].filter((id) =>
    (packages.get(id)?.targets || []).some((target) => target.kind.includes("bin") && bins.includes(target.name)),
  );
  if (!roots.length) roots = metadata.resolve?.root ? [metadata.resolve.root] : [...members];
  const seen = new Set();
  const queue = [...roots];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const dep of nodes.get(id)?.deps || []) {
      // cargo older than 1.41 gives no dep_kinds: take the dependency.
      const kinds = dep.dep_kinds?.length ? dep.dep_kinds : [{ kind: null }];
      if (kinds.some((k) => k.kind !== "dev")) queue.push(dep.pkg);
    }
  }
  const byName = (a, b) => (a.name === b.name ? compareVersions(a.version, b.version) : a.name < b.name ? -1 : 1);
  const pick = (keep) => [...seen].filter(keep).map((id) => packages.get(id)).filter(Boolean).sort(byName);
  return {
    roots: roots.map((id) => packages.get(id)).filter(Boolean),
    own: pick((id) => members.has(id) && !roots.includes(id)),
    crates: pick((id) => !members.has(id)),
  };
}

function compareVersions(a, b) {
  const pa = a.split(/[.+-]/);
  const pb = b.split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "";
    const y = pb[i] ?? "";
    if (x === y) continue;
    const nx = Number(x);
    const ny = Number(y);
    if (x !== "" && y !== "" && Number.isInteger(nx) && Number.isInteger(ny)) return nx - ny;
    return x < y ? -1 : 1;
  }
  return 0;
}

// The license texts in a crate's source: [{ file, text }], `file` relative
// to the crate's directory with forward slashes.
export function textsOf(pkg) {
  const dir = path.dirname(pkg.manifest_path);
  const files = [];
  if (pkg.license_file) files.push(path.resolve(dir, pkg.license_file));
  files.push(...licenseFilesIn(dir));
  // A path dependency (no source), or a crate from a git repository, may keep
  // its license above itself, as a crate in a repository of several does:
  // looked for up to the repository's root (cargo's checkouts have .git).
  if ((!pkg.source || pkg.source.startsWith("git+")) && !files.length) {
    for (const above of upToRepositoryRoot(dir).slice(1)) {
      const found = licenseFilesIn(above);
      if (found.length) {
        files.push(...found);
        break;
      }
    }
  }
  const texts = [];
  const read = new Set();
  for (const file of files) {
    const real = realpath(file);
    if (read.has(real)) continue;
    read.add(real);
    const text = readText(file);
    if (text !== undefined) texts.push({ file: path.relative(dir, file).split(path.sep).join("/"), text });
  }
  return texts;
}

function realpath(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

// Where a crate comes from, in words fit for the file: its repository when it
// names one, and otherwise its source.
function originOf(pkg) {
  const source = pkg.source || "";
  if (pkg.repository) return pkg.repository;
  if (source.startsWith("registry+https://github.com/rust-lang/crates.io-index") || source.startsWith("sparse+https://index.crates.io/")) {
    return `https://crates.io/crates/${pkg.name}/${pkg.version}`;
  }
  if (source.startsWith("git+")) return source.slice(4).replace(/\?[^#]*/, "");
  if (source) return source.replace(/^(?:registry|sparse)\+/, "");
  return "a path dependency of the project";
}

// `text` in lines of at most `width` characters (a longer word keeps its
// own line): the first begins with `lead`, the others with `hang`.
function wrap(text, { width = 80, lead = "", hang = "" } = {}) {
  const lines = [];
  let line = lead;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const fresh = line === lead || line === hang;
    if (!fresh && line.length + 1 + word.length > width) {
      lines.push(line);
      line = hang + word;
    } else {
      line = fresh ? line + word : `${line} ${word}`;
    }
  }
  lines.push(line);
  return lines.join("\n");
}

const RULE = "=".repeat(80);
const label = (pkg) => `${pkg.name} ${pkg.version}`;
const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

// The text of THIRD-PARTY-NOTICES. `crates` is cratesOf's answer; `texts`
// gives a crate's license texts (textsOf, or a stand-in in tests).
export function render({ target, bins = [], roots, own, crates, texts = textsOf, lockAbsent = false }) {
  const groups = new Map(); // normalized text → { n, file, text, users }
  const entries = crates.map((pkg) => {
    const found = texts(pkg);
    const refs = found.map(({ file, text }) => {
      // Texts that differ only in their spacing are one text.
      const key = crypto.createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex");
      let group = groups.get(key);
      if (!group) {
        group = { n: groups.size + 1, file, text, users: [] };
        groups.set(key, group);
      }
      group.users.push(label(pkg));
      return `${group.n} (${file})`;
    });
    return { pkg, refs };
  });
  const missing = entries.filter((e) => !e.refs.length).map((e) => e.pkg);

  const out = [];
  const one = bins.length === 1;
  const programs = bins.length ? list(bins) : "the programs in this package";
  const them = one ? "the program" : "the programs";
  out.push("THIRD-PARTY NOTICES", "");
  out.push(wrap(`Third-party software in ${programs}, built for ${target}.`), "");
  const projectCrates = [...roots, ...own].map(label);
  const others = crates.length === 0 ? "no other crate" : crates.length === 1 ? "the crate listed below" : `the ${crates.length} crates listed below`;
  out.push(
    wrap(
      `${one ? "This program is" : "These programs are"} built from ${list(projectCrates)}, the project's own (see its LICENSE), and from ${others}.` +
        (crates.length ? ` Their licenses ask that their notices go with ${them}. The license texts found in each crate's source follow the list.` : ""),
    ),
    "",
  );
  out.push(
    wrap(
      `The list is every crate that \`cargo metadata --filter-platform ${target}\` gives as a dependency of ${them}, ` +
        "with the default features: build-time crates included (build scripts, procedural macros), dev-dependencies left out." +
        (lockAbsent ? " The project has no Cargo.lock, so the versions were resolved anew for this list and may differ from the build's." : ""),
    ),
    "",
  );
  out.push(
    wrap(
      "Not listed: the Rust standard library, which is part of every Rust program (MIT OR Apache-2.0; its notices are in the COPYRIGHT files of the Rust toolchain and at https://github.com/rust-lang/rust), " +
        "and C libraries the build links (the system's, or ones a build script fetches).",
    ),
    "",
  );
  if (missing.length) {
    out.push(
      wrap(
        `No license text was found in the source of ${missing.length === 1 ? "1 crate" : `${missing.length} crates`}: ${list(missing.map(label))}. ` +
          "The list gives the license their Cargo.toml declares; see each crate's repository for its text.",
      ),
      "",
    );
  }

  if (crates.length) {
    out.push(RULE, `Crates (${crates.length})`, RULE, "");
    for (const { pkg, refs } of entries) {
      out.push(label(pkg));
      const declared = pkg.license || (pkg.license_file ? `see its license file (license-file = "${pkg.license_file}")` : "none declared in its Cargo.toml");
      out.push(`  License: ${declared}`);
      out.push(`  From: ${originOf(pkg)}`);
      if (refs.length) out.push(wrap(`License texts: ${refs.join(", ")}`, { lead: "  ", hang: "    " }));
      else {
        out.push("  License texts: NONE FOUND in its source.");
        if (pkg.authors?.length) out.push(wrap(`Authors, per its Cargo.toml: ${pkg.authors.join(", ")}`, { lead: "  ", hang: "    " }));
      }
      out.push("");
    }
    if (groups.size) {
      out.push(RULE, `License texts (${groups.size})`, RULE, "");
      for (const group of groups.values()) {
        out.push("-".repeat(80));
        out.push(wrap(`${group.n}. ${group.file}, of ${list(group.users)}`, { hang: "   " }));
        out.push("-".repeat(80), "", group.text, "");
      }
    }
  }
  return { text: out.join("\n").replace(/\n+$/, "\n"), missing };
}

// What `cargo metadata` says about the crate at `manifest`, for `target`.
// The checkout stays as it was: a Cargo.lock that cargo writes on the way is
// taken away again where the project has none, and put back as it was where
// cargo brought a stale one up to date. (The pack job runs this on a checkout
// it then packs.)
export function cargoMetadata(manifest, target) {
  const run = (args) =>
    execFileSync("cargo", args, { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  let lock = "";
  try {
    const workspace = run(["locate-project", "--workspace", "--message-format", "plain", "--manifest-path", manifest]).trim();
    lock = path.join(path.dirname(workspace), "Cargo.lock");
  } catch {}
  let before;
  try {
    if (lock) before = fs.readFileSync(lock);
  } catch {}
  const lockAbsent = Boolean(lock) && before === undefined;
  try {
    const metadata = JSON.parse(run(["metadata", "--format-version", "1", "--filter-platform", target, "--manifest-path", manifest]));
    return { metadata, lockAbsent };
  } catch (err) {
    const said = String(err.stderr || err.message || err).trim().split("\n").filter(Boolean).slice(-3).join(" / ");
    throw new Error(`cargo metadata failed for ${target}: ${said}`);
  } finally {
    try {
      if (lockAbsent) fs.rmSync(lock, { force: true });
      else if (before !== undefined && !before.equals(fs.readFileSync(lock))) fs.writeFileSync(lock, before);
    } catch {}
  }
}

// Writes the notices for one target. Returns what render() returned.
export function writeNotices({ manifest, target, bins = [], out, metadataFile }) {
  let metadata;
  let lockAbsent = false;
  if (metadataFile) metadata = JSON.parse(fs.readFileSync(metadataFile, "utf8"));
  else ({ metadata, lockAbsent } = cargoMetadata(manifest, target));
  const found = cratesOf(metadata, bins);
  const named = bins.length ? bins : found.roots.flatMap((pkg) => pkg.targets.filter((t) => t.kind.includes("bin")).map((t) => t.name));
  const result = render({ target, bins: named, ...found, lockAbsent });
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, result.text);
  return { ...result, crates: found.crates };
}

function warn(message) {
  if (process.env.GITHUB_ACTIONS === "true") console.log(`::warning title=THIRD-PARTY-NOTICES::${message.replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}`);
  else console.error(`notices.mjs: ${message}`);
}

function report(where, result) {
  const gaps = result.missing.length ? `; no license text found for ${result.missing.map(label).join(", ")}` : "";
  console.log(`${where}: ${result.crates.length} third-party crate${result.crates.length === 1 ? "" : "s"}${gaps}`);
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const key = arg.startsWith("--") ? (eq === -1 ? arg.slice(2) : arg.slice(2, eq)) : null;
    if (!key || !["manifest", "target", "out", "bins", "artifacts", "metadata"].includes(key)) throw new Error(`unknown argument ${arg}`);
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined) throw new Error(`--${key} needs a value`);
    opts[key] = value;
  }
  if (!opts.manifest && !opts.metadata) throw new Error("--manifest <Cargo.toml> is required");
  if (opts.artifacts ? opts.target || opts.out : !opts.target || !opts.out) {
    throw new Error("give --target <triple> and --out <file>, or --artifacts <dir>");
  }
  return opts;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`notices.mjs: ${err.message}`);
    process.exit(2);
  }
  const bins = (opts.bins || "").split(/\s+/).filter(Boolean);
  const jobs = [];
  if (opts.artifacts) {
    const platforms = JSON.parse(fs.readFileSync(path.join(HERE, "platforms.json"), "utf8"));
    for (const key of safeReaddir(opts.artifacts)) {
      const dir = path.join(opts.artifacts, key);
      if (!platforms[key] || !isDirectory(dir)) continue;
      if (fs.existsSync(path.join(dir, NOTICES_FILE))) {
        console.log(`${key}: has its ${NOTICES_FILE} already`);
        continue;
      }
      jobs.push({ key, target: platforms[key].triple, out: path.join(dir, NOTICES_FILE) });
    }
  } else {
    jobs.push({ key: opts.target, target: opts.target, out: opts.out });
  }
  let failed = false;
  for (const job of jobs) {
    try {
      report(job.key, writeNotices({ manifest: opts.manifest, target: job.target, bins, out: job.out, metadataFile: opts.metadata }));
    } catch (err) {
      failed = true;
      warn(`not written for ${job.key}: ${err.message}`);
    }
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
