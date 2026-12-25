# wtx

snomiao/wtx PR #5, read at `afc9af6`.

wtx (`@snomiao/wtx`, command `wtx`) is a terminal server: one bun process
with `Bun.serve` on 127.0.0.1:3004 by default, a small HTTP API and
WebSockets, one PTY (bun-pty) per session, and a 1 MB buffer of each
session's output.

## State (wtx 0.4.0, 2026-12-12)

`bun i -g @snomiao/wtx` gives the Rust server on Linux and macOS, x64 and
arm64 (snomiao/wtx#10, released as 0.4.0). Windows still hands every
invocation back to `wtx.mjs` (ConPTY is not ported). On the four native
platforms the binary also hands back, before it prints or listens, every
start-up it does not reproduce exactly: `--help`, `--version`, bun's own
variables, `.env` files, `bunfig.toml`, colour variables, hosts other than a
plain IPv4 address, and similar. `rs/parity.gen.mjs` gives each reason.

- **Parity:** 234 cases, all the same on linux-x64, linux-arm64,
  darwin-arm64 and darwin-x64 (144 answered by the binary, 90 handed back);
  163 on win32-x64, all handed back. `rs/parity/limits.mjs` adds 10
  resource checks (sessions freed, clients that stop reading, idle
  connections, the 128 MiB body cap, large JSON, running out of
  descriptors) on the four native platforms.
- **Review:** three independent reviews before the merge. The first found
  resource regressions the parity cases could not see (unbounded output
  buffers, sessions never freed, no cap on chunked bodies, quadratic JSON
  parsing); all were fixed and are now in `limits.mjs`.
- **Differences from bun, on purpose:** out of descriptors, the binary
  waits 20 ms between accepts where bun spins; `Number()` of arrays nested
  about 4,250 deep follows two measured limits, since bun's depends on the
  stack in use.
- **Ledger:** [parity/wtx.toml](../parity/wtx.toml), reconciled at 0.4.0.
- **0.3.5** (snomiao/wtx#8) fixed the TypeScript faults listed under "For
  the owner" below, before the port copied them.

## History before 0.4.0

- **Native:** nothing yet. Every invocation goes back to `wtx.mjs` before
  anything is printed or changed, on every system. A server can't hand a
  request back once it listens, so a native server has to answer every
  request exactly before any of it ships.
- **The hand-back:** rustify's JS fallback v6, the template at f5876ba, with
  `WTX_PACKAGE_ROOT` as the root variable.
  - **Linux and macOS:** `wtx.mjs` is started by its `#!/usr/bin/env bun`
    line, as the system starts it. With no bun, `env` reports it and exits
    127, as the published `wtx.mjs` does.
  - **Windows:** only bun is used, as npm's shim does, and npm's `bun.cmd` is
    found. With no bun, the binary names it and exits 1.
- **Rust modules the binary doesn't use yet:** the server's handlers as a
  state machine, and the terminal summary.
  - `cargo test` replays 200 generated scenarios (about 2,700 events)
    against what `src/server.ts` itself answered under bun.
  - `rs/parity/record.ts` records those answers, and `--check` notices when
    bun changes them.
- **Proof:**
  - **Parity cases:** 197, each starting the server and driving it over
    HTTP and WebSocket. 94 came from an independent verifier.
  - **Linux x64 (bun 1.4.0):** all 197 the same.
  - **macOS arm64 (bun 1.4.4):** 192 run.
  - **Windows x64 (bun 1.4.2):** 129 run; the other 68 are skipped, with
    reasons.
  - **The launcher's runs:** real bun, npm and pnpm installs. Their first
    run and second run are compared with `wtx.mjs` run directly: 39 of 39 on
    Linux and macOS, 37 of 37 on Windows, with rustify's launcher at d9f603c.
  - **CI at `afc9af6` (bun 1.4.5):** every job passes, on all three systems.
    The first CI runs on Windows had found two races in how the cases drive
    the server, and a preload quirk of bun 1.4.5. The cases now wait for the
    same state on both sides (see the ledger).
- **Ledger:** 29 features, all `missing`.

## What the port found in rustify's launcher

All are fixed in rustify's templates. The causes were there, not in wtx:

- **Launcher v2 passed bun's `process.env` on, with the working directory's
  `.env` files in it.** On a first run after an install, `TERMINAL_ACCESS_KEY`
  and every secret in `.env` reached every terminal session. For a while the
  binary refused such runs. Launcher v3 (#54) starts the binary with the
  environment the command was started with, and the refusal is gone.
- **The first cut of v3 still fell back to `process.env`** after a preload
  had deleted a variable, and under `env -i`. Fixed in #55.
- **A `process.env` that throws when asked** made the launcher fall back to
  it. Fixed in #56.
- **A preload that deletes `process.versions.bun`** did the same. Fixed in
  #57.
- **pnpm installs broke from their second run.** pnpm's command is a script
  that runs `bun` on the launcher, which the first run had replaced with the
  binary. Fixed in #57.

What still differs on a run through the launcher is in the entry "the first
run after an npm install" of [the ledger](../parity/wtx.toml), and in
[npm-distribution.md](npm-distribution.md).

## For the owner

Found in the TypeScript; all fixed in 0.3.5 (snomiao/wtx#8):

- **Security:** the allow-list that keeps secrets out of sessions has no
  effect on the server's own environment. bun-pty 0.4.8 starts each program
  with the environment wtx was started with and adds the allowed names on
  top, so `TERMINAL_ACCESS_KEY` reaches every shell.
- **A WebSocket to `?cwd=<dir>&cols=abc` ends the whole server.** Anyone who
  can reach the port can do it.
- **A session's first output is sometimes lost.** What a program writes in
  its first moments sometimes never arrives (bun-pty): about 4 in 700 runs.
- **Small things:**
  - a session that had already ended reports its end twice when it is
    deleted;
  - `wtx --help` and `--version` start the server;
  - the start-up line prints the parsed port, not the one bound.
