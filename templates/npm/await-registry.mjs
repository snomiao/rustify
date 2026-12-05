#!/usr/bin/env node
// rustify await-registry v1 — zero dependencies, runs on node or bun.
//
// Waits until a registry lists every package of a packed release (the
// directory pack.mjs wrote): the platform builds and the package users
// install.
//
// npm scans a version when it is published and lists it only afterwards:
// "typically around five minutes", "up to 15 minutes or more" (GitHub
// changelog 2026-07-28, "npm publish-time malware scanning and dual-use
// metadata"). `npm publish` has long returned by then, so an install test that
// starts right after it fails on a version that is merely not listed yet.
// Measured on these projects' releases: 2 to 11 minutes.
//
//   await-registry.mjs --dist npm-dist [--registry <url>] [--timeout <seconds>] [--interval <seconds>]
//
// Exit code 0: every version is listed. 1: the time is up; what is missing is
// named. 2: the arguments or the packed release cannot be read.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_REGISTRY = "https://registry.npmjs.org";
export const DEFAULT_TIMEOUT_S = 30 * 60;
export const DEFAULT_INTERVAL_S = 10;

// The packages a packed release holds, as { name, version }: one per
// directory publish.json names, in the order they are published.
export function packedVersions(dist) {
  const plan = JSON.parse(fs.readFileSync(path.join(dist, "publish.json"), "utf8"));
  return plan.publish.map(({ dir }) => {
    const { name, version } = JSON.parse(fs.readFileSync(path.join(dist, dir, "package.json"), "utf8"));
    if (typeof name !== "string" || typeof version !== "string") throw new Error(`${dir}/package.json has no name or version`);
    return { name, version };
  });
}

// Where the registry answers for a package: its packument. A scoped name
// keeps its @ and has its slash encoded, as npm asks for it.
export function packumentUrl(registry, name) {
  return `${String(registry).replace(/\/+$/, "")}/${name.replace("/", "%2F")}`;
}

// The versions of `wanted` that `packuments` (name → the registry's answer, or
// null when it gave none) do not list.
export function missingFrom(wanted, packuments) {
  return wanted.filter(({ name, version }) => !Object.hasOwn(packuments[name]?.versions ?? {}, version));
}

// What installs ask for: the abbreviated packument. Anything but a readable
// answer counts as "not listed yet"; the caller asks again.
async function fetchPackument(url, fetchImpl) {
  try {
    const answer = await fetchImpl(url, {
      headers: { accept: "application/vnd.npm.install-v1+json, application/json;q=0.8" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!answer.ok) return null;
    return await answer.json();
  } catch {
    return null;
  }
}

// Resolves to { ok, waitedMs, missing } once every version in `wanted` is
// listed or `timeoutMs` has passed. `log` gets one line whenever the set of
// missing versions changes.
export async function awaitRegistry({
  wanted,
  registry = DEFAULT_REGISTRY,
  timeoutMs = DEFAULT_TIMEOUT_S * 1000,
  intervalMs = DEFAULT_INTERVAL_S * 1000,
  log = () => {},
  fetchImpl = fetch,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const names = [...new Set(wanted.map((w) => w.name))];
  const started = now();
  let said = null;
  for (;;) {
    const packuments = {};
    for (const name of names) packuments[name] = await fetchPackument(packumentUrl(registry, name), fetchImpl);
    const missing = missingFrom(wanted, packuments);
    const waitedMs = now() - started;
    if (!missing.length) return { ok: true, waitedMs, missing };
    const text = missing.map((m) => `${m.name}@${m.version}`).join(", ");
    if (text !== said) {
      log(`not on the registry yet after ${Math.round(waitedMs / 1000)}s: ${text}`);
      said = text;
    }
    if (waitedMs >= timeoutMs) return { ok: false, waitedMs, missing };
    await sleep(Math.min(intervalMs, Math.max(0, timeoutMs - waitedMs)));
  }
}

function parseArgs(argv) {
  const opts = { registry: DEFAULT_REGISTRY, timeout: DEFAULT_TIMEOUT_S, interval: DEFAULT_INTERVAL_S };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const key = arg.startsWith("--") ? (eq === -1 ? arg.slice(2) : arg.slice(2, eq)) : null;
    if (!key || !["dist", "registry", "timeout", "interval"].includes(key)) throw new Error(`unknown argument ${arg}`);
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined || value === "") throw new Error(`--${key} needs a value`);
    opts[key] = value;
  }
  if (!opts.dist) throw new Error("--dist <directory of the packed release> is required");
  for (const key of ["timeout", "interval"]) {
    const seconds = Number(opts[key]);
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error(`--${key} takes a number of seconds`);
    opts[key] = seconds;
  }
  return opts;
}

async function main() {
  let opts;
  let wanted;
  try {
    opts = parseArgs(process.argv.slice(2));
    wanted = packedVersions(path.resolve(opts.dist));
  } catch (err) {
    console.error(`await-registry: ${err.message}`);
    process.exit(2);
  }
  const main = wanted[wanted.length - 1];
  const others = wanted.length - 1;
  const what = `${main.name}@${main.version}${others ? ` and its ${others} platform build${others === 1 ? "" : "s"}` : ""}`;
  const result = await awaitRegistry({
    wanted,
    registry: opts.registry,
    timeoutMs: opts.timeout * 1000,
    intervalMs: opts.interval * 1000,
    log: (line) => console.log(line),
  });
  const seconds = Math.round(result.waitedMs / 1000);
  if (result.ok) {
    console.log(`${what}: on the registry after ${seconds}s`);
    return;
  }
  console.error(`${what}: not all on the registry after ${seconds}s. Missing: ${result.missing.map((m) => `${m.name}@${m.version}`).join(", ")}`);
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
