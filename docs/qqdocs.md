# qqdocs

snomiao/qqdocs PR #2 (the crate and the pipeline), PR #3 (the ported
commands) and PR #9 (terminals, zones, projects), read at `ddb765a`.

qqdocs is a CLI for Tencent Docs: about 2,300 lines of TypeScript, a yargs
CLI that talks to one MCP endpoint over HTTPS and keeps a call counter and a
document cache under `~/.qqdocs`.

## State

- **Released natively: 1.26.1, 2026-12-05** (snomiao/qqdocs PR #5, run
  47524387163, first attempt). `bun add -g qqdocs` gives the binary on all six
  platforms; the install test against npm passed on each. Installed by hand
  on Linux x64 with `TZ=UTC` and no terminal: `qqdocs usage` takes 14 ms and
  is answered by the binary; `--help` is handed back and works.
- Native: every command that only reads — `tools`, `ls`, `search`, `read`,
  `info`, `usage`, `usage calibrate`, `perm get`, `space list`, `space ls`,
  `canvas read`, `canvas find`, `sync`, and `raw` for the tools the
  TypeScript itself reads with.
- **Since 1.28.0 (snomiao/qqdocs PR #9, merged as `ddb765a`, release run
  49054593882, 2026-12-13) on a person's own Linux or Mac too.** The install
  test against npm passed on all six platforms. Until 1.27.1 the binary answered only with no terminal, in
  UTC and outside any JavaScript project. Now:
  - on a terminal it prints what the TypeScript prints there: OSC 8 links,
    dimmed text, coloured usage bars, and the `ls` list from the last sync
    redrawn with the fresh one;
  - in any zone by its exact name, from `TZ` or the system's own (where
    `/etc/localtime` leads, as ICU reads it), with the zone data compiled
    in and compared with bun's for all 598 zones; where the two differ (16
    stretches, such as America/Vancouver since November 2026) the hour
    around midnight goes back;
  - in a directory whose `package.json`, `tsconfig.json` and `jsconfig.json`
    (there and above) bun reads without a warning, as bun 1.4.5's resolver
    decides (4000 generated files run under bun in cargo test).
  Windows still gets the JavaScript for every command.
- Measured by hand on a terminal, `TZ=Asia/Tokyo`, Linux x64: `qqdocs usage`
  takes 2.5 ms from the binary and 128.6 ms from the TypeScript (median of
  30); 1.27.1 handed that back, 129.1 ms.
- A known timing difference, for the owner: on a terminal the binary asks
  the service first and prints the `ls` list at once, where the TypeScript
  prints the cached rows before it asks. The bytes and the final screen are
  the same.
- The parity job runs on Linux x64, macOS arm64 and Windows x64. Linux x64
  and macOS arm64, each: 1619 cases the same (931 through pipes, 664 on a
  terminal, and the 3 cases without TZ in eight system zones); 614, 652 and
  24 of them answered by the binary. Windows x64: 924 the same, all handed
  back, 7 skipped. cargo test: 51, 13 and 4 (Windows 50 and 3).
- Proof: every request goes to a stand-in server on 127.0.0.1 that records
  it; the real service was never contacted.
- After the port an independent verifier added 304 cases and fuzzed the
  argument gate against the project's own yargs chain (about 220,000 command
  lines). It found five differences: the word `help` as an argument, numbers
  that round two ways, unparsable project files above the current directory,
  zone data, and requests repeated after a hand-back. Two were made to behave
  the same, three were handed back; PR #9 replaced two of those hand-backs
  (project files, zones) by rules proven against bun.
- Ledger: 54 features, 25 verified, 2 ported, 2 partial, 25 missing (was 51:
  20 verified, 1 ported, 2 partial, 28 missing).

## Why the commands that write stay JavaScript

Without a `.fail()` handler, yargs answers every error a command throws with
the command's whole help followed by bun's error report and stack trace. That
cannot be reproduced, and a write cannot be handed back after its request was
sent. A one-line error handler in the TypeScript would unlock them.

## For the owner

- `QQDOCS_PARITY_MCP_URL` is compiled into the release binary so that the
  parity cases run against the binary that ships. It accepts only
  `http://127.0.0.1:<port>/…`; when set, native commands send the real token
  in clear text to that port. Bless it or have it removed.
- The binary's request headers differ (`User-Agent: qqdocs/<version>`, fewer
  encodings); method, address, `Authorization` and body are the same.
- `ls` on a terminal prints at once after its request (see State): keep it,
  or have the binary print the cached rows first, which means it can no
  longer hand a failed request back.
- A new bun (its ICU) or jiff-tzdb changes where the zone data differs: the
  cargo test fails and names the stretches, and on a Mac a new ICU data
  edition goes back until it is added to `MACOS_EDITIONS_COMPARED`.
- Defects found in the TypeScript and copied: a 2-second wait on the very
  first call; counts lost when parallel calls fail or with about 1,000 calls
  at once; `qqdocs search help` prints help; any argument `usage` silences the
  quota warning. The full list is in PR #3.
