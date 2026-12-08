// rustify postinstall v1 (copied by templates/npm/pack.mjs — do not edit).
//
// The launchers beside this file start with `#!/usr/bin/env bun`: bun first,
// as these projects have always run. A machine with node and no bun cannot
// start such a file, and on Linux and macOS no line can be found that starts
// with bun where bun is installed, with node where only node is, and is read
// the same way by the package managers' shims on Windows (see "Without bun,
// without node" in docs/npm-distribution.md). So the package manager that
// installs this package runs this script, and where no bun can be found, it
// gives the launchers `#!/usr/bin/env node` instead, and on Windows the
// command shims that npm wrote from them a moment ago, which name bun.
//
//   - Where bun is found (in PATH, or this runs under bun), nothing changes:
//     the installed files are byte for byte what was packed.
//   - Where neither bun nor node is in PATH, nothing changes either.
//   - Only a launcher whose first line is exactly `#!/usr/bin/env bun` is
//     changed, and only that line; on Windows only a shim of npm's that
//     starts one of these launchers, and only where it names bun.
//   - It never fails an install: whatever goes wrong is said in one line on
//     stderr, and it exits 0.
//
// Who runs it: npm (`npm i -g` too, after it has linked the commands), yarn,
// and pnpm up to 9 (which links after it, from the changed line). pnpm 10 and
// later run no install script unless told to (`pnpm approve-builds -g`), and
// bun runs none of an untrusted package (it says "Blocked 1 postinstall"):
// bun needs none, and under pnpm 10 on a machine without bun the commands do
// not start until the script is allowed. Neither does anything with
// --ignore-scripts.
"use strict";

const fs = require("fs");
const path = require("path");

const BUN_LINE = "#!/usr/bin/env bun";
const NODE_LINE = "#!/usr/bin/env node";
const isWindows = process.platform === "win32";

// The file a program named `name` is in, in the directories of PATH, as env
// (and on Windows a command prompt) finds it; null where there is none.
function onPath(name, env = process.env) {
  const key = Object.keys(env).find((k) => (isWindows ? k.toUpperCase() === "PATH" : k === "PATH"));
  const dirs = String((key && env[key]) || "").split(isWindows ? ";" : ":");
  const pathextKey = Object.keys(env).find((k) => k.toUpperCase() === "PATHEXT");
  const exts = isWindows ? ["", ...String((pathextKey && env[pathextKey]) || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const ext of exts) {
      const file = path.join(dir, name + ext.toLowerCase());
      try {
        const stat = fs.statSync(file);
        if (!stat.isFile()) continue;
        if (!isWindows) fs.accessSync(file, fs.constants.X_OK);
        else if (!ext) continue;
        return file;
      } catch {}
    }
  }
  return null;
}

// Writes `text` over `file` by way of a file beside it, keeping its mode.
function replace(file, text) {
  const mode = fs.statSync(file).mode & 0o777;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode });
  try {
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

// The launcher `file`, its first line `#!/usr/bin/env bun` made
// `#!/usr/bin/env node`, the rest as it is; null where its first line is
// anything else.
function nodeLauncher(text) {
  const end = text.indexOf("\n");
  if (end < 0) return null;
  const first = text.slice(0, end).replace(/\r$/, "");
  return first === BUN_LINE ? NODE_LINE + text.slice(first.length) : null;
}

// The shim `text` that npm's cmd-shim wrote for a launcher whose line names
// bun, made to name node; null where it names no bun in the places cmd-shim
// puts it. `kind` is "cmd", "ps1" or "sh".
function nodeShim(text, kind) {
  const swaps = {
    cmd: [
      ['"%dp0%\\bun.exe"', '"%dp0%\\node.exe"'],
      ['SET "_prog=%dp0%\\bun.exe"', 'SET "_prog=%dp0%\\node.exe"'],
      ['SET "_prog=bun"', 'SET "_prog=node"'],
    ],
    ps1: [
      ['"$basedir/bun$exe"', '"$basedir/node$exe"'],
      ['& "bun$exe"', '& "node$exe"'],
    ],
    sh: [
      ['"$basedir/bun"', '"$basedir/node"'],
      ["exec bun ", "exec node "],
    ],
  }[kind];
  let out = text;
  for (const [from, to] of swaps) out = out.split(from).join(to);
  return out === text ? null : out;
}

// The directories npm may have put the shims of a package at `root` in: the
// global prefix (<prefix>\node_modules\<name>) and a project's
// node_modules\.bin.
function shimDirs(root) {
  let modules = path.dirname(root);
  if (path.basename(modules).startsWith("@")) modules = path.dirname(modules);
  if (path.basename(modules) !== "node_modules") return [];
  return [path.dirname(modules), path.join(modules, ".bin")];
}

// Whether the shim `text`, in the directory `dir`, starts the file
// `launcher`: it names it as cmd-shim does, by its path from `dir`, after
// `%dp0%\` in a .cmd and after `$basedir/` in a .ps1 or an sh script
// (`node_modules/<name>/rustify/<command>` from npm's global prefix,
// `../<name>/rustify/<command>` from a project's node_modules/.bin).
function startsLauncher(text, dir, launcher, p = path) {
  const relative = p.relative(dir, launcher).split("\\").join("/");
  if (!relative || p.isAbsolute(relative)) return false;
  return text.includes(`"%dp0%\\${relative.split("/").join("\\")}"`) || text.includes(`"$basedir/${relative}"`);
}

function main() {
  const root = path.dirname(__dirname);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const commands = Object.keys((pkg.rustify && pkg.rustify.bins) || {});
  if (!commands.length) return;
  if (process.versions.bun || onPath("bun")) return;
  if (!onPath("node")) return;
  const changed = [];
  for (const command of commands) {
    const file = path.join(__dirname, command);
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const next = nodeLauncher(text);
    if (next === null) continue;
    replace(file, next);
    changed.push(command);
  }
  if (!changed.length || !isWindows) return;
  // npm has written its shims from the bun line already: point them at node.
  for (const dir of shimDirs(root)) {
    for (const command of changed) {
      for (const [file, kind] of [[`${command}.cmd`, "cmd"], [`${command}.ps1`, "ps1"], [command, "sh"]]) {
        const shim = path.join(dir, file);
        let text;
        try {
          text = fs.readFileSync(shim, "utf8");
        } catch {
          continue;
        }
        if (!startsLauncher(text, dir, path.join(__dirname, command))) continue;
        const next = nodeShim(text, kind);
        if (next !== null) replace(shim, next);
      }
    }
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    try {
      process.stderr.write(`rustify postinstall: ${(err && err.message) || err}; the commands keep their #! line\n`);
    } catch {}
  }
  process.exit(0);
} else {
  module.exports = { BUN_LINE, NODE_LINE, onPath, nodeLauncher, nodeShim, shimDirs, startsLauncher, main };
}
