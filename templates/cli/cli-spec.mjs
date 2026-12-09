#!/usr/bin/env node
// rustify cli-spec v1 — no npm dependencies, runs on node or bun.
// The rustify argument standard: see docs/cli-arguments.md.
//
// One JSON file (cli.json) describes a command line: its commands, their
// options and arguments, the help text and the words of every usage error.
// Both implementations take all of it from there, and neither parser prints a
// word of its own, so help and usage errors are the same bytes on both sides:
//
//   TypeScript  templates/cli/args.ts reads cli.json and parses with node's
//               util.parseArgs (built into node and bun);
//   Rust        templates/cli/args.rs parses with clap, from rs/src/cli_spec.rs,
//               which this script writes from cli.json.
//
//   node cli-spec.mjs check <cli.json>
//       says what is wrong with the file, or nothing (exit 1 when wrong)
//   node cli-spec.mjs rust <cli.json> [--out rs/src/cli_spec.rs] [--check]
//       writes the Rust tables (to stdout without --out); --check fails
//       unless the file is already what would be written
//   node cli-spec.mjs cases <cli.json> [--no-run] [--prefix <text>]
//       prints a parity.json for templates/parity/parity.mjs: help, usage
//       errors, and the spellings both parsers must read alike
//
// cli.json:
//   {
//     "program": "hello",                 // the command as users type it
//     "usageExit": 2,                     // exit code of every usage error
//     "help": "hello — …\n…",             // printed as it is, and a newline
//     "options": [                        // options every command takes
//       { "long": "config", "short": "c", "value": "path" }
//     ],
//     "legacy": { "-cf": "--config" },    // a whole word read as another one
//                                         // (a spelling no parser has, kept)
//     "aliases": { "--version": "version" },  // a first word read as a command
//     "commands": {                       // leave out for a single command;
//       "greet": {                        // then "args" sits at the top
//         "help": "…",                    // optional; else the main help
//         "options": [{ "long": "verbose", "short": "v" },
//                     { "long": "name", "short": "n", "value": "NAME" }],
//         "args": "<who> [file...]"       // <required> [optional] last...
//       }
//     },
//     "messages": {                       // each printed to stderr, and a
//       "unknownCommand": "{program}: unknown command {arg}",   // newline,
//       "unknownOption": "{program}: unknown option {arg}",     // then exit
//       "missingValue": "{program}: {arg} needs a value",       // usageExit
//       "flagValue": "{program}: {arg} takes no value",
//       "missingArgument": "{program} {command}: {arg} is missing",
//       "extraArgument": "{program} {command}: unexpected {arg}"
//     }
//   }
//
// {program}, {command}, {arg} and {help} stand for the program, the command,
// the word in question and the help text. They are filled in in one pass, so
// a word a user typed that looks like one ("--{help}") stays as typed. An
// option's {arg} in missingValue and flagValue is its long spelling (--name,
// also when -n was typed); in unknownOption it is the word as typed, up to an
// "=" (--bogus for --bogus=1), or the one letter of a group (-x of -vx).
//
// The grammar both sides follow is fixed; docs/cli-arguments.md has it. In
// short: the first word is the command; -h, --help and help there, or no word
// at all, print the help. After it, options and arguments mix freely until
// "--"; a value option takes the next word whatever it is; the last of a
// repeated option wins; a word that starts with "-" and is no option is a
// usage error. Of several problems the first option error in the line wins,
// then --help, then a missing or extra argument.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const VERSION = 1;

const MESSAGES = ["unknownCommand", "unknownOption", "missingValue", "flagValue", "missingArgument", "extraArgument"];
const PLACEHOLDERS = new Set(["program", "command", "arg", "help"]);
const NAME = /^[a-z0-9][a-z0-9-]*$/;
// A letter only: "-1" stays a word that starts with "-" (a negative number).
const SHORT = /^[A-Za-z]$/;
const own = (object, key) => object != null && Object.prototype.hasOwnProperty.call(object, key);

/** "<who> [file...]" → [{ name: "who", required: true, many: false }, …], or a reason it is not one. */
export function parseArgsSpec(text) {
  if (text === undefined || text === "") return [];
  if (typeof text !== "string") return "args is not text";
  const out = [];
  for (const word of text.trim().split(/\s+/)) {
    const m = /^(<([^<>\[\]\s.]+)(\.\.\.)?>|\[([^<>\[\]\s.]+)(\.\.\.)?\])$/.exec(word);
    if (!m) return `args: ${JSON.stringify(word)} is neither <name> nor [name], with ... after the last one only`;
    const required = m[2] !== undefined;
    out.push({ name: required ? m[2] : m[4], required, many: Boolean(required ? m[3] : m[5]) });
  }
  for (let i = 0; i < out.length; i++) {
    if (out[i].many && i !== out.length - 1) return `args: only the last argument can take several words (${out[i].name}...)`;
    if (out[i].required && i > 0 && !out[i - 1].required) return `args: <${out[i].name}> comes after an optional argument`;
  }
  return out;
}

/** Every problem with a spec, as lines; empty when there is none. */
export function checkSpec(spec) {
  const problems = [];
  const say = (text) => problems.push(text);
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) return ["the spec is not a JSON object"];
  const known = new Set(["$comment", "program", "usageExit", "help", "options", "legacy", "aliases", "commands", "args", "messages"]);
  for (const key of Object.keys(spec)) if (!known.has(key)) say(`unknown field ${JSON.stringify(key)}`);
  if (typeof spec.program !== "string" || !/^[^\s{}]+$/.test(spec.program)) say("program: one word, the command as users type it");
  if (!Number.isInteger(spec.usageExit) || spec.usageExit < 1 || spec.usageExit > 255) say("usageExit: a whole number from 1 to 255");
  if (typeof spec.help !== "string" || spec.help === "") say("help: the help text");
  const text = (where, value) => {
    if (typeof value !== "string") return say(`${where}: not text`);
    // A lone surrogate is no text Rust can hold.
    if (/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(value)) say(`${where}: holds a lone surrogate`);
  };
  if (typeof spec.help === "string") text("help", spec.help);

  const checkOptions = (where, list) => {
    if (list === undefined) return [];
    if (!Array.isArray(list)) return say(`${where}: not a list`), [];
    const out = [];
    list.forEach((o, i) => {
      const at = `${where}[${i}]`;
      if (o === null || typeof o !== "object") return say(`${at}: not an object`);
      for (const key of Object.keys(o)) if (!["long", "short", "value", "$comment"].includes(key)) say(`${at}: unknown field ${JSON.stringify(key)}`);
      if (typeof o.long !== "string" || !NAME.test(o.long)) return say(`${at}.long: lower-case letters, digits and "-", without the leading "--"`);
      if (o.long === "help") say(`${at}: --help is every command's already`);
      if (o.short !== undefined && (typeof o.short !== "string" || !SHORT.test(o.short))) say(`${at}.short: one letter, without the "-" (a longer one goes in "legacy")`);
      if (o.short === "h") say(`${at}: -h is every command's --help already`);
      if (o.value !== undefined && (typeof o.value !== "string" || !/^\S+$/.test(o.value))) say(`${at}.value: the name of the value, one word`);
      out.push(o);
    });
    return out;
  };
  const global = checkOptions("options", spec.options);
  const clash = (where, list) => {
    const longs = new Set();
    const shorts = new Set();
    for (const o of list) {
      if (longs.has(o.long)) say(`${where}: --${o.long} twice`);
      longs.add(o.long);
      if (o.short === undefined) continue;
      if (shorts.has(o.short)) say(`${where}: -${o.short} twice`);
      shorts.add(o.short);
    }
  };

  const commands = [];
  if (spec.commands !== undefined) {
    if (spec.commands === null || typeof spec.commands !== "object" || Array.isArray(spec.commands)) say("commands: an object of commands");
    else {
      if (spec.args !== undefined) say("args: belongs to each command when there are commands");
      if (Object.keys(spec.commands).length === 0) say("commands: none");
      for (const [name, c] of Object.entries(spec.commands)) {
        const at = `commands.${name}`;
        if (!NAME.test(name)) say(`${at}: a command's name is lower-case letters, digits and "-"`);
        if (name === "help") say(`${at}: help is a word of its own (it prints the help)`);
        if (c === null || typeof c !== "object" || Array.isArray(c)) {
          say(`${at}: not an object`);
          continue;
        }
        for (const key of Object.keys(c)) if (!["help", "options", "args", "$comment"].includes(key)) say(`${at}: unknown field ${JSON.stringify(key)}`);
        if (c.help !== undefined) text(`${at}.help`, c.help);
        const options = checkOptions(`${at}.options`, c.options);
        clash(at, [...global, ...options]);
        const args = parseArgsSpec(c.args);
        if (typeof args === "string") say(`${at}.${args}`);
        commands.push({ name, help: c.help, options, args: typeof args === "string" ? [] : args });
      }
    }
  } else {
    clash("options", global);
    const args = parseArgsSpec(spec.args);
    if (typeof args === "string") say(args);
    if (own(spec, "aliases")) say("aliases: only for a program with commands");
  }

  if (spec.legacy !== undefined) {
    if (spec.legacy === null || typeof spec.legacy !== "object" || Array.isArray(spec.legacy)) say("legacy: an object of word → spelling");
    else
      for (const [word, to] of Object.entries(spec.legacy)) {
        if (!/^-[^-]/.test(word) && !/^--./.test(word)) say(`legacy ${JSON.stringify(word)}: starts with "-"`);
        // A spelling the grammar reads already would mean two things.
        const every = [...global, ...commands.flatMap((c) => c.options)];
        if (["-h", "--help", "--", "-"].includes(word) || every.some((o) => `--${o.long}` === word || (o.short !== undefined && `-${o.short}` === word)))
          say(`legacy ${JSON.stringify(word)}: is already an option's own spelling`);
        if (typeof to !== "string" || !global.some((o) => `--${o.long}` === to || (o.short !== undefined && `-${o.short}` === to)))
          say(`legacy ${JSON.stringify(word)}: names no option of "options" (--long or -s)`);
      }
  }
  if (spec.aliases !== undefined && spec.commands !== undefined) {
    if (spec.aliases === null || typeof spec.aliases !== "object" || Array.isArray(spec.aliases)) say("aliases: an object of word → command");
    else
      for (const [word, to] of Object.entries(spec.aliases)) {
        if (own(spec.commands, word) || ["help", "-h", "--help", "--", ""].includes(word)) say(`aliases ${JSON.stringify(word)}: is a word the grammar reads already`);
        if (typeof to !== "string" || !own(spec.commands, to)) say(`aliases ${JSON.stringify(word)}: names no command`);
      }
  }

  if (spec.messages === null || typeof spec.messages !== "object") say(`messages: ${MESSAGES.join(", ")}`);
  else {
    for (const key of Object.keys(spec.messages)) if (!MESSAGES.includes(key)) say(`messages: unknown message ${JSON.stringify(key)}`);
    for (const key of MESSAGES) {
      const m = spec.messages[key];
      if (typeof m !== "string") {
        say(`messages.${key}: missing`);
        continue;
      }
      text(`messages.${key}`, m);
      for (const [, name] of m.matchAll(/\{([^{}]*)\}/g)) if (!PLACEHOLDERS.has(name)) say(`messages.${key}: {${name}} stands for nothing ({program}, {command}, {arg}, {help})`);
    }
  }

  // The help is written by hand; it must not forget what the grammar knows.
  if (typeof spec.help === "string") {
    const mentions = (help, word) => new RegExp(`(^|[^A-Za-z0-9-])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9-])`).test(help);
    // An option is mentioned by either of its spellings.
    const named = (help, o) => mentions(help, `--${o.long}`) || (typeof o.short === "string" && mentions(help, `-${o.short}`));
    for (const o of global) if (typeof o.long === "string" && !named(spec.help, o)) say(`help: does not mention --${o.long}`);
    for (const c of commands) {
      if (!mentions(spec.help, c.name)) say(`help: does not mention the command ${c.name}`);
      const text = typeof c.help === "string" ? c.help : spec.help;
      for (const o of c.options) if (typeof o.long === "string" && !named(text, o)) say(`${typeof c.help === "string" ? `commands.${c.name}.help` : "help"}: does not mention --${o.long} of ${c.name}`);
    }
  }
  return problems;
}

function load(file) {
  const spec = JSON.parse(fs.readFileSync(file, "utf8"));
  const problems = checkSpec(spec);
  if (problems.length) throw new Error(`${file}:\n  ${problems.join("\n  ")}`);
  return spec;
}

/** The spec as the two halves see it: a list of commands, each with every option it takes. */
export function commandsOf(spec) {
  const global = spec.options ?? [];
  if (spec.commands === undefined) return [{ name: "", help: undefined, options: global, args: parseArgsSpec(spec.args) }];
  return Object.entries(spec.commands).map(([name, c]) => ({ name, help: c.help, options: [...global, ...(c.options ?? [])], args: parseArgsSpec(c.args) }));
}

// ── Rust ────────────────────────────────────────────────────────────────────

/** A Rust string literal. */
export function rustString(text) {
  let out = '"';
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 0x20 || code === 0x7f) out += `\\u{${code.toString(16)}}`;
    else out += ch;
  }
  return out + '"';
}

/** rs/src/cli_spec.rs: the spec as the tables args.rs reads. */
export function rustTables(spec, source = "cli.json") {
  const s = rustString;
  const opt = (o) => `Opt { long: ${s(o.long)}, short: ${o.short === undefined ? "None" : `Some('${o.short}')`}, value: ${o.value !== undefined} }`;
  const list = (items, indent) => (items.length ? `&[\n${items.map((i) => `${indent}    ${i},\n`).join("")}${indent}]` : "&[]");
  const pairs = (object) => list(Object.entries(object ?? {}).map(([a, b]) => `(${s(a)}, ${s(b)})`), "    ");
  const commands = spec.commands === undefined
    ? [{ name: "", help: undefined, options: [], args: parseArgsSpec(spec.args) }]
    : Object.entries(spec.commands).map(([name, c]) => ({ name, help: c.help, options: c.options ?? [], args: parseArgsSpec(c.args) }));
  const cmd = (c) =>
    `Cmd {\n            name: ${s(c.name)},\n            help: ${c.help === undefined ? "None" : `Some(${s(c.help)})`},\n` +
    `            options: ${list(c.options.map(opt), "            ")},\n` +
    `            args: ${list(c.args.map((a) => `Arg { name: ${s(a.name)}, required: ${a.required}, many: ${a.many} }`), "            ")},\n        }`;
  const m = spec.messages;
  return `// @generated by rustify templates/cli/cli-spec.mjs v${VERSION} from ${source}; do not edit.
// After changing ${source}: node cli-spec.mjs rust ${source} --out <this file>

use crate::args::{Arg, Cmd, Messages, Opt, Spec};

pub static SPEC: Spec = Spec {
    program: ${s(spec.program)},
    usage_exit: ${spec.usageExit},
    help: ${s(spec.help)},
    dispatch: ${spec.commands !== undefined},
    options: ${list((spec.options ?? []).map(opt), "    ")},
    legacy: ${pairs(spec.legacy)},
    aliases: ${pairs(spec.aliases)},
    commands: &[
${commands.map((c) => `        ${cmd(c)},\n`).join("")}    ],
    messages: Messages {
        unknown_command: ${s(m.unknownCommand)},
        unknown_option: ${s(m.unknownOption)},
        missing_value: ${s(m.missingValue)},
        flag_value: ${s(m.flagValue)},
        missing_argument: ${s(m.missingArgument)},
        extra_argument: ${s(m.extraArgument)},
    },
};
`;
}

// ── Parity cases ────────────────────────────────────────────────────────────

/**
 * Cases for templates/parity/parity.mjs. Without `run: false` they include
 * command lines that reach the command itself (a value spelled -n=x, a word
 * after "--", an alias): they prove that both sides read the line alike only
 * when the command shows what it got, and they do whatever the command does,
 * in the runner's empty directory.
 */
export function parityCases(spec, { run = true, prefix = "args: " } = {}) {
  const cases = [];
  const seen = new Set();
  const add = (args, what, runs = false) => {
    if (runs && !run) return;
    const key = JSON.stringify(args);
    if (seen.has(key)) return;
    seen.add(key);
    const shown = args.length ? args.map((a) => (a === "" ? "''" : /\s/.test(a) ? JSON.stringify(a) : a)).join(" ") : "(nothing)";
    cases.push({ name: `${prefix}${shown}: ${what}`, args });
  };
  const all = commandsOf(spec);
  const dispatch = spec.commands !== undefined;
  const first = all[0];

  if (dispatch) {
    add([], "no command prints the help");
    add(["help"], "help prints the help");
    add(["-h"], "-h prints the help");
    add(["--help"], "--help prints the help");
    add(["help", first.name, "--bogus"], "help ignores what follows");
    for (const c of all) if (c.help !== undefined) add(["help", c.name], "help of a command with a help of its own");
    add(["frobnicate"], "an unknown command");
    add(["frobnicate", "--help"], "an unknown command, before --help");
    add(["toString"], "an unknown command named like a property of every JavaScript object");
    add(["{help}"], "an unknown command that looks like a placeholder");
    add([""], "an empty command");
    if (!own(spec.aliases, "--version")) add(["--version"], "--version is no option of the grammar");
    add(["--bogus"], "an option in the command's place");
    add(["--", "--help"], "a first -- is dropped, as bun drops it");
    add(["--", "help"], "a first -- is dropped before a command too");
    add(["--", "--", "help"], "only one first -- is dropped");
    for (const [word, to] of Object.entries(spec.aliases ?? {})) add([word], `an alias of ${to}`, true);
  } else {
    add(["--help"], "--help prints the help");
    add(["-h"], "-h prints the help");
    add(["--", "--help"], "a first -- is dropped, as bun drops it");
    add(["--", "--", "--help"], "only one first -- is dropped");
  }

  const letters = "abcdefgijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  // Every command gets the cases about the grammar; each kind of option gets
  // its whole set once (a global option in the first command only), and
  // every other option the one case that names it.
  const covered = new Set();
  all.forEach((c, index) => {
    const p = c.name === "" ? [] : [c.name];
    const mine = c.options.filter((o) => index === 0 || !(spec.options ?? []).includes(o));
    const flags = c.options.filter((o) => o.value === undefined);
    const shortFlag = flags.find((o) => o.short !== undefined);
    const unused = [...letters].find((l) => !c.options.some((o) => o.short === l));
    const required = c.args.filter((a) => a.required).length;
    const max = c.args.some((a) => a.many) ? Infinity : c.args.length;
    const enough = c.args.slice(0, required).map((a, i) => `word${i + 1}`);
    const before = enough.slice(0, Math.max(required - 1, 0));

    add([...p, "--help"], "--help prints the command's help");
    add([...p, "-h"], "-h prints the command's help");
    if (c.args.length) add([...p, ...(enough.length ? enough : ["word1"]), "--help"], "--help after an argument");
    add([...p, "--help", "--", "--bogus"], "--help before --");
    add([...p, "--bogus"], "an unknown option");
    add([...p, "--bogus=1"], "an unknown option with a value");
    if (unused) add([...p, `-${unused}`], "an unknown short option");
    if (shortFlag && unused) add([...p, `-${shortFlag.short}${unused}`], "an unknown letter in a group");
    add([...p, "-1"], "a negative number is an unknown option");
    add([...p, "--constructor"], "an unknown option named like a property of every JavaScript object");
    add([...p, "--bogus", "--help"], "an unknown option wins over --help after it");
    add([...p, "--help", "--bogus"], "an unknown option wins over --help before it");

    for (const o of mine) {
      const kind = o.value === undefined ? "flag" : "value";
      const whole = !covered.has(kind);
      covered.add(kind);
      if (o.value === undefined) {
        add([...p, `--${o.long}=1`], "a flag takes no value");
        if (!whole) continue;
        add([...p, `--${o.long}=`], "a flag takes no value, not even an empty one");
        if (o.short !== undefined) add([...p, `-${o.short}=1`], "= after a flag's letter is an unknown option");
        add([...p, `--${o.long}`, `--${o.long}`, "--help"], "a flag twice");
        add([...p, "--bogus", `--${o.long}=1`], "the first of two option errors wins");
        add([...p, `--${o.long}=1`, "--bogus"], "the first of two option errors wins, the other way round");
        continue;
      }
      add([...p, `--${o.long}`], "an option without its value");
      if (o.short !== undefined) add([...p, `-${o.short}`], "an option's letter without its value");
      if (!whole) continue;
      add([...p, "--help", `--${o.long}`], "a missing value wins over --help");
      add([...p, `--${o.long}`, "x", `--${o.long}`], "an option the second time without its value");
      add([...p, `--${o.long}=x`, "--help"], "a value after =");
      add([...p, `--${o.long}=`, "--help"], "an empty value after =");
      add([...p, `--${o.long}`, "--help"], "a value option takes --help as its value", true);
      add([...p, `--${o.long}`, "--"], "a value option takes -- as its value", true);
      add([...p, `--${o.long}`, "a", `--${o.long}`, "b", ...enough], "the last of a repeated option wins", true);
      if (o.short === undefined) continue;
      add([...p, `-${o.short}x`, "--help"], "a value attached to the letter");
      if (shortFlag) add([...p, `-${shortFlag.short}${o.short}`, "x", "--help"], "a value option last in a group of letters");
      add([...p, `-${o.short}=x`, ...enough], "after the letter, = is not part of the value (clap; parseArgs keeps it)", true);
      add([...p, `-${o.short}`, "--bogus", ...enough], "a value option takes a word that starts with -", true);
    }

    if (index === 0)
      for (const [word, to] of Object.entries(spec.legacy ?? {})) {
        const o = c.options.find((x) => `--${x.long}` === to || `-${x.short}` === to);
        if (!o) continue;
        if (o.value !== undefined) add([...p, "--help", word], `${word} is ${to}, here without its value`);
        else add([...p, word, "--help"], `${word} is ${to}`);
        add([...p, word, ...(o.value !== undefined ? ["x"] : []), "--", word], `${word} after -- is a word`, true);
      }

    // [...p, "--help"] above shows that --help wins over a missing argument.
    if (required) add(p, "a missing argument");
    if (max !== Infinity) {
      const extra = [...enough, ...c.args.slice(required).map((a, i) => `opt${i + 1}`), "extra"];
      add([...p, ...extra], "an extra argument");
      add([...p, ...extra, "--bogus"], "an unknown option wins over an extra argument");
      add([...p, ...extra, "--help"], "--help wins over an extra argument");
      if (max === 0) add([...p, "--", "--help"], "--help after -- is an extra argument");
    }
    if (max > 0) {
      add([...p, ...before, "--", "--help"], "--help after -- is an argument", true);
      add([...p, ...before, "--", "--", "-x"], "a second -- is an argument", true);
      add([...p, ...before, "-"], "- is an argument", true);
      add([...p, ...before, ""], "an empty word is an argument", true);
    }
  });
  return cases;
}

// ── Command line ────────────────────────────────────────────────────────────

function usage(message) {
  process.stderr.write(`cli-spec.mjs: ${message}\nusage: node cli-spec.mjs check <cli.json>\n       node cli-spec.mjs rust <cli.json> [--out <file>] [--check]\n       node cli-spec.mjs cases <cli.json> [--no-run] [--prefix <text>]\n`);
  process.exit(2);
}

function main(argv) {
  const [verb, file, ...rest] = argv;
  if (!["check", "rust", "cases"].includes(verb ?? "")) usage(verb === undefined ? "what to do?" : `unknown command ${verb}`);
  if (file === undefined) usage("which cli.json?");
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const [name, inline] = rest[i].split(/=(.*)/s);
    const takes = { rust: ["--out"], cases: ["--prefix"] }[verb] ?? [];
    const bare = { rust: ["--check"], cases: ["--no-run"] }[verb] ?? [];
    if (takes.includes(name)) {
      const value = inline ?? rest[++i];
      if (value === undefined) usage(`${name} needs a value`);
      flags[name] = value;
    } else if (bare.includes(name) && inline === undefined) flags[name] = true;
    else usage(`unknown option ${rest[i]}`);
  }
  let spec;
  try {
    spec = load(file);
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
  if (verb === "check") return;
  if (verb === "cases") {
    const cases = parityCases(spec, { run: !flags["--no-run"], prefix: flags["--prefix"] ?? "args: " });
    process.stdout.write(`${JSON.stringify({ cases }, null, 2)}\n`);
    return;
  }
  const text = rustTables(spec, path.basename(file));
  if (flags["--check"]) {
    if (flags["--out"] === undefined) usage("--check needs --out");
    // A checkout on Windows may have turned the file's line ends into CR LF.
    const now = fs.existsSync(flags["--out"]) ? fs.readFileSync(flags["--out"], "utf8").replace(/\r\n/g, "\n") : null;
    if (now !== text) {
      process.stderr.write(`${flags["--out"]} is not what ${file} gives: run node cli-spec.mjs rust ${file} --out ${flags["--out"]}\n`);
      process.exit(1);
    }
  } else if (flags["--out"] !== undefined) fs.writeFileSync(flags["--out"], text);
  else process.stdout.write(text);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
