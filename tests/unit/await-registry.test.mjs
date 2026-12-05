// Unit tests for templates/npm/await-registry.mjs: waiting until a registry
// lists every package of a packed release.
//
// The clock and the registry are stand-ins, so the half hour the script may
// wait takes no time here. The last tests start the script itself against a
// small server on this machine.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { awaitRegistry, missingFrom, packedVersions, packumentUrl } from "../../templates/npm/await-registry.mjs";

const SCRIPT = fileURLToPath(new URL("../../templates/npm/await-registry.mjs", import.meta.url));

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

// A clock that only moves when the code under test sleeps, and a registry
// that lists each version from the moment `listedAt` names (in ms).
function standIn(listedAt, { failUntil = 0, name = "toy" } = {}) {
  let clock = 0;
  const asked = [];
  return {
    asked,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    fetchImpl: async (url) => {
      asked.push({ url, at: clock });
      if (clock < failUntil) throw new Error("connection reset");
      const versions = Object.fromEntries(Object.entries(listedAt).filter(([, at]) => at <= clock).map(([v]) => [v, {}]));
      if (!Object.keys(versions).length) return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
      return { ok: true, status: 200, json: async () => ({ name, versions }) };
    },
  };
}

test("the packed versions are read in publishing order, the package users install last", () => {
  const dist = packedRelease();
  try {
    assert.deepEqual(packedVersions(dist), [
      { name: "toy", version: "1.2.3-linux-x64" },
      { name: "toy", version: "1.2.3-win32-x64" },
      { name: "toy", version: "1.2.3" },
    ]);
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("a scoped name keeps its @ and has its slash encoded", () => {
  assert.equal(packumentUrl("https://registry.npmjs.org/", "@scope/toy"), "https://registry.npmjs.org/@scope%2Ftoy");
  assert.equal(packumentUrl("http://127.0.0.1:4873", "toy"), "http://127.0.0.1:4873/toy");
});

test("what is missing: versions the answer does not list, and every version of a package with no answer", () => {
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

test("already listed: no waiting, one request per package name", async () => {
  const registry = standIn({ "1.2.3-linux-x64": 0, "1.2.3-win32-x64": 0, "1.2.3": 0 });
  const wanted = [
    { name: "toy", version: "1.2.3-linux-x64" },
    { name: "toy", version: "1.2.3-win32-x64" },
    { name: "toy", version: "1.2.3" },
  ];
  const lines = [];
  const result = await awaitRegistry({ wanted, registry: "http://registry.test", log: (l) => lines.push(l), ...registry });
  assert.deepEqual(result, { ok: true, waitedMs: 0, missing: [] });
  assert.deepEqual(registry.asked, [{ url: "http://registry.test/toy", at: 0 }]);
  assert.deepEqual(lines, []);
});

test("versions listed minutes apart, as npm lists them after its scan: waits for the last", async () => {
  // onenote-cli 0.2.1: the builds were listed 13 s to 143 s after publishing,
  // the package itself after 149 s.
  const registry = standIn({ "1.2.3-linux-x64": 13_000, "1.2.3-win32-x64": 143_000, "1.2.3": 149_000 });
  const wanted = [
    { name: "toy", version: "1.2.3-linux-x64" },
    { name: "toy", version: "1.2.3-win32-x64" },
    { name: "toy", version: "1.2.3" },
  ];
  const lines = [];
  const result = await awaitRegistry({ wanted, registry: "http://registry.test", log: (l) => lines.push(l), ...registry });
  assert.equal(result.ok, true);
  assert.equal(result.waitedMs, 150_000);
  // One line per change of what is missing, not one per request: sixteen
  // requests (every 10 s from 0 s to 150 s), two lines.
  assert.deepEqual(lines, [
    "not on the registry yet after 0s: toy@1.2.3-linux-x64, toy@1.2.3-win32-x64, toy@1.2.3",
    "not on the registry yet after 20s: toy@1.2.3-win32-x64, toy@1.2.3",
  ]);
  assert.equal(registry.asked.length, 16);
});

test("the slowest listing measured, eleven minutes, is inside the default wait", async () => {
  const registry = standIn({ "1.2.3": 661_000 });
  const result = await awaitRegistry({ wanted: [{ name: "toy", version: "1.2.3" }], registry: "http://registry.test", ...registry });
  assert.equal(result.ok, true);
  assert.equal(result.waitedMs, 670_000);
});

test("a registry that cannot be reached is asked again, not given up on", async () => {
  const registry = standIn({ "1.2.3": 0 }, { failUntil: 25_000 });
  const result = await awaitRegistry({ wanted: [{ name: "toy", version: "1.2.3" }], registry: "http://registry.test", ...registry });
  assert.deepEqual(result, { ok: true, waitedMs: 30_000, missing: [] });
});

test("never listed: gives up when the time is up and names what is missing", async () => {
  const registry = standIn({ "1.2.3-linux-x64": 0 });
  const wanted = [
    { name: "toy", version: "1.2.3-linux-x64" },
    { name: "toy", version: "1.2.3" },
  ];
  const result = await awaitRegistry({ wanted, registry: "http://registry.test", timeoutMs: 1_800_000, ...registry });
  assert.equal(result.ok, false);
  assert.equal(result.waitedMs, 1_800_000);
  assert.deepEqual(result.missing, [{ name: "toy", version: "1.2.3" }]);
  // Every 10 s for half an hour, and once more at the end.
  assert.equal(registry.asked.length, 181);
});

test("a wait shorter than the interval still ends on time", async () => {
  const registry = standIn({});
  const result = await awaitRegistry({ wanted: [{ name: "toy", version: "1.2.3" }], registry: "http://registry.test", timeoutMs: 4_000, ...registry });
  assert.deepEqual([result.ok, result.waitedMs], [false, 4_000]);
});

// The script itself, against a server on this machine.
function run(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, ...args], { timeout: 60_000 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

async function withRegistry(versionsOf, body) {
  const server = http.createServer((req, res) => {
    const versions = versionsOf(decodeURIComponent(req.url.slice(1)));
    if (!versions) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end('{"error":"not found"}');
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ versions: Object.fromEntries(versions.map((v) => [v, {}])) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await body(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("the script: exits 0 and says how long it waited once everything is listed", async () => {
  const dist = packedRelease();
  try {
    await withRegistry(
      (name) => (name === "toy" ? ["1.2.3-linux-x64", "1.2.3-win32-x64", "1.2.3"] : null),
      async (registry) => {
        const { code, stdout } = await run(["--dist", dist, "--registry", registry]);
        assert.equal(code, 0);
        assert.match(stdout, /^toy@1\.2\.3 and its 2 platform builds: on the registry after 0s\n$/);
      },
    );
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("the script: exits 1 and names the missing versions when the time is up", async () => {
  const dist = packedRelease();
  try {
    await withRegistry(
      (name) => (name === "toy" ? ["1.2.3-linux-x64"] : null),
      async (registry) => {
        const { code, stdout, stderr } = await run(["--dist", dist, `--registry=${registry}`, "--timeout", "0"]);
        assert.equal(code, 1);
        assert.match(stdout, /not on the registry yet after 0s: toy@1\.2\.3-win32-x64, toy@1\.2\.3\n/);
        assert.match(stderr, /toy@1\.2\.3 and its 2 platform builds: not all on the registry after 0s\. Missing: toy@1\.2\.3-win32-x64, toy@1\.2\.3\n/);
      },
    );
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("the script: exits 2 for arguments or a release it cannot read", async () => {
  assert.equal((await run([])).code, 2);
  assert.equal((await run(["--dist"])).code, 2);
  assert.equal((await run(["--dist", "npm-dist", "--bogus", "1"])).code, 2);
  assert.equal((await run(["--dist", "npm-dist", "--timeout", "soon"])).code, 2);
  const missing = await run(["--dist", path.join(os.tmpdir(), "rustify-await-no-such-release")]);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /^await-registry: /);
});
