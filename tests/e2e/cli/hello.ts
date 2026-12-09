#!/usr/bin/env bun
// The TypeScript half of the example: templates/cli/args.ts reading cli.json.
// A command line that parses prints what it got, one JSON line, so that the
// parity cases compare the reading itself; src/main.rs prints the same.
// It reads by cli.json, or with CLI_SPEC=single by single.json.
import multi from "./cli.json" with { type: "json" };
import single from "./single.json" with { type: "json" };
import { parse, print, type Spec } from "../../../templates/cli/args.ts";

const spec = (process.env.CLI_SPEC === "single" ? single : multi) as Spec;
const got = parse(spec, process.argv.slice(2));
if (got.kind === "print") process.exitCode = print(got);
else {
  const values = Object.fromEntries([...got.values].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  console.log(JSON.stringify({ command: got.command, values, args: got.args }));
}
