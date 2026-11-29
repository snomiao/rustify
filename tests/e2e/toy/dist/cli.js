#!/usr/bin/env bun
// Stands for the JavaScript a hybrid package still ships. It prints its
// arguments; the word `homedir` is replaced by the home directory it sees, and
// `trace` and `root` by the values of RUSTIFY_HANDBACK_TRACE and
// RUSTIFY_PACKAGE_ROOT, or `unset`, and `dotfile` by whether the .toyrc beside
// it was installed (a file whose name starts with a dot, as .env.example).
import fs from "node:fs";
import os from "node:os";
const answers = {
  homedir: () => os.homedir(),
  dotfile: () => (fs.existsSync(new URL("./.toyrc", import.meta.url)) ? "dotfile:present" : "dotfile:missing"),
  trace: () => process.env.RUSTIFY_HANDBACK_TRACE ?? "unset",
  root: () => process.env.RUSTIFY_PACKAGE_ROOT ?? "unset",
};
console.log("js cli:", process.argv.slice(2).map((arg) => (Object.hasOwn(answers, arg) ? answers[arg]() : arg)).join(" "));
