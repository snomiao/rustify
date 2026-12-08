#!/usr/bin/env bun
// Stands for JavaScript a hybrid package still ships as TypeScript, which
// `toy ts` hands back to. node does not run TypeScript from inside
// node_modules, so without bun the hand-back says that bun is needed.
const words: string[] = process.argv.slice(2);
console.log("ts cli:", words.join(" "));
