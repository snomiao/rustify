#!/usr/bin/env node
// rustify npm packer v6 — zero dependencies, runs on node or bun.
// (v6: launchers keep `#!/usr/bin/env bun`, bun first, and the package gets
// a postinstall (templates/npm/postinstall.cjs, as rustify/postinstall.cjs)
// that gives them `#!/usr/bin/env node` where no bun can be found, so that a
// machine with node and no bun starts the commands too; bun runs no such
// script and needs none. rustify.runtime "node" writes node launchers and no
// postinstall. The packed package.json says launcher 6, which starts a
// command's JavaScript with node where its line names bun and bun is
// missing, in a package whose engines name node, and with bun where its line
// names node and node is missing; the packer says which commands'
// JavaScript only bun can run.)
// (v5: the packed package.json says, for the binary behind each command, which
// hand-back helper it carries, read from the binaries themselves (helper.mjs),
// and whether the package is "native" or "hybrid". Launcher v5 goes by both
// when bun's shim on Windows is to start a command from the commands
// directory: see "the commands directory" in launcher.cjs. For a "hybrid"
// package it also says which file of the project's own each command was
// until now (`rustify.js`, from the project's `bin`), and keeps that file in
// the package: launcher v5 starts it where no native binary is to be had.)
//
// Turns prebuilt native binaries into npm packages that install with
// `bun i -g <name>` or `npm i -g <name>` on any supported machine:
//
//   <name>@<version>              the package users install: launchers only
//   <name>@<version>-linux-x64    one per platform: the binaries, with os/cpu set
//   ...
//
// Every platform build is published under the SAME package name with a
// suffixed version, and the main package depends on it through an npm alias
// ("<name>-linux-x64": "npm:<name>@<version>-linux-x64"). One package name
// means one npm trusted-publisher setup and no per-platform names to create.
//
// Usage:
//   pack.mjs pack    --artifacts <dir> [--package <package.json>] [--manifest <Cargo.toml>]
//                    [--version <v>] [--tag <dist-tag>] [--out <dir>] [--allow-missing]
//   pack.mjs publish [--out <dir>] [--registry <url>] [--provenance] [--dry-run]
//                    [--await-platforms <seconds>]
//
// publish sends the platform builds, waits until the registry serves each of
// them (listed, and its tarball answered; see await-registry.mjs for why
// listed is not enough), and only then sends the package users install.
// --await-platforms is how long it waits, 600 seconds unless said (that fits
// the 15 minutes projects give their publish job), 0 for not at all. When the time is up the package users install is not published and
// the exit code is 1: run publish again, what is published is skipped.
//
// pack writes down in publish.json which files of each package are
// executable, and publish makes them executable again before npm packs them.
// The packed directory usually travels as a CI artifact between the two, and
// artifacts do not keep file modes.
//
// <artifacts> holds one directory per platform key (linux-x64, darwin-arm64,
// win32-x64, ...) containing the built binaries.
//
// --manifest names the Cargo.toml of the crate the binaries were built from.
// It matters for a "hybrid" package without a `files` list, which ships its
// whole directory: the crate's directory (sources, parity cases, fixtures) is
// then left out of the npm package. Nothing is left out when the package has
// a `files` list, since the project chose what it ships, or when the crate's
// directory is the package's own. Without the option the crate is shipped, as
// it was before the option existed.
//
// Every platform package gets the project's license files (LICENSE,
// LICENSE-MIT, …: from the package's directory, else the crate's, else the
// directories above it up to the repository's root) and the
// THIRD-PARTY-NOTICES its build left in <artifacts>/<key>/ (notices.mjs
// writes it). The main package gets the license where npm would ship none.
// Where either is missing, the pack warns and goes on.
//
// Configuration lives in the project's package.json:
//   "rustify": {
//     "bins":    { "<npm command>": "<cargo bin name>", ... },  // may be empty:
//                // then the commands stay JavaScript, the binaries in "extra"
//                // ride along in the platform packages, and the JavaScript
//                // finds them with templates/npm/native-binary.mjs
//     "mode":    "native" | "hybrid",   // hybrid keeps the package's JS files;
//                // native keeps no command of JavaScript, but ships the files
//                // its own `files` list names (a library, data the binary
//                // reads, updates.mjs) with `exports` and the like
//     "runtime": "bun" | "node",        // shebang of the launcher; default bun,
//                // with a postinstall that switches it to node where no bun is
//     "extra":   ["<cargo bin shipped beside the others, without a command>"],
//     "extraPlatforms": { "<extra>": ["win32-x64", ...] },  // an extra that only
//                // some platforms have; without an entry it ships everywhere
//     "platforms": ["linux-x64", ...]   // only if the project cannot build all;
//                                       // default: every platform in platforms.json
//   }

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_REGISTRY, awaitRegistry, describe, packedVersions } from "./await-registry.mjs";
import { helperIn, helperName, leastHelper } from "./helper.mjs";
import { NOTICES_FILE, isLicense, licenseFilesIn, npmShips, upToRepositoryRoot } from "./notices.mjs";
import { RUSTIFY_POSTINSTALL } from "./smoke-command.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// platforms.json is the one list of supported platforms. Projects and users
// never list platforms themselves.
export const PLATFORMS = JSON.parse(fs.readFileSync(path.join(HERE, "platforms.json"), "utf8"));

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) out._.push(a);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

function fail(message) {
  console.error(`pack.mjs: ${message}`);
  process.exit(1);
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function copyIfExists(from, to) {
  if (fs.existsSync(from)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
}

// A warning: an annotation under GitHub Actions, a line of the log elsewhere.
// It never stops the pack.
function warn(title, message) {
  if (process.env.GITHUB_ACTIONS === "true") console.log(`::warning title=${title}::${message.replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}`);
  else console.log(`  warning (${title}): ${message}`);
}

// The project's own license: the files of it (LICENSE, LICENSE-MIT and
// LICENSE-APACHE, COPYING, NOTICE, a LICENSES/ directory, …) in the first
// place that has a license among them: the package's directory, the crate's
// directory or the file its Cargo.toml names in license-file, and then each
// directory above the package's up to the repository's root (the one with
// .git; above a directory with no such root, nothing). A NOTICE or COPYRIGHT
// file goes along with the license beside it, and alone counts for nothing.
// `files` are relative to `from`. (Directory names are as resolved: the
// caller gives absolute ones.)
function projectLicense(projectDir, manifest) {
  const looked = [];
  const look = (dir) => {
    looked.push(dir);
    const files = licenseFilesIn(dir);
    // A LICENSE at the top wins over a licenses/ directory, which a package
    // may ship for other reasons.
    const top = files.filter((file) => path.dirname(file) === dir);
    if (top.some(isLicense)) return top;
    return files.some(isLicense) ? files : [];
  };
  const found = (dir, files) => ({ from: dir, files: files.map((file) => path.relative(dir, file)), looked });
  let files = look(projectDir);
  if (files.length) return found(projectDir, files);
  if (manifest) {
    const crateDir = path.dirname(path.resolve(manifest));
    if (crateDir !== projectDir) {
      files = look(crateDir);
      if (files.length) return found(crateDir, files);
    }
    let named = "";
    try {
      named = fs.readFileSync(manifest, "utf8").match(/^\s*license-file\s*=\s*["']([^"']+)["']/m)?.[1] || "";
    } catch {}
    const file = named && path.resolve(crateDir, named);
    if (file && fs.existsSync(file) && fs.statSync(file).isFile()) return found(path.dirname(file), [file]);
  }
  for (const dir of upToRepositoryRoot(projectDir).slice(1)) {
    files = look(dir);
    if (files.length) return found(dir, files);
  }
  return { from: "", files: [], looked };
}

// Copies the license files into the package directory `dir`, as files of
// their own name (LICENSES/… keeps its directory), readable and not
// executable whatever they were. Returns the entries for a `files` list.
function copyLicense(license, dir) {
  const entries = new Set();
  for (const file of license.files) {
    const to = path.join(dir, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(license.from, file), to);
    fs.chmodSync(to, 0o644);
    entries.add(file.split(path.sep)[0]);
  }
  return [...entries];
}

// The files in `dir` that are executable, relative and with forward slashes.
// A CI artifact (actions/upload-artifact) drops file modes on the way from
// pack to publish. npm and bun make the files `bin` names executable on
// install, but nothing does that for the others. A file that a package runs
// by its path, such as a vendored CLI with a `#!` line, would then ship as
// 0644 and fail with EACCES. Windows keeps no such bit, so there the list is
// empty.
function executablesIn(dir) {
  return fs
    .readdirSync(dir, { recursive: true })
    .map((file) => String(file))
    .filter((file) => {
      const stat = fs.lstatSync(path.join(dir, file));
      return stat.isFile() && (stat.mode & 0o111) !== 0;
    })
    .map((file) => file.split(path.sep).join("/"))
    .sort();
}

// Makes executable again every file that publish.json says was executable
// when it was packed. Returns how many files had lost the bit.
function restoreExecutables(out, plan) {
  if (process.platform === "win32") return 0;
  let restored = 0;
  for (const [dir, files] of Object.entries(plan.executables || {})) {
    for (const file of files) {
      const target = path.join(out, dir, file);
      if (!fs.existsSync(target)) fail(`${dir}/${file} was packed but is not in ${out}`);
      const mode = fs.statSync(target).mode & 0o7777;
      if ((mode & 0o111) === 0o111) continue;
      fs.chmodSync(target, mode | 0o111);
      restored++;
    }
  }
  return restored;
}

// Where the main package keeps its launchers. Its own directory, so that it
// cannot collide with a `bin/` the project already ships.
const LAUNCHER_DIR = "rustify";

// The postinstall of a package whose launchers name bun. `|| exit 0` keeps
// an install going where no node can be started (sh and cmd.exe both read it).
const POSTINSTALL = RUSTIFY_POSTINSTALL;

const SHARED_FIELDS = ["description", "license", "author", "homepage", "repository", "bugs", "keywords"];
// What a native package with a `files` list keeps besides: how its files are
// imported and what they need.
const NATIVE_LIBRARY_FIELDS = ["type", "main", "module", "types", "exports", "engines", "dependencies", "peerDependencies", "peerDependenciesMeta"];

// The files the package manager would put in the tarball of the package in
// `dir`, by asking it. npm is what CI has; bun is enough on a bun-only machine.
// npm 9 runs a package's `prepare` script during `npm pack --dry-run` whatever
// --ignore-scripts says, and such scripts install git hooks (husky, lefthook)
// into the repository the package lives in. So a package with one of those
// scripts is listed by bun, which leaves them alone, whenever bun is there.
function packedFiles(dir) {
  const shell = process.platform === "win32";
  const options = { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell };
  const byNpm = () => JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], options))[0].files.map((f) => f.path);
  const byBun = () => {
    const text = execFileSync("bun", ["pm", "pack", "--dry-run", "--ignore-scripts"], options);
    const files = [...text.matchAll(/^packed \S+ (.+)$/gm)].map((m) => m[1].trim());
    if (!files.length) throw new Error("bun listed no files");
    return files;
  };
  let scripts = {};
  try {
    scripts = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).scripts || {};
  } catch {}
  const runsScripts = ["prepare", "prepack", "postpack"].some((name) => scripts[name]);
  const order = runsScripts ? [byBun, byNpm] : [byNpm, byBun];
  let firstError;
  for (const list of order) {
    try {
      return list();
    } catch (error) {
      firstError ??= error;
    }
  }
  fail(`cannot list the files of ${dir}: ${String(firstError.message).split("\n")[0]}`);
}

// The binaries without a command that the build for `key` carries: every
// entry of rustify.extra, minus those rustify.extraPlatforms keeps elsewhere.
function extrasFor(cfg, key) {
  return (cfg.extra || []).filter((bin) => !cfg.extraPlatforms?.[bin] || cfg.extraPlatforms[bin].includes(key));
}

// `dir` as a path inside `root` with forward slashes, or "" when it is `root`
// itself or lies outside it. Links are followed, so the two can be named
// through different ones (macOS hands out temp directories behind a link).
function inside(root, dir) {
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const rel = path.relative(real(root), real(dir));
  // On Windows a directory on another drive comes back as an absolute path.
  const outside = rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  return !rel || outside ? "" : rel.split(path.sep).join("/");
}

// The file inside the package that the `bin` target `target` names, with
// forward slashes and without "./" in front; "" when it names none there.
function jsEntryOf(target) {
  if (typeof target !== "string" || !target) return "";
  const entry = path.posix.normalize(target.split("\\").join("/"));
  const outside = entry === "." || entry === ".." || entry.startsWith("../") || entry.startsWith("/") || /^[A-Za-z]:/.test(entry);
  return outside || entry.endsWith("/") ? "" : entry;
}

// The first line of `file`, without its line end; "" where it cannot be read.
function firstLineOf(file) {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const head = Buffer.alloc(512);
      return head.subarray(0, fs.readSync(fd, head, 0, 512, 0)).toString("utf8").split("\n")[0].replace(/\r$/, "");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

// Whether the `files` list of a package.json names the file `entry` itself or
// a directory it lies in. A pattern is not read: a file that only a pattern
// names is taken for one the list leaves out, and named once more.
function listed(files, entry) {
  return files.some((item) => {
    const named = path.posix.normalize(String(item).split("\\").join("/")).replace(/\/+$/, "");
    return named === "." || named === entry || entry.startsWith(`${named}/`);
  });
}

function pack(opts) {
  const pkgPath = path.resolve(opts.package || "package.json");
  const projectDir = path.dirname(pkgPath);
  const project = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const cfg = project.rustify;
  if (!cfg) fail(`${pkgPath} has no "rustify" block.`);
  cfg.bins = cfg.bins || {};
  cfg.extra = cfg.extra || [];
  if (!Object.keys(cfg.bins).length && !cfg.extra.length) {
    fail(`${pkgPath}: "rustify" names no binary. Map npm commands to cargo bins in "bins", or list binaries to ship without a command in "extra".`);
  }
  if (project.private) fail(`${pkgPath} is marked "private", so npm would refuse to publish it.`);
  if (!opts.artifacts) fail("--artifacts <dir> is required");
  if (opts.manifest === true) fail("--manifest needs the path of the crate's Cargo.toml");
  const artifacts = path.resolve(opts.artifacts);
  const version = opts.version || project.version;
  if (!/^\d+\.\d+\.\d+/.test(version)) fail(`"${version}" is not a publishable version`);
  const tag = opts.tag || "latest";
  const out = path.resolve(opts.out || "npm-dist");
  const mode = cfg.mode || "native";
  const runtime = cfg.runtime || "bun";
  if (runtime !== "node" && runtime !== "bun") fail(`rustify.runtime is "${runtime}": use "bun" (the default) or "node"`);
  cfg.extraPlatforms = cfg.extraPlatforms || {};
  for (const [bin, keys] of Object.entries(cfg.extraPlatforms)) {
    if (!cfg.extra.includes(bin)) fail(`rustify.extraPlatforms names "${bin}", which is not in rustify.extra`);
    const bad = keys.filter((k) => !PLATFORMS[k]);
    if (bad.length) fail(`rustify.extraPlatforms["${bin}"] names unknown platforms: ${bad.join(", ")}`);
  }

  fs.rmSync(out, { recursive: true, force: true });
  const publish = [];
  const optionalDependencies = {};
  const missing = [];
  // The project's own license goes into every package (the platform builds
  // and, where npm would not ship one, the main package), and each platform
  // build gets the notices of the crates in its binaries, which its build
  // left beside them (templates/npm/notices.mjs).
  const license = projectLicense(projectDir, opts.manifest ? path.resolve(opts.manifest) : "");
  const withNotices = [];
  const withoutNotices = [];

  // The hand-back helper found in each build of the binaries behind commands.
  const commandBins = [...new Set(Object.values(cfg.bins))];
  const helpers = Object.fromEntries(commandBins.map((bin) => [bin, []]));

  const wanted = cfg.platforms || Object.keys(PLATFORMS);
  const unknown = wanted.filter((key) => !PLATFORMS[key]);
  if (unknown.length) fail(`rustify.platforms names unknown platforms: ${unknown.join(", ")}. Known: ${Object.keys(PLATFORMS).join(", ")}`);
  for (const key of wanted) {
    const platform = PLATFORMS[key];
    const src = path.join(artifacts, key);
    const ext = key.startsWith("win32") ? ".exe" : "";
    // Every binary a command starts, and every extra meant for this platform,
    // has to be there.
    const shipped = [...new Set([...Object.values(cfg.bins), ...extrasFor(cfg, key)])];
    const absent = shipped.filter((b) => !fs.existsSync(path.join(src, b + ext)));
    if (absent.length) {
      missing.push(fs.existsSync(src) ? `${key} (lacks ${absent.join(", ")})` : key);
      continue;
    }
    const dir = path.join(out, key);
    for (const bin of shipped) {
      const from = path.join(src, bin + ext);
      const to = path.join(dir, "bin", bin + ext);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      fs.chmodSync(to, 0o755);
      if (helpers[bin]) helpers[bin].push(helperIn(fs.readFileSync(from), cfg.rootEnv));
    }
    const manifest = { name: project.name, version: `${version}-${key}` };
    for (const f of SHARED_FIELDS) if (project[f] !== undefined) manifest[f] = project[f];
    manifest.description = `${project.name} native binaries for ${key}`;
    manifest.os = platform.os;
    manifest.cpu = platform.cpu;
    manifest.files = ["bin", ...copyLicense(license, dir)];
    if (fs.existsSync(path.join(src, NOTICES_FILE))) {
      fs.copyFileSync(path.join(src, NOTICES_FILE), path.join(dir, NOTICES_FILE));
      fs.chmodSync(path.join(dir, NOTICES_FILE), 0o644);
      manifest.files.push(NOTICES_FILE);
      withNotices.push(key);
    } else {
      withoutNotices.push(key);
    }
    writeJson(path.join(dir, "package.json"), manifest);
    optionalDependencies[`${project.name}-${key}`] = `npm:${project.name}@${version}-${key}`;
    publish.push({ dir: key, tag: tag === "latest" ? key : `${tag}-${key}` });
  }

  if (missing.length && !opts["allow-missing"]) {
    fail(
      `no binaries for ${missing.join(", ")} under ${artifacts}.\n` +
        `Every platform the project supports must be built before a release. Pass --allow-missing only for local tests.`,
    );
  }
  if (!publish.length) fail(`no platform binaries found under ${artifacts}`);

  const main = path.join(out, "main");
  let manifest;
  // The crate's directory inside the package, when it is left out, and how
  // many files that kept out of the package.
  let crate = "";
  let crateFiles = 0;
  // Per command that gets a launcher: the file of the project's own that
  // was the command until now, when the package ships it (hybrid mode); and
  // the ones the project's `bin` names without shipping them.
  const js = {};
  const jsAbsent = [];
  if (mode === "hybrid") {
    // Ship what the project ships today and swap the listed commands for
    // native launchers. The project must already be built (its dist exists).
    // A package without a `files` list ships its whole directory. Leave out
    // what this pipeline itself put there: its checkout, the binaries, and
    // the output being written right now.
    const own = [out, artifacts, ...[".rustify", ".rustify-native", ".rustify-downloaded", ".rustify-bin"].map((d) => path.join(projectDir, d))]
      .map((dir) => inside(projectDir, dir))
      .filter(Boolean);
    // And the crate. Users get its binaries from the platform packages; its
    // sources and parity cases are of no use in the npm package. A `files`
    // list is the project's own word on what it ships, and stays as it is.
    crate = opts.manifest && !Array.isArray(project.files) ? inside(projectDir, path.dirname(path.resolve(opts.manifest))) : "";
    const under = (file, rel) => file === rel || file.startsWith(`${rel}/`);
    // A command's own file there would be left out with it, and a command the
    // binary hands back would have nothing to hand back to.
    const ownBins = typeof project.bin === "string" ? [project.bin] : Object.values(project.bin || {});
    const binsInCrate = ownBins.map((file) => path.posix.normalize(String(file).split("\\").join("/"))).filter((file) => crate && under(file, crate));
    if (binsInCrate.length) {
      fail(`"bin" names ${binsInCrate.join(", ")}, inside the crate's directory ${crate}/, which a package without a "files" list leaves out. Give the package a "files" list.`);
    }
    for (const listed of packedFiles(projectDir)) {
      const file = listed.split(path.sep).join("/");
      if (own.some((rel) => under(file, rel))) continue;
      if (crate && under(file, crate)) {
        crateFiles++;
        continue;
      }
      const to = path.join(main, file);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(projectDir, file), to);
    }
    manifest = { ...project };
    delete manifest.devDependencies;
    delete manifest.publishConfig;
    const scripts = { ...(project.scripts || {}) };
    for (const s of ["prepare", "prepack", "postpack", "prepublishOnly", "prepublish", "publish", "postpublish"]) {
      delete scripts[s];
    }
    manifest.scripts = scripts;
    // `bin`, as npm publishes it. (npm does not apply publishConfig.bin.)
    const ownBin = project.bin || {};
    manifest.bin = typeof ownBin === "string" ? { [project.name]: ownBin } : { ...ownBin };
    if (Object.keys(cfg.bins).length && Array.isArray(manifest.files) && !manifest.files.includes(LAUNCHER_DIR)) {
      manifest.files = [...manifest.files, LAUNCHER_DIR];
    }
    // The file each command was until now, which the launcher takes its
    // place below. Launcher v5 starts it where there is no native binary to
    // start: no build for the platform, or the platform package not
    // installed. (npm names a command by the last part of its `bin` key.)
    const ownTargets = Object.fromEntries(Object.entries(manifest.bin).map(([key, target]) => [key.split("/").pop(), target]));
    for (const npmBin of Object.keys(cfg.bins)) {
      const entry = jsEntryOf(ownTargets[npmBin]);
      if (!entry) continue;
      if (!fs.existsSync(path.join(main, entry))) {
        jsAbsent.push(`${npmBin} (${entry})`);
        continue;
      }
      js[npmBin] = entry;
      // npm ships the files `bin` names whatever `files` says. This one is no
      // longer named there, so a `files` list has to name it.
      if (Array.isArray(manifest.files) && !listed(manifest.files, entry)) manifest.files = [...manifest.files, entry];
    }
    manifest.optionalDependencies = { ...(project.optionalDependencies || {}), ...optionalDependencies };
  } else if (mode === "native") {
    if (!Object.keys(cfg.bins).length) fail(`"native" mode needs commands in rustify.bins; a package that only ships binaries beside its JavaScript is "hybrid".`);
    manifest = { name: project.name };
    for (const f of SHARED_FIELDS) if (project[f] !== undefined) manifest[f] = project[f];
    manifest.bin = {};
    manifest.files = [LAUNCHER_DIR];
    manifest.optionalDependencies = optionalDependencies;
    copyIfExists(path.join(projectDir, "README.md"), path.join(main, "README.md"));
    // A `files` list of the project's own: what it ships besides its
    // commands (a library under `exports`, data the binary reads at run
    // time, updates.mjs). Those files go along, and the fields that describe
    // them. No command is JavaScript: a file that `bin` names stays out, so
    // nothing is left to hand back to.
    if (Array.isArray(project.files)) {
      const ownBins = typeof project.bin === "string" ? [project.bin] : Object.values(project.bin || {});
      const binFiles = new Set(ownBins.map(jsEntryOf).filter(Boolean));
      const own = [out, artifacts, ...[".rustify", ".rustify-native", ".rustify-downloaded", ".rustify-bin"].map((d) => path.join(projectDir, d))]
        .map((dir) => inside(projectDir, dir))
        .filter(Boolean);
      crate = opts.manifest ? inside(projectDir, path.dirname(path.resolve(opts.manifest))) : "";
      const under = (file, rel) => file === rel || file.startsWith(`${rel}/`);
      const shipped = [];
      for (const listed of packedFiles(projectDir)) {
        const file = listed.split(path.sep).join("/");
        if (file === "package.json" || binFiles.has(file) || own.some((rel) => under(file, rel))) continue;
        if (crate && under(file, crate)) {
          crateFiles++;
          continue;
        }
        const to = path.join(main, file);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(path.join(projectDir, file), to);
        shipped.push(file);
      }
      manifest.files = [...new Set([LAUNCHER_DIR, ...project.files.filter((f) => !binFiles.has(jsEntryOf(f)))])];
      for (const f of NATIVE_LIBRARY_FIELDS) if (project[f] !== undefined) manifest[f] = project[f];
      if (binFiles.size) console.log(`  not shipped (named by "bin", now the binary's): ${[...binFiles].join(", ")}`);
    }
  } else {
    fail(`unknown rustify.mode "${mode}" (use "native" or "hybrid")`);
  }
  manifest.version = version;
  // The main package ships the project's license where it has none yet: a
  // hybrid package has what npm ships of the project's directory, which is
  // its LICENSE when it keeps one there. npm ships a LICENSE or COPYING file
  // whatever `files` says; another name (LICENSE-MIT) has to be listed.
  let mainLicense = "";
  if (licenseFilesIn(main).some(isLicense)) mainLicense = "its own";
  else if (license.files.length) {
    const entries = copyLicense(license, main);
    if (Array.isArray(manifest.files)) {
      manifest.files = [...manifest.files, ...entries.filter((entry) => !npmShips(entry) && !listed(manifest.files, entry))];
    }
    mainLicense = `added: ${entries.join(", ")}`;
  }
  // `helper`: per binary behind a command, the hand-back helper its builds
  // carry (see helper.mjs: 7 reads the record of a commands directory, 0 is
  // none). `mode`: a "native" package holds no JavaScript to hand back to.
  const helper = Object.fromEntries(commandBins.map((bin) => [bin, leastHelper(helpers[bin])]));
  manifest.rustify = { bins: cfg.bins, extra: cfg.extra, launcher: 6, mode, helper };
  // `js`: per command, the file of the project's own that it was until now.
  if (Object.keys(js).length) manifest.rustify.js = js;
  if (Object.keys(cfg.extraPlatforms).length) manifest.rustify.extraPlatforms = cfg.extraPlatforms;
  if (cfg.rootEnv) manifest.rustify.rootEnv = cfg.rootEnv;

  const launcher = fs
    .readFileSync(path.join(HERE, "launcher.cjs"), "utf8")
    .replace("__RUNTIME__", runtime);
  // Launchers that name bun get the script that names node instead where no
  // bun is found (templates/npm/postinstall.cjs). It is the package's only
  // install script: one of the project's own would run for every npm user.
  const postinstall = runtime === "bun" && Object.keys(cfg.bins).length > 0;
  if (postinstall) {
    manifest.scripts = { ...(manifest.scripts || {}) };
    const own = ["preinstall", "install", "postinstall"].filter((name) => manifest.scripts[name]);
    if (own.length) fail(`the package has a ${own.join(", ")} script of its own; the launchers need "postinstall" for theirs (${POSTINSTALL}). Take it out of the published package.json.`);
    manifest.scripts.postinstall = POSTINSTALL;
    fs.mkdirSync(path.join(main, LAUNCHER_DIR), { recursive: true });
    fs.copyFileSync(path.join(HERE, "postinstall.cjs"), path.join(main, LAUNCHER_DIR, "postinstall.cjs"));
  }
  for (const npmBin of Object.keys(cfg.bins)) {
    if (!/^[A-Za-z0-9._-]+$/.test(npmBin)) fail(`"${npmBin}" is not a usable command name`);
    manifest.bin[npmBin] = `${LAUNCHER_DIR}/${npmBin}`;
    const file = path.join(main, LAUNCHER_DIR, npmBin);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, launcher, { mode: 0o755 });
  }
  // Launchers have no extension. This keeps them CommonJS even when the
  // package itself is "type": "module". The binary also recognises its
  // package by this file.
  if (Object.keys(cfg.bins).length) {
    writeJson(path.join(main, LAUNCHER_DIR, "package.json"), { type: "commonjs" });
  }
  writeJson(path.join(main, "package.json"), manifest);
  publish.push({ dir: "main", tag });

  writeJson(path.join(out, "publish.json"), {
    name: project.name,
    version,
    publish,
    unsupported: Object.keys(PLATFORMS).filter((k) => !wanted.includes(k)),
    commands: Object.keys(cfg.bins),
    extra: Object.fromEntries(publish.filter((p) => p.dir !== "main").map((p) => [p.dir, extrasFor(cfg, p.dir)])),
    launcherDir: LAUNCHER_DIR,
    // Per package, its executable files. publish restores them (see executablesIn).
    executables: Object.fromEntries(
      publish.map((p) => [p.dir, executablesIn(path.join(out, p.dir))]).filter(([, files]) => files.length),
    ),
  });
  console.log(`packed ${project.name}@${version} (${mode}) → ${out}`);
  for (const p of publish) console.log(`  ${p.dir.padEnd(13)} dist-tag ${p.tag}`);
  if (missing.length) console.log(`  not included: ${missing.join(", ")}`);
  if (commandBins.length) console.log(`  hand-back helper: ${commandBins.map((bin) => `${bin} ${helperName(helper[bin])}`).join("; ")}`);
  // Under bun on Windows these keep their native copy inside the package,
  // where a running one is in the way of an upgrade (see launcher.cjs).
  const older = commandBins.filter((bin) => helper[bin] > 0 && helper[bin] < 7);
  const bare = mode === "native" ? [] : commandBins.filter((bin) => helper[bin] === 0);
  if (older.length) {
    console.log(
      `  note: under bun on Windows, ${older.join(", ")} will run from inside the package: its helper cannot find the package ` +
        `from the commands directory. Copy the current templates/rust/js_fallback.rs (v7 or later) into the crate to move it out.`,
    );
  }
  if (bare.length) {
    console.log(
      `  note: under bun on Windows, ${bare.join(", ")} will run from inside the package: a binary without the helper is ` +
        `moved to the commands directory only in a "native" package, which has nothing for it to look for.`,
    );
  }
  // Where no native binary is installed (no build for the platform, optional
  // dependencies left out), the launcher starts these instead of failing.
  if (Object.keys(js).length) {
    console.log(`  JavaScript where no native binary is installed: ${Object.entries(js).map(([npmBin, entry]) => `${npmBin} → ${entry}`).join("; ")}`);
  }
  // What each command's JavaScript needs on a machine without bun, where the
  // launcher (and helper v8) give node a file whose line names bun.
  if (Object.keys(cfg.bins).length) {
    console.log(`  launchers: #!/usr/bin/env ${runtime}${postinstall ? `, made #!/usr/bin/env node by "${POSTINSTALL}" where no bun is found (not under pnpm 10 and later, nor with --ignore-scripts)` : ""}`);
  }
  // A file whose line names bun goes to node where bun is missing only in a
  // package whose engines name node, and never TypeScript (launcher v6,
  // helper v8): name the others.
  const onNode = Boolean(manifest.engines && typeof manifest.engines === "object" && !Array.isArray(manifest.engines) && Object.prototype.hasOwnProperty.call(manifest.engines, "node"));
  const bunOnly = Object.entries(js).filter(([, entry]) => {
    if (/\.(?:ts|mts|cts|tsx)$/.test(entry)) return true;
    return /^#!\s*\/\S*\/env\s+bun\s*$/.test(firstLineOf(path.join(main, entry))) && !onNode;
  });
  if (bunOnly.length) {
    console.log(
      `  note: without bun, what the binary hands back to ${bunOnly.map(([npmBin, entry]) => `${npmBin} (${entry})`).join(", ")} does not run: ` +
        `the command says "<command> needs bun for <subcommand>" there. node does not run TypeScript from inside node_modules, ` +
        `and is given a JavaScript file whose #! line names bun only where package.json's "engines" names node.`,
    );
  }
  if (runtime === "node") console.log(`  note: the launchers name node, so on Linux and macOS with bun and no node no command of the package starts`);
  if (jsAbsent.length) {
    console.log(
      `  note: "bin" names a file the package does not ship for ${jsAbsent.join(", ")}: ` +
        `where no native binary is installed, that command ends with an error. Build the JavaScript before packing.`,
    );
  }
  if (crate) console.log(`  left out: ${crate}/ (the crate, ${crateFiles} file${crateFiles === 1 ? "" : "s"})`);
  const shown = (dir) => path.relative(process.cwd(), dir).split(path.sep).join("/") || ".";
  if (license.files.length) {
    console.log(`  license: ${license.files.map((file) => file.split(path.sep).join("/")).join(", ")} from ${shown(license.from)}/, in every platform build; the main package has ${mainLicense}`);
  } else {
    warn(
      "LICENSE",
      `no license file found for ${project.name} (looked in ${license.looked.map(shown).join(", ")}): its packages ship without the project's license` +
        `${typeof project.license === "string" ? `, though package.json says "${project.license}"` : ""}. ` +
        "Add the license the project is under to its repository (LICENSE); the packer does not make one up.",
    );
  }
  if (withNotices.length) console.log(`  ${NOTICES_FILE}: ${withNotices.join(", ")}`);
  if (withoutNotices.length) {
    warn(
      NOTICES_FILE,
      `no ${NOTICES_FILE} beside the binaries for ${withoutNotices.join(", ")}: ${withoutNotices.length === 1 ? "that build ships" : "those builds ship"} without the notices of the crates in ${withoutNotices.length === 1 ? "its" : "their"} binaries. ` +
        "rust-npm-build.yml writes them (templates/npm/notices.mjs); a project that builds its own binaries can put the file into its native-<platform> artifact.",
    );
  }
}

// Whether the registry serves every platform build of the packed release in
// `out`, waiting as long as --await-platforms says. The package users install
// must not go out before that: a registry lists a version before it serves
// the tarball, and in between npm installs the package without its binary.
async function platformsServed(out, plan, opts) {
  const given = opts["await-platforms"];
  const seconds = given === undefined || given === true ? 600 : Number(given);
  if (!Number.isFinite(seconds) || seconds < 0) fail("--await-platforms takes a number of seconds");
  if (seconds === 0) return true;
  const all = packedVersions(out);
  const builds = all.slice(0, -1);
  if (!builds.length) return true;
  const what = describe(all[all.length - 1], builds.length, true);
  const interval = Number(opts["await-interval"]);
  const result = await awaitRegistry({
    wanted: builds,
    registry: typeof opts.registry === "string" ? opts.registry : DEFAULT_REGISTRY,
    timeoutMs: seconds * 1000,
    intervalMs: (Number.isFinite(interval) && interval > 0 ? interval : 10) * 1000,
    log: (line) => console.log(line),
  });
  const waited = Math.round(result.waitedMs / 1000);
  if (result.ok) {
    console.log(`${what}: on the registry after ${waited}s`);
    return true;
  }
  console.error(
    `${what}: not all on the registry after ${waited}s. Missing: ${result.missing.map((m) => `${m.name}@${m.version}`).join(", ")}\n` +
      `not published: ${plan.name}@${plan.version}. Run publish again; what is published is skipped.`,
  );
  return false;
}

async function publish(opts) {
  // A reader that has gone away (`publish | grep -q ...`, `| head`) must not
  // end a release half way: between the platform builds and the package
  // users install this waits, and what it prints then would otherwise be an
  // unhandled EPIPE.
  for (const stream of [process.stdout, process.stderr]) {
    stream.on("error", (err) => {
      if (err?.code !== "EPIPE") throw err;
    });
  }
  const out = path.resolve(opts.out || "npm-dist");
  const plan = JSON.parse(fs.readFileSync(path.join(out, "publish.json"), "utf8"));
  const shell = process.platform === "win32";
  const has = (tool) => {
    try {
      execFileSync(tool, ["--version"], { stdio: "ignore", shell });
      return true;
    } catch {
      return false;
    }
  };
  // npm is what CI uses. A machine that only has bun can still publish, which
  // is enough for local rehearsals; provenance needs npm.
  const tool = has("npm") ? "npm" : has("bun") ? "bun" : null;
  if (!tool) fail("neither npm nor bun is installed");
  if (tool === "bun" && opts.provenance) fail("--provenance needs npm");
  const restored = restoreExecutables(out, plan);
  if (restored) console.log(`made ${restored} file${restored === 1 ? "" : "s"} executable again, as packed (the artifact had dropped the bit)`);
  let failed = false;
  // Platform builds go first and the main package last, and the main package
  // waits until the registry serves the builds, so the version users install
  // never points at binaries they cannot download yet.
  for (const step of plan.publish) {
    if (failed && step.dir === "main") {
      console.error(`skipped ${plan.name}@${plan.version}: a platform build failed to publish`);
      break;
    }
    if (step.dir === "main" && !opts["dry-run"] && !(await platformsServed(out, plan, opts))) {
      failed = true;
      break;
    }
    const dir = path.join(out, step.dir);
    const args = ["publish", "--tag", step.tag, "--access", "public", "--ignore-scripts"];
    if (tool === "npm") args.splice(1, 0, dir);
    if (opts.registry) args.push("--registry", opts.registry);
    if (opts.provenance) args.push("--provenance");
    if (opts["dry-run"]) args.push("--dry-run");
    let output = "";
    let ok = true;
    try {
      output = execFileSync(tool, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell });
    } catch (err) {
      ok = false;
      output = `${err.stdout || ""}${err.stderr || ""}`;
    }
    const label = `${plan.name}@${step.dir === "main" ? plan.version : `${plan.version}-${step.dir}`}`;
    if (ok) {
      console.log(`published ${label} (${step.tag})`);
    } else if (/cannot publish over|previously published|EPUBLISHCONFLICT|already exists/i.test(output)) {
      // Re-running a release that half finished must be safe.
      console.log(`already published ${label}`);
    } else {
      failed = true;
      console.error(`FAILED ${label}\n${output}`);
    }
  }
  if (failed) process.exit(1);
}

const opts = parseArgs(process.argv.slice(2));
const command = opts._[0];
if (command === "pack") pack(opts);
else if (command === "publish") await publish(opts);
else fail("usage: pack.mjs pack|publish [options] — see the header of this file");
