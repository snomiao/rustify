# qqdocs

snomiao/qqdocs PR #2 (the crate and the pipeline), PR #3 (the ported
commands), PR #9 (terminals, zones, projects) and PR #10 (the commands that
write, help, failures), read at `be654fb`.

qqdocs is a CLI for Tencent Docs: about 2,300 lines of TypeScript, a yargs
CLI that talks to one MCP endpoint over HTTPS and keeps a call counter and a
document cache under `~/.qqdocs`.

## State

- **Released natively: 1.26.1, 2026-12-05** (snomiao/qqdocs PR #5, run
  47524387163, first attempt). `bun add -g qqdocs` gives the binary on all six
  platforms; the install test against npm passed on each. Installed by hand
  on Linux x64 with `TZ=UTC` and no terminal: `qqdocs usage` takes 14 ms and
  is answered by the binary; `--help` is handed back and works.
- **Since 1.29.0 (snomiao/qqdocs PR #10, merged as `be654fb`, release run
  51733889314) every command but `open` is native on Linux and macOS**: those that
  create, change or delete (`rename`, `cp`, `create`, `flowchart`,
  `canvas edit`, `perm set`, `delete`, `import`, `space create`, `mkdir`,
  `mkdoc`, `link`, `rm`, `move`, `raw` for any tool), `--help` on every page
  but `sync`'s, `--version`, `completion` and the commonest mistakes on the
  command line. Windows still gets the JavaScript for every command.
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
- The parity job at PR #10 (final head `f2b497a`): 1,697 cases through pipes
  and 1,423 on a terminal. Linux x64: all the same, 1,373 and 1,407 answered
  by the binary. macOS arm64: 1,696 and 1,422 the same (one of each skipped),
  1,371 and 1,405 by the binary. Windows x64: 1,690 the same, all handed
  back, 7 skipped, no terminal cases.
- Proof: every request goes to a stand-in server on 127.0.0.1 that records
  it; the real service was never contacted.
- After the port an independent verifier added 304 cases and fuzzed the
  argument gate against the project's own yargs chain (about 220,000 command
  lines). It found five differences: the word `help` as an argument, numbers
  that round two ways, unparsable project files above the current directory,
  zone data, and requests repeated after a hand-back. Two were made to behave
  the same, three were handed back; PR #9 replaced two of those hand-backs
  (project files, zones) by rules proven against bun.
- Ledger: 58 features, 42 verified, 2 ported, 4 partial, 10 missing (was 54:
  25 verified, 2 ported, 2 partial, 25 missing).

## How the commands that write became native

Without a `.fail()` handler, yargs answers every error a command throws with
the command's whole help followed by bun's report, with source lines and a
stack trace. A write cannot be handed back once its request is out, so the
binary has to say exactly that itself.

- The texts are recorded, not composed: `rs/spoken.gen.mjs` makes each call of
  each command fail in each way against the stand-in and writes what the
  TypeScript says into a table (165 help pages, 259 failures, five languages,
  plain and coloured). The parity job records them again and compares.
- The binary uses the table only where `src/index.ts` is the very file it was
  taken from and yargs is the version compared (18.2.1). Otherwise the command
  goes to the JavaScript before anything is sent.
- Everything that could hand back is decided before the first request that may
  change something; a watch on the connection notes the first byte that
  leaves, and from then on nothing goes back, not even a panic.
- bun words a failed connection differently from version to version (1.3.12,
  1.4.0, 1.4.3 and 1.5.0 each changed something), so the binary asks
  `bun --version` when a connection has failed, and only then.

## For the owner

- package.json allows yargs `^18.0.0` and there is no lockfile: a new yargs
  sends help and every command that writes back to the JavaScript, and fails
  the parity job, until it has been compared. Pinning 18.2.1 would avoid it.
- One deliberate difference to bless: where the outcome of a change cannot be
  reported in the TypeScript's words (a connection refused after the first
  request, a broken TLS connection, an address of an unusual form), the binary
  says so in its own, asks the user to look at the document, and exits 1.
- `flowchart --perm <unknown word>` fails only after the chart has been
  created, in the TypeScript and so in the binary.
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
