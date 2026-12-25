#!/usr/bin/env node
// rustify await-registry v1 — zero dependencies, runs on node or bun.
//
// Waits until a registry serves every package of a packed release (the
// directory pack.mjs wrote): the platform builds and the package users
// install. Served means listed, and its tarball answered.
//
// npm scans a version when it is published and lists it only afterwards:
// "typically around five minutes", "up to 15 minutes or more" (GitHub
// changelog 2026-07-28, "npm publish-time malware scanning and dual-use
// metadata"). `npm publish` has long returned by then, so an install test that
// starts right after it fails on a version that is merely not listed yet.
// Measured on these projects' releases: 2 to 11 minutes.
//
// Listed is not yet served. onenote-cli 0.2.1, 2026-12-05: the registry
// listed the linux-x64 build at 12:09:36Z and the package itself at
// 12:10:16Z, and at 12:13:08Z the build's tarball still answered 404. In
// those minutes `bun add` failed and `npm install` left the build out without
// a word, so the installed command had no binary. That is why pack.mjs waits
// here between the platform builds and the package users install.
//
//   await-registry.mjs --dist npm-dist [--registry <url>] [--timeout <seconds>]
//                      [--interval <seconds>] [--only platforms|main]
//
// Exit code 0: every version is served. 1: the time is up; what is missing is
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

// Where a version's tarball is: where the registry's own answer says, else
// where npm keeps it by convention.
export function tarballUrl(registry, name, version, manifest) {
  if (typeof manifest?.dist?.tarball === "string" && manifest.dist.tarball) return manifest.dist.tarball;
  const base = name.slice(name.indexOf("/") + 1);
  return `${packumentUrl(registry, name)}/-/${base}-${version}.tgz`;
}

// Whether the registry serves a tarball: it answers 200 or 206 and the first
// byte of the file arrives. One byte is asked for; a registry that knows no
// ranges sends the file, which is as good an answer. The headers alone are
// not the file: an answer that stalls after them, ends empty or breaks off
// is not served. `limitMs` bounds the whole request, the body included.
export async function tarballServed(url, fetchImpl = fetch, limitMs = 60_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limitMs);
  let reader;
  try {
    const answer = await fetchImpl(url, { headers: { range: "bytes=0-0" }, signal: controller.signal });
    reader = answer.body?.getReader?.();
    if (answer.status !== 200 && answer.status !== 206) return false;
    if (!reader) return false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return false;
      if (value?.byteLength > 0) return true;
    }
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    try {
      await reader?.cancel();
    } catch {}
  }
}

// What installs ask for: the abbreviated packument. Anything but a readable
// answer counts as "not listed yet"; the caller asks again.
async function fetchPackument(url, fetchImpl, limitMs) {
  try {
    const answer = await fetchImpl(url, {
      headers: { accept: "application/vnd.npm.install-v1+json, application/json;q=0.8" },
      signal: AbortSignal.timeout(limitMs),
    });
    if (!answer.ok) return null;
    return await answer.json();
  } catch {
    return null;
  }
}

// Resolves to { ok, waitedMs, missing } once every version in `wanted` is
// served (listed, and its tarball answered; with `tarballs: false`, listed)
// or `timeoutMs` has passed. `missing` is in the order of `wanted`. `log`
// gets one line whenever what is missing changes. A tarball that answered
// once is not asked for again. Each request may take what is left of the time,
// at most 30 or 60 seconds and at least one, so a registry that accepts
// connections and never answers does not hold a round far beyond the limit.
export async function awaitRegistry({
  wanted,
  registry = DEFAULT_REGISTRY,
  timeoutMs = DEFAULT_TIMEOUT_S * 1000,
  intervalMs = DEFAULT_INTERVAL_S * 1000,
  tarballs = true,
  log = () => {},
  fetchImpl = fetch,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const names = [...new Set(wanted.map((w) => w.name))];
  const label = (w) => `${w.name}@${w.version}`;
  const served = new Set();
  const started = now();
  let said = null;
  const limit = (most) => Math.min(most, Math.max(1000, timeoutMs - (now() - started)));
  for (;;) {
    const packuments = {};
    for (const name of names) packuments[name] = await fetchPackument(packumentUrl(registry, name), fetchImpl, limit(30_000));
    const unlisted = new Set(missingFrom(wanted, packuments));
    const unserved = new Set();
    if (tarballs) {
      for (const w of wanted) {
        if (unlisted.has(w) || served.has(label(w))) continue;
        const url = tarballUrl(registry, w.name, w.version, packuments[w.name].versions[w.version]);
        if (await tarballServed(url, fetchImpl, limit(60_000))) served.add(label(w));
        else unserved.add(w);
      }
    }
    const missing = wanted.filter((w) => unlisted.has(w) || unserved.has(w));
    const waitedMs = now() - started;
    if (!missing.length) return { ok: true, waitedMs, missing };
    const parts = [];
    if (unlisted.size) parts.push(`not listed: ${wanted.filter((w) => unlisted.has(w)).map(label).join(", ")}`);
    if (unserved.size) parts.push(`listed, but the tarball is not served: ${wanted.filter((w) => unserved.has(w)).map(label).join(", ")}`);
    const text = parts.join("; ");
    if (text !== said) {
      log(`not on the registry yet after ${Math.round(waitedMs / 1000)}s. ${text}`);
      said = text;
    }
    if (waitedMs >= timeoutMs) return { ok: false, waitedMs, missing };
    await sleep(Math.min(intervalMs, Math.max(0, timeoutMs - waitedMs)));
  }
}

// "toy@1.2.3 and its 6 platform builds", or only the builds, in words.
export function describe(main, builds, onlyBuilds = false) {
  const count = `${builds} platform build${builds === 1 ? "" : "s"}`;
  if (onlyBuilds) return `the ${count} of ${main.name}@${main.version}`;
  return `${main.name}@${main.version}${builds ? ` and its ${count}` : ""}`;
}

function parseArgs(argv) {
  const opts = { registry: DEFAULT_REGISTRY, timeout: DEFAULT_TIMEOUT_S, interval: DEFAULT_INTERVAL_S };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const key = arg.startsWith("--") ? (eq === -1 ? arg.slice(2) : arg.slice(2, eq)) : null;
    if (!key || !["dist", "registry", "timeout", "interval", "only"].includes(key)) throw new Error(`unknown argument ${arg}`);
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined || value === "") throw new Error(`--${key} needs a value`);
    opts[key] = value;
  }
  if (!opts.dist) throw new Error("--dist <directory of the packed release> is required");
  if (opts.only !== undefined && !["platforms", "main"].includes(opts.only)) throw new Error("--only takes platforms or main");
  for (const key of ["timeout", "interval"]) {
    const seconds = Number(opts[key]);
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error(`--${key} takes a number of seconds`);
    opts[key] = seconds;
  }
  return opts;
}

async function main() {
  let opts;
  let all;
  try {
    opts = parseArgs(process.argv.slice(2));
    all = packedVersions(path.resolve(opts.dist));
  } catch (err) {
    console.error(`await-registry: ${err.message}`);
    process.exit(2);
  }
  // pack.mjs writes the package users install last.
  const main = all[all.length - 1];
  const builds = all.slice(0, -1);
  const wanted = opts.only === "platforms" ? builds : opts.only === "main" ? [main] : all;
  const what = describe(main, opts.only === "main" ? 0 : builds.length, opts.only === "platforms");
  if (!wanted.length) {
    console.log(`${what}: nothing to wait for`);
    return;
  }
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
