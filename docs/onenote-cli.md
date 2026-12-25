# onenote-cli

snomiao/onenote-cli PR #4 (the crate and the pipeline), PR #5 (the first
ported commands), read at `6a410da` (TypeScript at `9af05e1`), and PR #11
(the commands that read from Graph), merged as `2861ca0`, and PR #12 (help,
`read`, `export` and the commands that change something), merged as `11e6291`,
PR #14 (refreshing the sign-in, `auth logout`), merged as `4e442db`, and PR
#15 (`auth login`, `open`, `init`, `search --online`), merged as `9a3ba64`.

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
- **Released: 0.5.0, 2026-12-25** (PR #12, release run 51708273824). New in
  the binary: `--help`, `--version` and usage errors in every language yargs
  has; `read`, `pages content`, and `export` of a page or a section (Linux and
  macOS); `notebooks|sections|pages create`, `rename`, `pages append|update`,
  `rm`, `cp`. npm `latest` is 0.5.0. The release run's `verify` jobs are red
  on all six platforms for one reason: `release.yml` has its own copy of the
  smoke lines, which still said that `--help` is handed back. Every other
  check in them passed. PR #13 corrects the copy; the corrected lines were run
  by hand against the published 0.5.0 on Linux x64 (bun, npm, node only, bun
  only) and pass. The part of `verify` for machines with only one runtime did
  not run on the other systems against npm; the same lines passed there before
  publishing.
- **Released: 0.6.0, 2026-12-25** (PR #14, release run 51758977360). The
  binary refreshes an expired sign-in itself and writes MSAL's cache, as the
  owner approved on 2026-12-24; `auth logout [email]` and `--all` are native.
  npm `latest` is 0.6.0 and the install test against npm passed on all six
  platforms. (`smoke macos-latest` was cancelled three times for lack of a
  runner before it ran.) Installed by hand on Linux x64 into a throwaway
  prefix: `auth setup`, `auth logout --all`, `--help` and `ls` of a path that
  is too deep were answered by the binary, and the published binary passes
  the 28 tests of `rs/parity/refresh.mjs` that can run as root.
- **Merged, not released yet: PR #15** (`9a3ba64`, 2026-12-25). `auth login`,
  `init` and `search --online` on all three systems, `open` on Linux and macOS
  (on Windows the binary finds the address and the TypeScript opens it).
  Changed in both implementations: `auth login` accepts only the redirect of
  the sign-in it has started, only its owner may read the token cache (mode
  0600), `ONENOTE_GRAPH_BASE` counts only in a parity run, `--version` prints
  the package's version in a global install, `.keep` is written beside the
  cache on Windows too, and `auth logout` removes what a killed command left.
- Proof of PR #15, run 51780338521: 548 Graph and sign-in cases, 492 answered
  by the binary on Linux and macOS, 451 on Windows (10 not run there), all the
  same. `rs/parity/login.mjs` plays `auth login` through with a stand-in for
  the service and the browser (48 tests, 45 on Windows);
  `rs/parity/refresh.mjs` has 46 on Linux (one with a cache that is a mount of
  its own), 45 on macOS and 37 on Windows. An independent review of the merged
  code found five low points, none fixed; the ledger's `auth login` entry has
  those that are differences. Never run: Microsoft's real sign-in service, a
  real browser.
- Native: `onenote search <query>` from the local index, on Linux and
  macOS; `onenote auth setup`, help and usage errors on every platform; and
  the Graph commands above, also after the hour an access token lives. Since
  PR #15 also `auth login`, `init` and `search --online`, and `open` on Linux
  and macOS. Still JavaScript: `sync`, `reindex`, `export` of a notebook or a
  section group.
- The refresh: whatever could hand back is settled before the request, and
  nothing goes back until the new refresh token is in the file (a lock among
  binaries, fsync, rename). 510 Graph and sign-in cases, 459 answered by the
  binary on Linux and macOS and 431 on Windows, all the same in run
  51755063994, comparing the requests and the token cache byte for byte.
  `rs/parity/refresh.mjs` (30 tests, 23 on Windows) covers commands side by
  side, kills, signals, a full disk and a cache changed meanwhile. Never run
  against Microsoft's real sign-in service.
- An independent review of PR #14 found one medium and seven low points. The
  medium one: an account of an unusual shape that signed in during another
  command's refresh was lost. Fixed, with the low ones that matter: a new
  refresh token left by a killed command is used, `auth logout --all` removes
  it and does not wait for a refresh, a sign-in with a code is kept when the
  cache is gone, a `.env` file cannot redirect the refresh token through the
  test variable, and with a full disk or a read-only cache the command stops
  before the token is spent (the TypeScript loses the sign-in there). The code
  for these fixes was tested but not reviewed a second time.
- Changes: whatever could hand a command back is settled before the first
  POST, PATCH or DELETE; after it nothing goes back, or the change would be
  made twice. The stand-in writes down every request and the cases compare the
  list. 411 Graph cases (374 answered by the binary on Linux and macOS, 348 on
  Windows), all the same on pipes and on a pseudo-terminal, in run 51705222131
  under bun 1.5.0. Never run against the real Graph.
- An independent review of PR #12 (about 850 commands side by side) found one
  medium and five low differences. Fixed with cases: `cp` gave up when a
  question for the state was dropped, though the copy was under way (bun asks
  again by itself); offline, a first change got other words than the
  TypeScript's (it is handed back now, as nothing was sent); redirects were
  not followed; bun's messages for bad JSON; pages with thousands of tags never
  closed took up to 74 s (now under half a second, the TypeScript 14 s).
- Graph proof, as of PR #11: a stand-in for Graph on 127.0.0.1
  (`rs/parity/graph.mjs`)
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
- Ledger: 64 features, 36 verified, 12 partial, 16 missing (64, 33, 11 and
  20 before PR #15).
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
  and any query SQLite rejects. (`--online` is native since PR #15.)
- Time zones where the binary's zone data (tzdb 2026f) and bun 1.4.0's (ICU
  78.3) disagree: Western Canada from late October 2026, Cuba this winter,
  Morocco from mid-September 2026.
- Any `BUN_*` (except `BUN_INSTALL`), `NODE_*`, `MIMALLOC_*` or `ICU_*`
  variable, so also machines behind a company proxy with
  `NODE_EXTRA_CA_CERTS`; a `.env*` file that mentions `TZ`, `BUN`, `NODE` or
  `ICU`; a `bunfig.toml`.

## Where the Graph commands still go to the JavaScript

- A token cache the binary leaves to the TypeScript, before anything is
  asked: no account or no refresh token, two access tokens that fit, a good
  token that is due for MSAL's background refresh, a client id of Microsoft's
  own family, another authority, an account in MSAL's old format, a cache the
  TypeScript can write but beside which the binary cannot make a new file.
- A failure where only one of stdout and stderr is a terminal, on a terminal
  narrower than 80 columns, or with `FORCE_COLOR`. (Since 0.5.0 failures are
  native on pipes and on a terminal, in every language.)
- A proxy or CA variable (`HTTP(S)_PROXY`, `ALL_PROXY`, `SSL_CERT_FILE`,
  `SSL_CERT_DIR`), or a `.env` file that could set one, the client id, the
  home directory or the language.
- For a command that only reads, Graph answers the binary does not reproduce:
  not JSON, a dropped
  connection, a redirect, the 5,000-item limit (the OneDrive fallback), and
  a path lookup Graph answers with 404 (the TypeScript then searches the
  files of `onenote sync`).
- Windows: the notice for the placeholder client id; any command on a
  console; `export`, and `read` of a page with media.
- `export` of a notebook, a section group, or a section in which a page fails.
- `auth login`, `init` and `search --online` without a `config.json` (the
  TypeScript writes one first); the opening step of `open` on Windows.

A command handed back after asking Graph is asked again by the TypeScript
(only GETs, and the search of `search --online`).

## For the owner

- **Mode 0600.** Both implementations now set the token cache to 0600 at every
  save, also where a user had widened it on purpose. Keep that?
- **`auth login` on Windows never opens a browser**, in either implementation:
  it starts `start`, which is no program. The address is printed. Fix it on
  both sides?
- **`export` of a whole notebook.** May the binary differ when a page fails
  late (report the error itself, print progress as it goes) instead of handing
  back? That decides whether it can be ported sensibly.
- **A good token that is due for MSAL's background refresh** still runs the
  TypeScript. May the binary use the token and refresh later?
- PR #15 changed the TypeScript in `src/auth.ts`, `src/index.ts` (`--version`),
  `src/graph-base.ts`, `src/login-base.ts` and the new `src/test-home.ts`; what
  that does is under "State".
- PR #14 changed the TypeScript once: `src/login-base.ts`, for tests only.
- **`cp` and a foreign address.** When Graph names a host other than its own
  for the state of a copy, the TypeScript asks there and sends the token
  along. The binary does not: it says that the copy was started and exits 1.
  Bless it, or have the TypeScript do the same.
- **`export` prints its progress at the end**, not as it happens. Accept or
  fix.
- PR #12 changed the TypeScript once: `graphAddress()` in
  `src/graph-base.ts`, which leads whole Graph addresses to the stand-in when
  `ONENOTE_GRAPH_BASE` is set, and does nothing without it.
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
