// Unit tests of templates/npm/postinstall.cjs, rustify's postinstall: where
// no bun can be found it gives launchers that name bun `#!/usr/bin/env node`,
// and on Windows npm's shims of them; where bun is found it changes nothing;
// and it never fails an install.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { RUSTIFY_POSTINSTALL } from "../../templates/npm/smoke-command.mjs";

const require = createRequire(import.meta.url);
const SCRIPT = fileURLToPath(new URL("../../templates/npm/postinstall.cjs", import.meta.url));
const LAUNCHER = fs.readFileSync(new URL("../../templates/npm/launcher.cjs", import.meta.url), "utf8");
const { BUN_LINE, NODE_LINE, nodeLauncher, nodeShim, startsLauncher, shimDirs } = require(SCRIPT);
const isWindows = process.platform === "win32";

// npm's cmd-shim (npm 11.21) for <prefix>/node_modules/pkg/rustify/tool, whose line names bun.
const CMD = [
  "@ECHO off",
  "GOTO start",
  ":find_dp0",
  "SET dp0=%~dp0",
  "EXIT /b",
  ":start",
  "SETLOCAL",
  "CALL :find_dp0",
  "",
  'IF EXIST "%dp0%\\bun.exe" (',
  '  SET "_prog=%dp0%\\bun.exe"',
  ") ELSE (",
  '  SET "_prog=bun"',
  "  SET PATHEXT=%PATHEXT:;.JS;=;%",
  ")",
  "",
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\pkg\\rustify\\tool" %*',
  "",
].join("\r\n");
const PS1 = [
  "#!/usr/bin/env pwsh",
  "$basedir=Split-Path $MyInvocation.MyCommand.Definition -Parent",
  "",
  '$exe=""',
  'if ($PSVersionTable.PSVersion -lt "6.0" -or $IsWindows) {',
  '  $exe=".exe"',
  "}",
  "$ret=0",
  'if (Test-Path "$basedir/bun$exe") {',
  "  if ($MyInvocation.ExpectingInput) {",
  '    $input | & "$basedir/bun$exe"  "$basedir/node_modules/pkg/rustify/tool" $args',
  "  } else {",
  '    & "$basedir/bun$exe"  "$basedir/node_modules/pkg/rustify/tool" $args',
  "  }",
  "  $ret=$LASTEXITCODE",
  "} else {",
  "  if ($MyInvocation.ExpectingInput) {",
  '    $input | & "bun$exe"  "$basedir/node_modules/pkg/rustify/tool" $args',
  "  } else {",
  '    & "bun$exe"  "$basedir/node_modules/pkg/rustify/tool" $args',
  "  }",
  "  $ret=$LASTEXITCODE",
  "}",
  "exit $ret",
  "",
].join("\n");
const SH = [
  "#!/bin/sh",
  'basedir=$(dirname "$(echo "$0" | sed -e \'s,\\\\,/,g\')")',
  "",
  "case `uname` in",
  '    *CYGWIN*|*MINGW*|*MSYS*)',
  "        if command -v cygpath > /dev/null 2>&1; then",
  '            basedir=`cygpath -w "$basedir"`',
  "        fi",
  "    ;;",
  "esac",
  "",
  'if [ -x "$basedir/bun" ]; then',
  '  exec "$basedir/bun"  "$basedir/node_modules/pkg/rustify/tool" "$@"',
  "else ",
  '  exec bun  "$basedir/node_modules/pkg/rustify/tool" "$@"',
  "fi",
  "",
].join("\n");

// The shim `text` as cmd-shim writes it in a project's node_modules/.bin,
// for the package `name` there: the target by its path from .bin.
function local(text, name = "pkg") {
  return text.split("node_modules\\pkg\\").join(`..\\${name.split("/").join("\\")}\\`).split("node_modules/pkg/").join(`../${name}/`);
}

test("a launcher's line `#!/usr/bin/env bun` becomes `#!/usr/bin/env node`, the rest as it is; any other line is left alone", () => {
  assert.equal(BUN_LINE, "#!/usr/bin/env bun");
  assert.equal(NODE_LINE, "#!/usr/bin/env node");
  const launcher = LAUNCHER.replace("__RUNTIME__", "bun");
  assert.equal(nodeLauncher(launcher), LAUNCHER.replace("__RUNTIME__", "node"));
  assert.equal(nodeLauncher("#!/usr/bin/env bun\r\nx\r\n"), "#!/usr/bin/env node\r\nx\r\n", "a CRLF line keeps its CR");
  for (const text of ["#!/usr/bin/env node\nx\n", "#!/usr/bin/env bun --smol\nx\n", "#!/usr/bin/env -S bun\nx\n", "#!/usr/bin/env bun", "// no line\n"]) {
    assert.equal(nodeLauncher(text), null, JSON.stringify(text));
  }
});

test("npm's three shims of a launcher that names bun are made to name node in every place cmd-shim names bun, and nowhere else", () => {
  const cmd = nodeShim(CMD, "cmd");
  assert.equal(cmd, CMD.split("%dp0%\\bun.exe").join("%dp0%\\node.exe").replace('SET "_prog=bun"', 'SET "_prog=node"'));
  assert.ok(!/bun/.test(cmd));
  const ps1 = nodeShim(PS1, "ps1");
  assert.ok(!/bun/.test(ps1) && (ps1.match(/node\$exe/g) || []).length === 5, ps1);
  const sh = nodeShim(SH, "sh");
  assert.ok(!/bun/.test(sh) && sh.includes('exec "$basedir/node"  "$basedir/node_modules/pkg/rustify/tool"') && sh.includes('exec node  "$basedir/node_modules/pkg/rustify/tool"'), sh);
  // A shim that names no bun is not changed.
  for (const [text, kind] of [[nodeShim(CMD, "cmd"), "cmd"], [nodeShim(PS1, "ps1"), "ps1"], [nodeShim(SH, "sh"), "sh"]]) assert.equal(nodeShim(text, kind), null, kind);
  // Which shims start which launcher: named by its path from the shim's
  // directory, as cmd-shim names it (npm's global prefix, a project's .bin).
  for (const p of [path.win32, path.posix]) {
    const at = (...parts) => p.join(p === path.win32 ? "C:\\" : "/", ...parts);
    const launcher = at("pre", "node_modules", "pkg", "rustify", "tool");
    for (const text of [CMD, PS1, SH]) {
      assert.ok(startsLauncher(text, at("pre"), launcher, p), "global");
      assert.ok(startsLauncher(local(text), at("pre", "node_modules", ".bin"), launcher, p), "local");
      assert.ok(!startsLauncher(text, at("pre", "node_modules", ".bin"), launcher, p), "a global shim found in .bin is not this launcher's");
      assert.ok(!startsLauncher(text, at("pre"), at("pre", "node_modules", "other", "rustify", "tool"), p), "another package's");
      assert.ok(!startsLauncher(text, at("pre"), at("pre", "node_modules", "pkg", "rustify", "to"), p), "another command's");
      assert.ok(!startsLauncher(local(text, "other"), at("pre", "node_modules", ".bin"), launcher, p), "a local shim of another package");
    }
    const scoped = at("pre", "node_modules", "@scope", "pkg", "rustify", "tool");
    assert.ok(startsLauncher(SH.split("node_modules/pkg/").join("node_modules/@scope/pkg/"), at("pre"), scoped, p));
    assert.ok(startsLauncher(local(SH, "@scope/pkg"), at("pre", "node_modules", ".bin"), scoped, p));
  }
  assert.deepEqual(shimDirs(path.join("/p", "node_modules", "pkg")), [path.join("/p"), path.join("/p", "node_modules", ".bin")]);
  assert.deepEqual(shimDirs(path.join("/p", "node_modules", "@s", "pkg")), [path.join("/p"), path.join("/p", "node_modules", ".bin")]);
  assert.deepEqual(shimDirs(path.join("/p", "elsewhere", "pkg")), []);
});

// An installed package with launchers for `tool` and `other` that name bun,
// at <dir>/prefix/node_modules/pkg, npm's shims beside it, and the postinstall.
function installed() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rustify-unit-postinstall-")));
  const root = path.join(dir, "prefix", "node_modules", "pkg");
  fs.mkdirSync(path.join(root, "rustify"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "pkg", version: "1.0.0", rustify: { bins: { tool: "tool", other: "tool" } } }));
  const launcher = LAUNCHER.replace("__RUNTIME__", "bun");
  for (const name of ["tool", "other"]) fs.writeFileSync(path.join(root, "rustify", name), launcher, { mode: 0o755 });
  fs.copyFileSync(SCRIPT, path.join(root, "rustify", "postinstall.cjs"));
  fs.writeFileSync(path.join(root, "rustify", "package.json"), JSON.stringify({ type: "commonjs" }));
  for (const [file, text] of [["tool.cmd", CMD], ["tool.ps1", PS1], ["tool", SH]]) {
    // npm's global shims, and a project's (.bin) beside the package.
    fs.writeFileSync(path.join(dir, "prefix", file), text);
    fs.mkdirSync(path.join(dir, "prefix", "node_modules", ".bin"), { recursive: true });
    fs.writeFileSync(path.join(dir, "prefix", "node_modules", ".bin", file), local(text));
  }
  // `other`'s shim in .bin starts another package's launcher: left alone.
  fs.writeFileSync(path.join(dir, "prefix", "node_modules", ".bin", "other.cmd"), local(CMD, "elsewhere"));
  // Runtimes for PATH: a `bun` and a `node` that are this node.
  for (const name of ["bun", "node"]) {
    fs.mkdirSync(path.join(dir, `only-${name}`));
    if (isWindows) fs.copyFileSync(process.execPath, path.join(dir, `only-${name}`, `${name}.exe`));
    else fs.symlinkSync(process.execPath, path.join(dir, `only-${name}`, name));
  }
  const shims = ["../../tool.cmd", "../../tool.ps1", "../../tool", "../.bin/tool.cmd", "../.bin/tool.ps1", "../.bin/tool", "../.bin/other.cmd"];
  const snapshot = () => Object.fromEntries(["rustify/tool", "rustify/other", ...shims].map((rel) => [rel, fs.readFileSync(path.join(root, rel))]));
  const run = (dirs) => spawnSync(process.execPath, [path.join(root, "rustify", "postinstall.cjs")], { cwd: root, encoding: "utf8", env: { PATH: dirs.map((d) => path.join(dir, d)).join(path.delimiter), ...(isWindows ? { SystemRoot: process.env.SystemRoot, PATHEXT: ".EXE;.CMD" } : {}) } });
  return { dir, root, launcher, snapshot, run };
}

test("where bun is found, nothing changes: every file is byte for byte as it was", () => {
  const p = installed();
  try {
    const before = p.snapshot();
    for (const dirs of [["only-bun"], ["only-bun", "only-node"], ["only-node", "only-bun"]]) {
      const result = p.run(dirs);
      assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""], dirs.join(" "));
      assert.deepEqual(p.snapshot(), before, dirs.join(" "));
    }
    // Nor where neither is in PATH.
    const result = p.run([]);
    assert.equal(result.status, 0);
    assert.deepEqual(p.snapshot(), before, "no runtime in PATH");
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

test("where no bun is found and node is, the launchers name node, the rest as they were, keeping their mode; on Windows npm's shims name node too", () => {
  const p = installed();
  try {
    const before = p.snapshot();
    const result = p.run(["only-node"]);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""]);
    const after = p.snapshot();
    for (const name of ["rustify/tool", "rustify/other"]) {
      assert.equal(after[name].toString(), LAUNCHER.replace("__RUNTIME__", "node"), name);
      if (!isWindows) assert.equal(fs.statSync(path.join(p.root, name)).mode & 0o777, 0o755, `${name} keeps its mode`);
    }
    if (isWindows) {
      assert.equal(after["../../tool.cmd"].toString(), nodeShim(CMD, "cmd"));
      assert.equal(after["../../tool.ps1"].toString(), nodeShim(PS1, "ps1"));
      assert.equal(after["../../tool"].toString(), nodeShim(SH, "sh"));
      assert.equal(after["../.bin/tool.cmd"].toString(), nodeShim(local(CMD), "cmd"), "a project's shim too");
      assert.equal(after["../.bin/tool.ps1"].toString(), nodeShim(local(PS1), "ps1"));
      assert.equal(after["../.bin/tool"].toString(), nodeShim(local(SH), "sh"));
      assert.ok(after["../.bin/other.cmd"].equals(before["../.bin/other.cmd"]), "another package's shim is left alone");
    } else {
      for (const shim of Object.keys(before).filter((rel) => rel.startsWith(".."))) assert.ok(after[shim].equals(before[shim]), `${shim}: npm writes none of these on Linux and macOS, and nothing is changed`);
    }
    // A second run changes nothing more.
    assert.equal(p.run(["only-node"]).status, 0);
    assert.deepEqual(p.snapshot(), after);
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});

test("whatever goes wrong, the install goes on: one line on stderr, exit 0, nothing changed", () => {
  const p = installed();
  try {
    fs.writeFileSync(path.join(p.root, "package.json"), "{ not json");
    const before = p.snapshot();
    const result = p.run(["only-node"]);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^rustify postinstall: .+; the commands keep their #! line\n$/);
    assert.deepEqual(p.snapshot(), before);
    // A launcher that cannot be written.
    if (!isWindows && process.getuid && process.getuid() !== 0) {
      fs.writeFileSync(path.join(p.root, "package.json"), JSON.stringify({ name: "pkg", version: "1.0.0", rustify: { bins: { tool: "tool" } } }));
      fs.chmodSync(path.join(p.root, "rustify"), 0o555);
      try {
        const locked = p.run(["only-node"]);
        assert.equal(locked.status, 0);
        assert.match(locked.stderr, /^rustify postinstall: .+; the commands keep their #! line\n$/);
      } finally {
        fs.chmodSync(path.join(p.root, "rustify"), 0o755);
      }
    }
    // The script npm runs ends with `|| exit 0`: where no node starts, the install goes on too.
    assert.match(RUSTIFY_POSTINSTALL, / \|\| exit 0$/);
  } finally {
    fs.rmSync(p.dir, { recursive: true, force: true });
  }
});
