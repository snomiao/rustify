#!/usr/bin/env node
// Stands for the JavaScript of a project that has a native build for one
// platform only: everywhere else the launcher runs this. It says its version
// as the toy binary does, and which runtime ran it and how often.
import fs from "node:fs";
const { version } = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8"));
console.log(`toy-subset js: version=${version} runtime=${typeof Bun === "undefined" ? "node" : "bun"} main=${import.meta.main ?? "unknown"} args=${JSON.stringify(process.argv.slice(2))}`);
