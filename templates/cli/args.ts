// rustify cli args v1 — the TypeScript half of templates/cli.
// The rustify argument standard: see docs/cli-arguments.md.
//
// Reads a command line by the project's cli.json (its format is at the top of
// cli-spec.mjs) with node's util.parseArgs, which node and bun both carry,
// and answers --help and usage errors in cli.json's words, never in the
// parser's. args.rs is the Rust half, the same with clap; the parity cases
// that `cli-spec.mjs cases` writes hold the two together.
//
//   import spec from "./cli.json" with { type: "json" };
//   import { parse, print } from "./args.ts";
//
//   const got = parse(spec, process.argv.slice(2));
//   if (got.kind === "print") process.exitCode = print(got);
//   else switch (got.command) {
//     case "greet": greet(got.values.get("name"), got.values.has("verbose"), got.args); …
//   }
//
// Set process.exitCode rather than calling process.exit(), which under node
// can cut off what is still on its way through a pipe.
//
// Only TypeScript that can be stripped (no enum, no namespace), so the file
// runs as it is under bun, and under node from 22.18 on.

import { parseArgs } from "node:util";

export type Option = { long: string; short?: string; value?: string };
export type Command = { help?: string; options?: Option[]; args?: string };
export type Messages = {
  unknownCommand: string;
  unknownOption: string;
  missingValue: string;
  flagValue: string;
  missingArgument: string;
  extraArgument: string;
};
export type Spec = {
  program: string;
  usageExit: number;
  help: string;
  options?: Option[];
  legacy?: Record<string, string>;
  aliases?: Record<string, string>;
  commands?: Record<string, Command>;
  args?: string;
  messages: Messages;
};

/** A command line to run: the command ("" without commands), its options by long name, its arguments. */
export type Parsed = { kind: "run"; command: string; values: Map<string, string | true>; args: string[] };
/** Something to print, and the exit code: the help, or a usage error. */
export type Print = { kind: "print"; text: string; stream: "stdout" | "stderr"; code: number };

// A user's word is looked up only among a table's own keys: in a plain
// object, "constructor" and "toString" are always there.
const own = (table: object | undefined, key: string | undefined): boolean =>
  table != null && key !== undefined && Object.prototype.hasOwnProperty.call(table, key);

/** {program}, {command}, {arg} and {help}, filled in in one pass: what was filled in is not read again. */
export function fill(template: string, vars: Record<"program" | "command" | "arg" | "help", string>): string {
  return template.replace(/\{(program|command|arg|help)\}/g, (_, name: keyof typeof vars) => vars[name]);
}

type Declared = { name: string; required: boolean; many: boolean };
function declared(args: string | undefined): Declared[] {
  return (args ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ({ name: word.slice(1, -1).replace(/\.\.\.$/, ""), required: word[0] === "<", many: word.slice(1, -1).endsWith("...") }));
}

/** `argv` is process.argv.slice(2): the words after the program, as the runtime gave them. */
export function parse(spec: Spec, argv: readonly string[]): Parsed | Print {
  const help = (command?: Command): Print => ({ kind: "print", text: command?.help ?? spec.help, stream: "stdout", code: 0 });
  const usage = (key: keyof Messages, command: string, arg: string): Print => ({
    kind: "print",
    text: fill(spec.messages[key], { program: spec.program, command, arg, help: spec.help }),
    stream: "stderr",
    code: spec.usageExit,
  });

  // bun drops one "--" that comes right after the program (`hello -- x`
  // gives the program ["x"], `hello -- -- x` gives ["--", "x"]); node keeps
  // it. Under node, drop it here, so that both runtimes read alike.
  let words = argv[0] === "--" && !process.versions.bun ? argv.slice(1) : [...argv];

  let name = "";
  let command: Command;
  if (spec.commands) {
    const first = words[0];
    if (first === undefined || first === "-h" || first === "--help") return help();
    // `help <command>` is that command's help; what follows is not read.
    if (first === "help") return help(own(spec.commands, words[1]) ? spec.commands[words[1]] : undefined);
    const target = own(spec.aliases, first) ? spec.aliases![first] : first;
    if (!own(spec.commands, target)) return usage("unknownCommand", "", first);
    name = target;
    command = spec.commands[target];
    words = words.slice(1);
  } else command = { args: spec.args };

  // A whole word of "legacy" (-fk) is read as the spelling it stands for, up to "--".
  const end = words.indexOf("--");
  words = words.map((word, i) => ((end === -1 || i < end) && own(spec.legacy, word) ? spec.legacy![word] : word));

  const options: Option[] = [...(spec.options ?? []), ...(command.options ?? [])];
  const config: Record<string, { type: "string" | "boolean"; short?: string }> = { help: { type: "boolean", short: "h" } };
  for (const o of options) config[o.long] = { type: o.value === undefined ? "boolean" : "string", ...(o.short === undefined ? {} : { short: o.short }) };
  // strict: false, so that the errors are found here, in the order of the
  // line, and told in cli.json's words; the tokens are the same either way.
  const { tokens } = parseArgs({ args: words, options: config, strict: false, allowPositionals: true, tokens: true });

  const helpOption: Option = { long: "help", short: "h" };
  const byLong = new Map<string, Option>([["help", helpOption], ...options.map((o): [string, Option] => [o.long, o])]);
  const byShort = new Map<string, Option>([["h", helpOption], ...options.filter((o) => o.short !== undefined).map((o): [string, Option] => [o.short!, o])]);
  const values = new Map<string, string | true>();
  const args: string[] = [];
  let wantsHelp = false;
  for (const token of tokens) {
    if (token.kind === "option-terminator") continue;
    if (token.kind === "positional") {
      args.push(token.value);
      continue;
    }
    const long = token.rawName.startsWith("--");
    const o = long ? byLong.get(token.name) : byShort.get(token.rawName.slice(1));
    if (!o) return usage("unknownOption", name, token.rawName);
    if (o.value === undefined) {
      if (token.value !== undefined) return usage("flagValue", name, `--${o.long}`);
      if (o === helpOption) wantsHelp = true;
      else values.set(o.long, true);
    } else {
      if (token.value === undefined) return usage("missingValue", name, `--${o.long}`);
      // -n=x is the value x, as clap (and yargs) read it; parseArgs keeps the "=".
      values.set(o.long, token.inlineValue && !long && token.value.startsWith("=") ? token.value.slice(1) : token.value);
    }
  }
  if (wantsHelp) return help(command);

  const wanted = declared(command.args);
  const required = wanted.filter((a) => a.required).length;
  if (args.length < required) return usage("missingArgument", name, wanted[args.length].name);
  if (!wanted.some((a) => a.many) && args.length > wanted.length) return usage("extraArgument", name, args[wanted.length]);
  return { kind: "run", command: name, values, args };
}

/**
 * Prints what `parse` gave and returns the exit code. The help goes out with
 * console.log, which under bun drops what a closed pipe cannot take, as the
 * Rust half does; an error with process.stderr.write, which bun does not
 * colour on a terminal, where console.error would be red.
 */
export function print(p: Print): number {
  if (p.stream === "stdout") console.log(p.text);
  else process.stderr.write(`${p.text}\n`);
  return p.code;
}
