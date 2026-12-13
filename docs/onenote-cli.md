# onenote-cli

snomiao/onenote-cli PR #4 (the crate and the pipeline), PR #5 (the first
ported commands), read at `6a410da` (TypeScript at `9af05e1`), and PR #11
(the commands that read from Graph), merged as `2861ca0`.

onenote-cli reads and searches OneNote notebooks through Microsoft Graph:
about 5,700 lines of TypeScript, a yargs CLI with a local cache and a SQLite
full-text index, MSAL login and an ink terminal UI for `sync`.

## State

- **Released natively: 0.2.1, 2026-12-05** (snomiao/onenote-cli PR #7, run
  47516559733). `bun i -g onenote-cli` gives the binary on all six platforms;
  the install test against npm passed on each. Installed by hand on Linux
  x64: the first run takes 56 ms through the launcher, then `onenote auth
  setup` takes 11 ms and nothing is handed back; `onenote --help` is handed
  back and works.
- **Released: 0.4.0, 2026-12-13** (PR #11, release run 49042618286). The
  read-only Graph commands are native on every platform: `ls`, `notebooks
  list|get`, `sections list|get`, `section-groups list`, `pages list|get`,
  `auth whoami` and `auth list`. npm `latest` is 0.4.0; the install test
  against npm passed on all six platforms, and its line `[1] [native] onenote
  ls Work/Meetings/Retro` was answered by the binary on each. Installed by
  hand on Linux x64 into a throwaway prefix: `ls` and `auth whoami` against
  the stand-in answered natively, from the first run on.
- Native: `onenote search <query>` from the local index, on Linux and
  macOS; `onenote auth setup` on every platform; and since 0.4.0 the
  read-only Graph commands while MSAL's cached access token is good for ten
  more minutes (`auth whoami` and `auth list` need no token). Everything
  else is handed to `src/index.ts` before anything is printed.
- Graph proof: a stand-in for Graph on 127.0.0.1 (`rs/parity/graph.mjs`)
  and a made-up MSAL sign-in (`rs/parity/auth.mjs`); the TypeScript is
  pointed at it by `ONENOTE_GRAPH_BASE`, which PR #11 added and which takes
  only `http://127.0.0.1:<port>`. 142 cases TypeScript against the binary
  (108 answered by the binary on Linux and macOS, 106 on Windows), the same
  on a pseudo-terminal (75), and 12 cases that would make MSAL go to
  Microsoft, run against the binary only, which must hand them back. All
  the same in the parity job on linux-x64, darwin-arm64 and win32-x64 (run
  49041184514). Nothing reaches Microsoft.
- Proof: 562 parity cases, all the same on both sides, plain and on a
  pseudo-terminal (colours and clickable titles); 371 answered by the binary,
  191 handed back on purpose. A unit test starts bun under each of the 598
  time zone names and compares 22.9 million local times with the binary's.
  The pipeline runs all of it on every pull request, against the static Linux
  binary; it passed on PR #5.
- After the port an independent verifier added 196 cases and fuzzed the
  query, date and string helpers against the TypeScript's own (about 1.4
  million comparisons). It found four differences, all now handed back: the
  time zone data, runtime debugging variables, an index written in the last
  millisecond of a second, a package path bun cannot load.
- Since the platform rollout the parity job runs on Linux x64, macOS arm64
  and Windows x64: 573 cases on Linux, 572 on macOS (382 and 389 answered by
  the binary), and on Windows every search handed back as marked, with the
  zone comparison run against the runtime on Linux and on the Mac.
- Fixed: the macOS terminal run once came back with the binary's output
  empty in one case (`search tags: #star`). The cause was the harness, not
  the port. On macOS the last close of a terminal waits at most 0.6 s for the
  reader, then throws away what is left. `rs/parity/terminal.py` used
  `pty.fork`, which let go of the terminal, so on a busy runner the
  binary's output could be lost; the TypeScript side was spared only because
  it goes through `sh`, which is bash. It was reproduced on demand on a Mac,
  and `terminal.py` now holds the terminal (`6a410da`; CI green on all three
  systems). A second intermittent difference on macOS, a doubled carriage
  return in the TypeScript's own terminal output, is folded by one normalize
  rule (CR CR LF as CR LF) for the terminal run only.
- Ledger: 62 features, 16 verified, 7 partial, 39 missing (58, 6, 3 and
  49 before PR #11, which added four entries for what the Graph commands
  hand back).
- One search measured by hand: 142 ms in TypeScript, 7 ms in Rust.
  `onenote notebooks list` against the stand-in, 20 runs each on a busy
  Linux x64 machine: 139 ms in TypeScript, 4.8 ms in Rust (medians); `onenote
  auth whoami` 129 ms and 2.8 ms.

## Where the search still goes to the JavaScript

- Windows: the search is not compiled there; every search goes back.
- macOS, where bun uses the system's SQLite and ICU: an index without its
  `-wal` file (macOS's SQLite cannot open it read-only, so the TypeScript
  syncs), zone data of an edition that was not compared (read from where
  `/var/db/timezone/icutz` leads), and the zone names `CST6CDT`, `EST5EDT`,
  `MST7MDT` and `PST8PDT`, which the macOS ICU does not know.
- The first search on a machine (no index yet: the TypeScript starts a sync),
  `--online`, and any query SQLite rejects.
- Time zones where the binary's zone data (tzdb 2026f) and bun 1.4.0's (ICU
  78.3) disagree: Western Canada from late October 2026, Cuba this winter,
  Morocco from mid-September 2026.
- Any `BUN_*` (except `BUN_INSTALL`), `NODE_*`, `MIMALLOC_*` or `ICU_*`
  variable, so also machines behind a company proxy with
  `NODE_EXTRA_CA_CERTS`; a `.env*` file that mentions `TZ`, `BUN`, `NODE` or
  `ICU`; a `bunfig.toml`.

## Where the Graph commands still go to the JavaScript

- A token MSAL would refresh or ask for: expired, good for less than ten
  more minutes, due to be refreshed, missing, or not the only one that fits.
  Access tokens live about an hour, so the first command after a pause of an
  hour goes back (and the TypeScript refreshes the cache); the ones after it
  are native. Porting the refresh (a POST to login.microsoftonline.com and
  writing MSAL's cache) is what would make them native nearly always.
- A failure on a terminal or under a non-English locale (bun colours yargs's
  help; yargs translates it). Failures on pipes in English are native. On a
  terminal a 429 goes back at once.
- A proxy or CA variable (`HTTP(S)_PROXY`, `ALL_PROXY`, `SSL_CERT_FILE`,
  `SSL_CERT_DIR`), or a `.env` file that could set one, the client id, the
  home directory or the language.
- Graph answers the binary does not reproduce: not JSON, a dropped
  connection, a redirect, the 5,000-item limit (the OneDrive fallback), and
  a path lookup Graph answers with 404 (the TypeScript then searches the
  files of `onenote sync`).
- Windows: the notice for the placeholder client id; any command on a
  console.

A command handed back after asking Graph is asked again by the TypeScript
(GETs only). Writes, `sync`, `read`, `export`, `--md`, `auth login` and
`auth logout` are still JavaScript.

## For the owner

- **PR #11 changed the TypeScript once**: `src/graph-base.ts`, the
  `ONENOTE_GRAPH_BASE` seam for the stand-in (loopback only; any other value
  is ignored).
- **TypeScript bugs the Graph port copies** (each has a case): a notebook on
  onedrive.live.com cannot be resolved by path; the `{braced}` section-id and
  page-id of a client address never disambiguate, so the first of a name
  wins; `looksLikeGraphId` takes one digit after `!`; `normalizeRef` takes a
  trailing quote off the whole path.
- **The TypeScript loses output on a slow reader** (bun 1.4.0, after
  `process.stdout.isTTY` was read at `src/index.ts:12`): `onenote search … |
  less`, or an agent harness reading through Node, can silently get partial
  results. The binary writes everything. This is the one place where the two
  differ on purpose; matching it would mean keeping a data loss.
- `onenote reindex` after a current sync wipes the index (it reads one
  directory level, sync writes two), and the fallback search has the same
  limit. Other defects found and copied: quoted phrases are not phrases,
  `#discuss` needs all three tags, titles mostly in Cyrillic are counted but
  never listed. The full list is in PR #5.
- The package has no `files` list. PR #4 adds `rs/.npmignore`, or the next
  release would ship the crate (675 KB) in the npm tarball.
- The index lives in the installed package directory, which an upgrade
  replaces; the fallback to `~/.onenote-cli/cache` that a comment promises
  does not exist.
