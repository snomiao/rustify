// Unit tests for templates/npm/await-registry.mjs, waiting until a registry
// serves every package of a packed release, and for the use pack.mjs makes of
// it: the package users install is published only once the platform builds
// can be downloaded.
//
// The clock and the registry are stand-ins, so the half hour the script may
// wait takes no time here. The later tests start the scripts themselves
// against a small server on this machine.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { awaitRegistry, describe, missingFrom, packedVersions, packumentUrl, tarballServed, tarballUrl } from "../../templates/npm/await-registry.mjs";

const SCRIPT = fileURLToPath(new URL("../../templates/npm/await-registry.mjs", import.meta.url));
const PACK = fileURLToPath(new URL("../../templates/npm/pack.mjs", import.meta.url));

// A packed release as pack.mjs leaves it: publish.json and one directory per
// package, the platform builds first and the main package last.
function packedRelease(name = "toy", version = "1.2.3", platforms = ["linux-x64", "win32-x64"]) {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-await-"));
  const publish = [];
  for (const key of platforms) {
    fs.mkdirSync(path.join(dist, key));
    fs.writeFileSync(path.join(dist, key, "package.json"), JSON.stringify({ name, version: `${version}-${key}` }));
    publish.push({ dir: key, tag: key });
  }
  fs.mkdirSync(path.join(dist, "main"));
  fs.writeFileSync(path.join(dist, "main", "package.json"), JSON.stringify({ name, version }));
  publish.push({ dir: "main", tag: "latest" });
  fs.writeFileSync(path.join(dist, "publish.json"), JSON.stringify({ name, version, publish }));
  return dist;
}

const WANTED = [
  { name: "toy", version: "1.2.3-linux-x64" },
  { name: "toy", version: "1.2.3-win32-x64" },
  { name: "toy", version: "1.2.3" },
];

// A clock that only moves when the code under test sleeps, and a registry
// that lists each version from the moment `listedAt` names (in ms) and
// answers for its tarball from the moment `servedAt` names (unless said, the
// same moment).
function standIn(listedAt, { servedAt = listedAt, failUntil = 0 } = {}) {
  let clock = 0;
  const asked = [];
  return {
    asked,
    // Named so that spreading this object into awaitRegistry's options sets
    // none of them but fetchImpl, now and sleep.
    askedPackuments: () => asked.filter((a) => !a.url.includes("/-/")).length,
    askedTarballs: () => asked.filter((a) => a.url.includes("/-/")).map((a) => a.url.replace(/^.*\/toy-/, "").replace(/\.tgz$/, "")),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetchImpl: async (url) => {
      asked.push({ url, at: clock });
      if (clock < failUntil) throw new Error("connection reset");
      const tarball = /\/-\/toy-(.+)\.tgz$/.exec(url);
      if (tarball) {
        const served = servedAt[tarball[1]] !== undefined && servedAt[tarball[1]] <= clock;
        return served ? new Response("x", { status: 206 }) : new Response("", { status: 404 });
      }
      const listed = Object.entries(listedAt).filter(([, at]) => at <= clock);
      if (!listed.length) return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
      const versions = Object.fromEntries(listed.map(([v]) => [v, { dist: { tarball: `http://registry.test/toy/-/toy-${v}.tgz` } }]));
      return { ok: true, status: 200, json: async () => ({ name: "toy", versions }) };
    },
  };
}

test("the packed versions are read in publishing order, the package users install last", () => {
  const dist = packedRelease();
  try {
    assert.deepEqual(packedVersions(dist), WANTED);
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("a scoped name keeps its @ and has its slash encoded", () => {
  assert.equal(packumentUrl("https://registry.npmjs.org/", "@scope/toy"), "https://registry.npmjs.org/@scope%2Ftoy");
  assert.equal(packumentUrl("http://127.0.0.1:4873", "toy"), "http://127.0.0.1:4873/toy");
});

test("a tarball is where the registry says, else where npm keeps it", () => {
  assert.equal(tarballUrl("https://registry.npmjs.org", "toy", "1.2.3", { dist: { tarball: "https://cdn.test/t.tgz" } }), "https://cdn.test/t.tgz");
  assert.equal(tarballUrl("https://registry.npmjs.org/", "toy", "1.2.3-linux-x64", {}), "https://registry.npmjs.org/toy/-/toy-1.2.3-linux-x64.tgz");
  assert.equal(tarballUrl("https://registry.npmjs.org", "@scope/toy", "1.2.3", undefined), "https://registry.npmjs.org/@scope%2Ftoy/-/toy-1.2.3.tgz");
});

test("what is not listed: versions the answer lacks, and every version of a package with no answer", () => {
  const wanted = [
    { name: "toy", version: "1.2.3-linux-x64" },
    { name: "toy", version: "1.2.3" },
    { name: "other", version: "2.0.0" },
  ];
  assert.deepEqual(missingFrom(wanted, { toy: { versions: { "1.2.3-linux-x64": {} } }, other: null }), [
    { name: "toy", version: "1.2.3" },
    { name: "other", version: "2.0.0" },
  ]);
  assert.deepEqual(missingFrom(wanted, { toy: { versions: { "1.2.3-linux-x64": {}, "1.2.3": {} } }, other: { versions: { "2.0.0": {} } } }), []);
  // A version is a key of `versions`, never an inherited name.
  assert.deepEqual(missingFrom([{ name: "toy", version: "constructor" }], { toy: { versions: {} } }), [{ name: "toy", version: "constructor" }]);
});

test("in words: the release, or only its builds", () => {
  assert.equal(describe({ name: "toy", version: "1.2.3" }, 6), "toy@1.2.3 and its 6 platform builds");
  assert.equal(describe({ name: "toy", version: "1.2.3" }, 1), "toy@1.2.3 and its 1 platform build");
  assert.equal(describe({ name: "toy", version: "1.2.3" }, 0), "toy@1.2.3");
  assert.equal(describe({ name: "toy", version: "1.2.3" }, 6, true), "the 6 platform builds of toy@1.2.3");
});

test("already served: no waiting, one request for the package and one per tarball", async () => {
  const registry = standIn({ "1.2.3-linux-x64": 0, "1.2.3-win32-x64": 0, "1.2.3": 0 });
  const lines = [];
  const result = await awaitRegistry({ wanted: WANTED, registry: "http://registry.test", log: (l) => lines.push(l), ...registry });
  assert.deepEqual(result, { ok: true, waitedMs: 0, missing: [] });
  assert.deepEqual(
    registry.asked.map((a) => a.url),
    ["http://registry.test/toy", "http://registry.test/toy/-/toy-1.2.3-linux-x64.tgz", "http://registry.test/toy/-/toy-1.2.3-win32-x64.tgz", "http://registry.test/toy/-/toy-1.2.3.tgz"],
  );
  assert.deepEqual(lines, []);
});

test("versions listed minutes apart, as npm lists them after its scan: waits for the last", async () => {
  const registry = standIn({ "1.2.3-linux-x64": 13_000, "1.2.3-win32-x64": 143_000, "1.2.3": 149_000 });
  const lines = [];
  const result = await awaitRegistry({ wanted: WANTED, registry: "http://registry.test", log: (l) => lines.push(l), ...registry });
  assert.deepEqual(result, { ok: true, waitedMs: 150_000, missing: [] });
  // One line per change of what is missing, not one per request: sixteen
  // requests for the package (every 10 s from 0 s to 150 s), two lines.
  assert.deepEqual(lines, [
    "not on the registry yet after 0s. not listed: toy@1.2.3-linux-x64, toy@1.2.3-win32-x64, toy@1.2.3",
    "not on the registry yet after 20s. not listed: toy@1.2.3-win32-x64, toy@1.2.3",
  ]);
  assert.equal(registry.askedPackuments(), 16);
  // A tarball that answered once is not asked for again.
  assert.deepEqual(registry.askedTarballs(), ["1.2.3-linux-x64", "1.2.3-win32-x64", "1.2.3"]);
});

test("listed is not served: a build whose tarball still answers 404 is waited for", async () => {
  // onenote-cli 0.2.1: the package and its linux-x64 build were listed while
  // the build's tarball answered 404 for at least three more minutes.
  const registry = standIn(
    { "1.2.3-linux-x64": 0, "1.2.3-win32-x64": 0, "1.2.3": 40_000 },
    { servedAt: { "1.2.3-linux-x64": 200_000, "1.2.3-win32-x64": 0, "1.2.3": 40_000 } },
  );
  const lines = [];
  const result = await awaitRegistry({ wanted: WANTED, registry: "http://registry.test", log: (l) => lines.push(l), ...registry });
  assert.deepEqual(result, { ok: true, waitedMs: 200_000, missing: [] });
  assert.deepEqual(lines, [
    "not on the registry yet after 0s. not listed: toy@1.2.3; listed, but the tarball is not served: toy@1.2.3-linux-x64",
    "not on the registry yet after 40s. listed, but the tarball is not served: toy@1.2.3-linux-x64",
  ]);
  // The build's tarball was asked for at every turn until it answered; the
  // other two once each.
  const tarballs = registry.askedTarballs();
  assert.equal(tarballs.filter((v) => v === "1.2.3-linux-x64").length, 21);
  assert.equal(tarballs.filter((v) => v === "1.2.3-win32-x64").length, 1);
  assert.equal(tarballs.filter((v) => v === "1.2.3").length, 1);
});

// The headers are not the file. Each of these answers 206 (or 200) at once;
// only the one that sends a byte is served.
async function withTarballServer(handler, body) {
  const sockets = new Set();
  const server = http.createServer(handler);
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await body(`http://127.0.0.1:${server.address().port}/toy/-/toy-1.2.3.tgz`);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("a tarball is served when its first byte arrives: 206 for the one byte asked for, or 200 with the file", async () => {
  await withTarballServer(
    (req, res) => {
      res.writeHead(206, { "content-range": "bytes 0-0/100", "content-length": "1" });
      res.end("x");
    },
    async (url) => assert.equal(await tarballServed(url), true),
  );
  await withTarballServer(
    (req, res) => {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end("the whole file");
    },
    async (url) => assert.equal(await tarballServed(url), true),
  );
});

test("headers without the byte are not a served tarball: a stall is waited out to the limit", async () => {
  await withTarballServer(
    (req, res) => {
      res.writeHead(206, { "content-range": "bytes 0-0/100", "content-length": "1" });
      res.flushHeaders();
    },
    async (url) => {
      const started = Date.now();
      assert.equal(await tarballServed(url, fetch, 300), false);
      const took = Date.now() - started;
      assert.ok(took >= 250 && took < 5000, `took ${took} ms`);
    },
  );
});

test("an answer that ends empty, breaks off, or is not 200 or 206 is not a served tarball", async () => {
  for (const status of [200, 206]) {
    await withTarballServer(
      (req, res) => {
        res.writeHead(status, { "content-length": "0" });
        res.end();
      },
      async (url) => assert.equal(await tarballServed(url), false, `empty ${status}`),
    );
  }
  await withTarballServer(
    (req, res) => {
      res.writeHead(206, { "content-range": "bytes 0-0/100", "content-length": "1" });
      res.flushHeaders();
      setTimeout(() => res.destroy(), 50);
    },
    async (url) => assert.equal(await tarballServed(url), false, "cut before the byte"),
  );
  await withTarballServer(
    (req, res) => {
      res.writeHead(404);
      res.end("not found");
    },
    async (url) => assert.equal(await tarballServed(url), false, "404 with a body"),
  );
  assert.equal(await tarballServed("http://127.0.0.1:1/nothing-listens-here.tgz"), false);
});

test("with tarballs off, listed is enough", async () => {
  const registry = standIn({ "1.2.3-linux-x64": 0, "1.2.3-win32-x64": 0, "1.2.3": 0 }, { servedAt: {} });
  const result = await awaitRegistry({ wanted: WANTED, registry: "http://registry.test", tarballs: false, ...registry });
  assert.deepEqual(result, { ok: true, waitedMs: 0, missing: [] });
  assert.deepEqual(registry.askedTarballs(), []);
});

test("the slowest listing measured, eleven minutes, is inside the default wait", async () => {
  const registry = standIn({ "1.2.3": 661_000 });
  const result = await awaitRegistry({ wanted: [{ name: "toy", version: "1.2.3" }], registry: "http://registry.test", ...registry });
  assert.deepEqual(result, { ok: true, waitedMs: 670_000, missing: [] });
});

test("a registry that cannot be reached is asked again, not given up on", async () => {
  const registry = standIn({ "1.2.3": 0 }, { failUntil: 25_000 });
  const result = await awaitRegistry({ wanted: [{ name: "toy", version: "1.2.3" }], registry: "http://registry.test", ...registry });
  assert.deepEqual(result, { ok: true, waitedMs: 30_000, missing: [] });
});

test("never served: gives up when the time is up and names what is missing, in order", async () => {
  const registry = standIn({ "1.2.3-linux-x64": 0, "1.2.3-win32-x64": 0 }, { servedAt: { "1.2.3-win32-x64": 0 } });
  const result = await awaitRegistry({ wanted: WANTED, registry: "http://registry.test", timeoutMs: 1_800_000, ...registry });
  assert.equal(result.ok, false);
  assert.equal(result.waitedMs, 1_800_000);
  assert.deepEqual(result.missing, [
    { name: "toy", version: "1.2.3-linux-x64" },
    { name: "toy", version: "1.2.3" },
  ]);
  // Every 10 s for half an hour, and once more at the end.
  assert.equal(registry.askedPackuments(), 181);
});

test("a registry that accepts and never answers holds the wait no longer than its limit", { timeout: 20_000 }, async () => {
  const server = http.createServer(() => {});
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const started = Date.now();
    const result = await awaitRegistry({ wanted: WANTED, registry: `http://127.0.0.1:${server.address().port}`, timeoutMs: 1500, intervalMs: 100 });
    assert.equal(result.ok, false);
    assert.equal(result.missing.length, WANTED.length);
    assert.ok(Date.now() - started < 10_000, `took ${Date.now() - started} ms`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("a wait shorter than the interval still ends on time", async () => {
  const registry = standIn({});
  const result = await awaitRegistry({ wanted: [{ name: "toy", version: "1.2.3" }], registry: "http://registry.test", timeoutMs: 4_000, ...registry });
  assert.deepEqual([result.ok, result.waitedMs], [false, 4_000]);
});

// ── The scripts themselves, against a server on this machine ────────────────

function run(script, args, env = process.env) {
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], { timeout: 60_000, env }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

// A registry for the package `toy` that lists `listed` and answers for the
// tarballs `served(version, requestNumber)` says. `events` records, in order,
// every tarball request as "tarball <version> <status>".
async function withRegistry({ listed, served = () => true, events = [] }, body) {
  const counts = {};
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url);
    const tarball = /^\/toy\/-\/toy-(.+)\.tgz$/.exec(url);
    if (tarball) {
      counts[tarball[1]] = (counts[tarball[1]] || 0) + 1;
      const ok = served(tarball[1], counts[tarball[1]]);
      events.push(`tarball ${tarball[1]} ${ok ? 200 : 404}`);
      res.writeHead(ok ? 200 : 404, { "content-type": "application/octet-stream" });
      res.end(ok ? "tgz" : "");
      return;
    }
    if (url !== "/toy") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end('{"error":"not found"}');
      return;
    }
    const base = `http://${req.headers.host}`;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ versions: Object.fromEntries(listed.map((v) => [v, { dist: { tarball: `${base}/toy/-/toy-${v}.tgz` } }])) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await body(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const ALL = ["1.2.3-linux-x64", "1.2.3-win32-x64", "1.2.3"];

test("await-registry: exits 0 and says how long it waited once everything is served", async () => {
  const dist = packedRelease();
  try {
    await withRegistry({ listed: ALL }, async (registry) => {
      const { code, stdout } = await run(SCRIPT, ["--dist", dist, "--registry", registry]);
      assert.equal(code, 0);
      assert.equal(stdout, "toy@1.2.3 and its 2 platform builds: on the registry after 0s\n");
    });
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("await-registry: exits 1 and names the missing versions when the time is up", async () => {
  const dist = packedRelease();
  try {
    await withRegistry({ listed: ["1.2.3-linux-x64", "1.2.3-win32-x64"], served: (v) => v !== "1.2.3-win32-x64" }, async (registry) => {
      const { code, stdout, stderr } = await run(SCRIPT, ["--dist", dist, `--registry=${registry}`, "--timeout", "0"]);
      assert.equal(code, 1);
      assert.equal(stdout, "not on the registry yet after 0s. not listed: toy@1.2.3; listed, but the tarball is not served: toy@1.2.3-win32-x64\n");
      assert.equal(stderr, "toy@1.2.3 and its 2 platform builds: not all on the registry after 0s. Missing: toy@1.2.3-win32-x64, toy@1.2.3\n");
    });
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("await-registry --only: the platform builds alone, or the package alone", async () => {
  const dist = packedRelease();
  try {
    await withRegistry({ listed: ["1.2.3-linux-x64", "1.2.3-win32-x64"] }, async (registry) => {
      const builds = await run(SCRIPT, ["--dist", dist, "--registry", registry, "--only", "platforms"]);
      assert.deepEqual([builds.code, builds.stdout], [0, "the 2 platform builds of toy@1.2.3: on the registry after 0s\n"]);
      const main = await run(SCRIPT, ["--dist", dist, "--registry", registry, "--only", "main", "--timeout", "0"]);
      assert.equal(main.code, 1);
      assert.equal(main.stderr, "toy@1.2.3: not all on the registry after 0s. Missing: toy@1.2.3\n");
    });
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("await-registry: exits 2 for arguments or a release it cannot read", async () => {
  assert.equal((await run(SCRIPT, [])).code, 2);
  assert.equal((await run(SCRIPT, ["--dist"])).code, 2);
  assert.equal((await run(SCRIPT, ["--dist", "npm-dist", "--bogus", "1"])).code, 2);
  assert.equal((await run(SCRIPT, ["--dist", "npm-dist", "--timeout", "soon"])).code, 2);
  assert.equal((await run(SCRIPT, ["--dist", "npm-dist", "--only", "some"])).code, 2);
  const missing = await run(SCRIPT, ["--dist", path.join(os.tmpdir(), "rustify-await-no-such-release")]);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /^await-registry: /);
});

// pack.mjs publish, with a stand-in for npm that only records what it was
// asked to publish. A shell script, so not on Windows; the waiting itself is
// the code tested above on every system.
const unix = process.platform !== "win32";

function standInNpm(events) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "rustify-npm-"));
  const log = path.join(bin, "published.log");
  fs.writeFileSync(log, "");
  fs.writeFileSync(
    path.join(bin, "npm"),
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 11.0.0; exit 0; fi\nif [ "$1" = "publish" ]; then printf '%s\\n' "$(basename "$2")" >> "${log}"; exit 0; fi\nexit 1\n`,
    { mode: 0o755 },
  );
  return {
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    published: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean),
    // What was published by the time the registry was asked: read on a request.
    mark: () => events.push(`published ${fs.readFileSync(log, "utf8").split("\n").filter(Boolean).join(",") || "nothing"}`),
    remove: () => fs.rmSync(bin, { recursive: true, force: true }),
  };
}

test("publish: the package users install goes out only once every build's tarball is served", { skip: !unix }, async () => {
  const dist = packedRelease();
  const events = [];
  const npm = standInNpm(events);
  try {
    // The linux-x64 tarball answers 404 twice before it is served.
    await withRegistry({ listed: ALL, served: (v, n) => v !== "1.2.3-linux-x64" || n > 2, events }, async (registry) => {
      const { code, stdout } = await run(PACK, ["publish", "--out", dist, "--registry", registry, "--await-interval", "0.05"], npm.env);
      assert.equal(code, 0, stdout);
      assert.deepEqual(npm.published(), ["linux-x64", "win32-x64", "main"]);
      assert.match(stdout, /published toy@1\.2\.3-linux-x64 \(linux-x64\)\npublished toy@1\.2\.3-win32-x64 \(win32-x64\)\n/);
      assert.match(stdout, /not on the registry yet after 0s\. listed, but the tarball is not served: toy@1\.2\.3-linux-x64\n/);
      assert.match(stdout, /the 2 platform builds of toy@1\.2\.3: on the registry after \d+s\npublished toy@1\.2\.3 \(latest\)\n$/);
      // The registry was asked three times for the build that was late, and
      // only for the builds: the package itself is not waited for here.
      assert.deepEqual(events, ["tarball 1.2.3-linux-x64 404", "tarball 1.2.3-win32-x64 200", "tarball 1.2.3-linux-x64 404", "tarball 1.2.3-linux-x64 200"]);
    });
  } finally {
    npm.remove();
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("publish: when a build is never served, the package users install is not published", { skip: !unix }, async () => {
  const dist = packedRelease();
  const npm = standInNpm([]);
  try {
    await withRegistry({ listed: ALL, served: (v) => v !== "1.2.3-win32-x64" }, async (registry) => {
      const { code, stderr } = await run(PACK, ["publish", "--out", dist, "--registry", registry, "--await-platforms", "0.3", "--await-interval", "0.05"], npm.env);
      assert.equal(code, 1);
      assert.deepEqual(npm.published(), ["linux-x64", "win32-x64"]);
      assert.match(stderr, /the 2 platform builds of toy@1\.2\.3: not all on the registry after \d+s\. Missing: toy@1\.2\.3-win32-x64\nnot published: toy@1\.2\.3\. Run publish again; what is published is skipped\.\n/);
    });
  } finally {
    npm.remove();
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("publish: --await-platforms 0 and --dry-run do not wait", { skip: !unix }, async () => {
  const dist = packedRelease();
  const events = [];
  const npm = standInNpm(events);
  try {
    await withRegistry({ listed: [], served: () => false, events }, async (registry) => {
      const off = await run(PACK, ["publish", "--out", dist, "--registry", registry, "--await-platforms", "0"], npm.env);
      assert.equal(off.code, 0, off.stderr);
      assert.deepEqual(npm.published(), ["linux-x64", "win32-x64", "main"]);
      const dry = await run(PACK, ["publish", "--out", dist, "--registry", registry, "--dry-run"], npm.env);
      assert.equal(dry.code, 0, dry.stderr);
      assert.deepEqual(events, []);
    });
  } finally {
    npm.remove();
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("publish: a reader that goes away after the first line does not stop the release half way", { skip: !unix }, async () => {
  const dist = packedRelease();
  const npm = standInNpm([]);
  try {
    // The linux-x64 tarball answers 404 three times, so the wait prints while
    // nobody reads any more (as under `publish | grep -q "already published"`).
    await withRegistry({ listed: ALL, served: (v, n) => v !== "1.2.3-linux-x64" || n > 3 }, async (registry) => {
      const child = spawn(process.execPath, [PACK, "publish", "--out", dist, "--registry", registry, "--await-interval", "0.05"], {
        env: npm.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.stdout.once("data", () => child.stdout.destroy());
      const code = await new Promise((resolve) => child.on("exit", resolve));
      assert.equal(code, 0, stderr);
      assert.deepEqual(npm.published(), ["linux-x64", "win32-x64", "main"]);
    });
  } finally {
    npm.remove();
    fs.rmSync(dist, { recursive: true, force: true });
  }
});
