// Tests of templates/cli: cli-spec.mjs (the checks, the Rust tables, the
// parity cases) and args.ts, the TypeScript half, run under bun. The Rust
// half is compared with args.ts by tests/e2e/cli/run.sh.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { checkSpec, parityCases, parseArgsSpec, rustString, rustTables } from "../../templates/cli/cli-spec.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI_SPEC = path.join(REPO, "templates/cli/cli-spec.mjs");
const ARGS_TS = path.join(REPO, "templates/cli/args.ts");
const RUNNER = path.join(REPO, "templates/parity/parity.mjs");
const EXAMPLE = path.join(REPO, "tests/e2e/cli/cli.json");
const HELLO = path.join(REPO, "tests/e2e/cli/hello.ts");
const example = () => JSON.parse(fs.readFileSync(EXAMPLE, "utf8"));
const noBun = spawnSync("bun", ["--version"], { encoding: "utf8" }).status === 0 ? false : "bun is not installed here";

const minimal = () => ({
  program: "mini",
  usageExit: 2,
  help: "mini go [-f] [--level <n>] [file…]\n  -c, --config <path>",
  options: [{ long: "config", short: "c", value: "path" }],
  commands: { go: { options: [{ long: "force", short: "f" }, { long: "level", value: "n" }], args: "[file...]" } },
  messages: {
    unknownCommand: "{help}",
    unknownOption: "{program}: unknown option {arg}",
    missingValue: "{program}: {arg} needs a value",
    flagValue: "{program}: {arg} takes no value",
    missingArgument: "{program} {command}: {arg} is missing",
    extraArgument: "{program} {command}: unexpected {arg}",
  },
});

test("the example and a minimal spec pass the checks", () => {
  assert.deepEqual(checkSpec(example()), []);
  assert.deepEqual(checkSpec(minimal()), []);
});

test("the checks find what neither half could read alike", () => {
  const broken = (change, expected) => {
    const spec = minimal();
    change(spec);
    const problems = checkSpec(spec);
    assert.ok(problems.some((p) => p.includes(expected)), `expected "${expected}" among:\n${problems.join("\n")}`);
  };
  broken((s) => s.commands.go.options.push({ long: "help" }), "--help is every command's already");
  broken((s) => s.commands.go.options.push({ long: "hat", short: "h" }), "-h is every command's --help already");
  broken((s) => s.commands.go.options.push({ long: "keys", short: "fk" }), 'a longer one goes in "legacy"');
  broken((s) => s.commands.go.options.push({ long: "Force" }), "lower-case letters");
  broken((s) => s.commands.go.options.push({ long: "config" }), "--config twice");
  broken((s) => s.commands.go.options.push({ long: "cold", short: "c" }), "-c twice");
  broken((s) => (s.messages.unknownOption = "{prog}: {arg}"), "{prog} stands for nothing");
  broken((s) => delete s.messages.flagValue, "messages.flagValue: missing");
  broken((s) => (s.commands.go.args = "[file...] <more>"), "only the last argument");
  broken((s) => (s.commands.go.args = "[a] <b>"), "comes after an optional argument");
  broken((s) => (s.commands.go.args = "file"), "is neither <name> nor [name]");
  broken((s) => (s.legacy = { "-fk": "--nothing" }), "names no option");
  broken((s) => (s.legacy = { "-c": "--config" }), "already an option's own spelling");
  broken((s) => (s.legacy = { "-f": "--config" }), "already an option's own spelling");
  broken((s) => (s.legacy = { "--help": "--config" }), "already an option's own spelling");
  broken((s) => s.commands.go.options.push({ long: "one", short: "1" }), "one letter");
  broken((s) => (s.aliases = { "--version": "version" }), "names no command");
  broken((s) => (s.aliases = { help: "go" }), "a word the grammar reads already");
  broken((s) => (s.commands.help = {}), "help is a word of its own");
  broken((s) => (s.help = "mini go\n  -c, --config"), "does not mention --force of go");
  broken((s) => (s.help = "mini [-f] [--level] --config"), "does not mention the command go");
  broken((s) => (s.usageExit = 0), "usageExit");
  broken((s) => (s.help = "mini go -f --level -c \ud800"), "lone surrogate");
  broken((s) => (s.args = "[x]"), "args: belongs to each command");
  broken((s) => (s.colour = true), 'unknown field "colour"');
});

test("args: <required>, [optional], and ... on the last one", () => {
  assert.deepEqual(parseArgsSpec("<KEY> [file...]"), [
    { name: "KEY", required: true, many: false },
    { name: "file", required: false, many: true },
  ]);
  assert.deepEqual(parseArgsSpec(undefined), []);
  assert.deepEqual(parseArgsSpec("<path>"), [{ name: "path", required: true, many: false }]);
});

test("Rust string literals keep every character", () => {
  assert.equal(rustString('a "b" \\ c\n\t\r'), '"a \\"b\\" \\\\ c\\n\\t\\r"');
  assert.equal(rustString("\u0001\u007f"), '"\\u{1}\\u{7f}"');
  assert.equal(rustString("— 日本 {help}"), '"— 日本 {help}"');
});

test("the example's Rust tables are what cli.json gives", () => {
  // On Windows the checkout may have given it CR LF line ends.
  const committed = fs.readFileSync(path.join(REPO, "tests/e2e/cli/src/cli_spec.rs"), "utf8").replace(/\r\n/g, "\n");
  assert.equal(rustTables(example(), "cli.json"), committed);
  const run = spawnSync(process.execPath, [CLI_SPEC, "rust", EXAMPLE, "--out", path.join(REPO, "tests/e2e/cli/src/cli_spec.rs"), "--check"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("rust --check fails on a stale file and says how to renew it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-cli-spec-"));
  try {
    const out = path.join(dir, "cli_spec.rs");
    fs.writeFileSync(out, "// old\n");
    const run = spawnSync(process.execPath, [CLI_SPEC, "rust", EXAMPLE, "--out", out, "--check"], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /is not what .* gives: run node cli-spec\.mjs rust/);
    assert.equal(fs.readFileSync(out, "utf8"), "// old\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("check reports a broken file with exit 1, and a misspelt option with exit 2", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-cli-spec-"));
  try {
    const file = path.join(dir, "cli.json");
    fs.writeFileSync(file, JSON.stringify({ ...minimal(), usageExit: 0 }));
    let run = spawnSync(process.execPath, [CLI_SPEC, "check", file], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /usageExit/);
    run = spawnSync(process.execPath, [CLI_SPEC, "cases", EXAMPLE, "--norun"], { encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /unknown option --norun/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the cases: one per command line, named after it, and the five kinds asked for", () => {
  const cases = parityCases(example());
  const lines = cases.map((c) => JSON.stringify(c.args));
  assert.equal(new Set(lines).size, lines.length);
  assert.equal(new Set(cases.map((c) => c.name)).size, cases.length);
  for (const c of cases) {
    assert.ok(c.name.startsWith("args: "));
    assert.ok(c.args.every((a) => typeof a === "string"));
  }
  const has = (...args) => assert.ok(lines.includes(JSON.stringify(args)), `no case for ${args.join(" ")}`);
  for (const command of ["greet", "get", "link", "init", "version"]) {
    has(command, "--help");
    has(command, "-h");
    has(command, "--bogus");
  }
  has("greet", "--config");
  has("greet", "-n");
  has("greet", "--", "--help");
  has("init", "--", "--help");
  has("--", "--help");
  has("greet", "--help", "-cf");
  // Without a run, no case reaches a command.
  const safe = parityCases(example(), { run: false, prefix: "cli: " });
  assert.ok(safe.length < cases.length);
  assert.ok(safe.every((c) => c.name.startsWith("cli: ")));
  assert.ok(!safe.some((c) => JSON.stringify(c.args) === JSON.stringify(["greet", "-c=x"])));
});

test("a program without commands gets cases too", () => {
  const spec = minimal();
  const go = spec.commands.go;
  delete spec.commands;
  spec.options.push(...go.options);
  spec.args = "<file>";
  spec.help = "mini [-f] [--level <n>] [-c <path>] <file>";
  assert.deepEqual(checkSpec(spec), []);
  const lines = parityCases(spec).map((c) => c.args.join(" "));
  for (const line of ["--help", "-h", "--bogus", "--level", "", "word1 extra", "-- --help"]) assert.ok(lines.includes(line), `no case for "${line}"`);
});

// ── args.ts, under bun ──────────────────────────────────────────────────────

function parseWithBun(spec, lines) {
  const script = `
    import { parse } from ${JSON.stringify(pathToFileURL(ARGS_TS).href)};
    const spec = ${JSON.stringify(spec)};
    const out = ${JSON.stringify(lines)}.map((argv) => {
      const got = parse(spec, argv);
      return got.kind === "run" ? { ...got, values: Object.fromEntries(got.values) } : got;
    });
    console.log(JSON.stringify(out));
  `;
  const run = spawnSync("bun", ["--no-env-file", "-e", script], { encoding: "utf8", cwd: os.tmpdir() });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test("args.ts reads a line by the grammar", { skip: noBun }, () => {
  const spec = example();
  const help = { kind: "print", text: spec.help, stream: "stdout", code: 0 };
  const err = (text) => ({ kind: "print", text, stream: "stderr", code: 4 });
  const run = (command, values, args) => ({ kind: "run", command, values, args });
  const expected = [
    [[], help],
    // Under bun, a first "--" in argv is one bun left: the user typed two.
    [["--", "help"], err(spec.help)],
    [["help", "greet", "--bogus"], help],
    [["help", "get"], { ...help, text: spec.commands.get.help }],
    [["frobnicate", "--help"], err(spec.help)],
    [["toString"], err(spec.help)],
    [["greet", "-vqn", "x", "a"], run("greet", { verbose: true, quiet: true, name: "x" }, ["a"])],
    [["greet", "-n=x"], run("greet", { name: "x" }, [])],
    [["greet", "-nx=y"], run("greet", { name: "x=y" }, [])],
    [["greet", "--name=x=y"], run("greet", { name: "x=y" }, [])],
    [["greet", "-n", "--help"], run("greet", { name: "--help" }, [])],
    [["greet", "-n", "--", "a"], run("greet", { name: "--" }, ["a"])],
    [["greet", "a", "--", "-v", "--"], run("greet", {}, ["a", "-v", "--"])],
    [["greet", "-cf", "x", "--", "-cf"], run("greet", { config: "x" }, ["-cf"])],
    [["greet", "-n", "a", "-n", "b"], run("greet", { name: "b" }, [])],
    [["greet", "-", ""], run("greet", {}, ["-", ""])],
    [["--version"], run("version", {}, [])],
    [["greet", "--bogus=1", "--help"], err("hello: unknown option --bogus (see hello --help)")],
    [["greet", "-vx"], err("hello: unknown option -x (see hello --help)")],
    [["greet", "-v=1"], err("hello: unknown option -= (see hello --help)")],
    [["greet", "--verbose=", "--bogus"], err("hello: --verbose takes no value")],
    [["greet", "--help", "-n"], err("hello: --name needs a value")],
    [["greet", "--{help}"], err("hello: unknown option --{help} (see hello --help)")],
    [["get", "--help"], { ...help, text: spec.commands.get.help }],
    [["get"], err("usage: hello get needs KEY")],
    [["link", "a", "b", "--help"], help],
    [["link", "a", "b"], err("hello link: what is b?")],
  ];
  const got = parseWithBun(spec, expected.map(([argv]) => argv));
  expected.forEach(([argv, want], i) => assert.deepEqual(got[i], want, `hello ${argv.join(" ")}`));
});

test("the example's cases run the TypeScript half alike twice", { skip: noBun }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-cli-spec-"));
  try {
    const cases = path.join(dir, "parity.json");
    fs.writeFileSync(cases, JSON.stringify({ cases: parityCases(example()) }));
    const side = `bun --no-env-file ${/\s/.test(HELLO) ? `"${HELLO}"` : HELLO}`;
    const run = spawnSync(process.execPath, [RUNNER, "--cases", cases, "--ts", side, "--rs", side], { encoding: "utf8", cwd: dir, env: { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir } });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /all \d+ case\(s\) behave the same/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
