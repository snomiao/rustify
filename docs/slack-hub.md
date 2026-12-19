# slack-hub

State at slack-hub `7ecd47f` (2026-12-20), the head of PR #172
(`feat/rust-only-switch`, not yet merged to main). PR #172 makes `slack` run
on the Rust binary alone: nothing hands an invocation back to the
TypeScript any more. It merges PRs #162 to #171, each of which made one
part of the binary answer natively. The last state on main is `7623e19`
(2026-12-13, PR #153), where the binary still handed some situations back.
How the port went, package by package, and the survey it started from:
[slack-hub-port-plan.md](slack-hub-port-plan.md). Feature by feature:
[parity/slack-hub.toml](../parity/slack-hub.toml).

## What ships

With PR #172 the npm package `slack-hub` is a rustify native package
(`"rustify": { "mode": "native" }` in package.json):

- `slack` is the launcher `rustify/slack`. The binary for the machine comes
  as an optional dependency, one of six (`slack-hub@<version>-linux-x64` and
  so on). Where it can, the first run puts the binary in the launcher's
  place, so later runs start no JavaScript runtime
  ([npm-distribution.md](npm-distribution.md)). `bin` and
  `publishConfig.bin` are gone from package.json, since the commands are the
  launcher's; `bins` and `rootEnv` stay.
- No TypeScript CLI ships: `ts/` is out of `files`, and `build` no longer
  bundles `dist/cli.js`. `ts/` stays in the repository as the reference the
  parity suites compare against, and `yargs` moves to devDependencies.
- What does ship besides the launcher is what the SDK exports and the
  binary reads at run time: `dist/sdk/`, `dist/worker/`, `sdk/`,
  `worker/src/` (the `./client`, `./worker` and `./worker/cloudflare`
  exports), `locales/` (the language packs `ask` and `poll` post with; en
  and ja are also built into the binary), `updates.mjs` (the update check
  and `slack upgrade`), README.md, SKILL.md and LICENSE.
- `SLACK_HUB_PACKAGE_ROOT` (rs/src/package.rs, the launcher's `rootEnv`)
  names the installed package the binary reads package.json, `locales/`
  and `updates.mjs` from. It has no TypeScript counterpart.
  `SLACK_HUB_NO_NATIVE` and `RUSTIFY_HANDBACK_TRACE` are gone.
- `worker/` (the Cloudflare relay Worker, exported as `slack-hub/worker`)
  stays TypeScript (`keep_ts` in projects.toml).
- `slack-term`, the old name, is still published with each release from
  release.yml as a JavaScript-only mirror built from `ts/`; it carries no
  binary. PR #172 leaves it as it is, but with `bin` gone from package.json
  and `ts/` out of `files` the mirror needs its own `bin`, `files` and
  `yargs` dependency before it publishes a working package again.

Packaging depends on rustify#119. Until that change, `"mode": "native"`
packed only the launcher; with it, a native package also ships what its
`files` list names. slack-hub's pipeline is pinned to `@releases/v1`, so
#119 has to be released there before slack-hub can publish the native
package: without it the package would hold the launcher, README and
license only, with no SDK, language packs or `updates.mjs`.

Releases so far: 1.58.0 (2026-12-03, from main at `c2c578f`) was the first
with the binary and carried the port up to `a050c81` (the core, the
middleware, auth without prompts, relay setup, search, news, thread,
channel and user reads). 1.58.1 (2026-12-03, from main at `1e0a142`, run
47098233571) is the first with every command native. The registry served
the main package about 16 minutes after the six platform builds (12:02
against 12:18 UTC; 1.58.0 took as long), so the run's verify jobs, which
ran a minute after publishing, found no such version; rerun once it was
served, they passed on all six systems. `npm i -g slack-hub` and `bun i -g
slack-hub` both make `slack` the native binary
(`slack-hub/rustify/slack`). 2.6.0 (2026-12-13, from main at `7623e19`, run
49067322239) is the first whose parity run covers Windows, and the first
that names and reads the machine's own zone natively on macOS and Windows.
The registry served the main package 1,055 seconds after publishing, and
the verify jobs, which wait up to 30 minutes, passed on all six systems.
On windows-latest, `bun i -g` and `npm i -g` both start the binary
directly (26.7 ms installed, under bun). All of these were hybrid
packages that still shipped the TypeScript CLI for the hand-back. No
native-only release has been made; publishing is the owner's call.

## What is native

Everything, on Linux, macOS and Windows. The binary answers every
invocation itself: a command with no native handler is an internal error,
and a unit test (`every_command_has_a_handler`) checks that every command
in the generated table has one. `parity: without bun` checks that it
answers the same with neither bun nor node on PATH.

That covers every command (the reads, the writes, `ask` and `poll` in
every mode, the `.slack-hub/` scope, `pinlog`, `todo`, `todos`, `drafts`,
`lists`, `auth` and `login` with the browser and desktop imports and every
prompt, `relay init/health`, `stream`, `tail`, `watch`, `agent`,
`upgrade`), and what every command goes through: the dotenv files and
bun's own `.env` files in the working directory (a port of bun's parser),
the proxy and certificate variables, `settings.yml` (a port of bun's YAML
parser), `slack @<who>`, the global middleware and its refusals, `--async`
and `jobs`, every `--help`, `--version` and usage error in every language
yargs ships and at any terminal width, the lookup cache,
`SLACK_HUB_TIMING`, the local zone and clock with or without TZ, dates as
JavaScript's `Date` reads them, lower case as bun's Unicode has it, and
RegExps as JavaScriptCore reads them (`stream -i` past ASCII included).

What bun itself reads before the script runs (a `bunfig.toml` in the
working directory, `BUN_OPTIONS`, `YARGS_MIN_NODE_VERSION`) is not read:
it configures bun and yargs-parser, which no longer run. A preload a
bunfig.toml names therefore does not run. The ledger records this as
`ported` and as a candidate for `dropped`, which only the owner can
decide.

## Where the binary answers differently

Where the TypeScript's answer is its runtime's own failure, or a bug of
bun's, the binary gives an answer of its own. Each of these is a
`native()` case in the suites (the binary alone, from a package laid out as
npm ships it, against an answer written in the test) or, where marked in
the ledger, an answer no case reaches. They are Rust-only, for the owner to
bless or remove; PR #172 lists them all, and each ledger entry names its
own. The main groups:

- **An option given twice.** Most commands refuse it before anything is
  sent: `Error: --<name> was given more than once`, exit 1. The TypeScript
  carries yargs' array on, into bun's TypeError or into the request.
- **Words only bun has.** A lone surrogate written by `--json` as U+FFFD,
  not `\ud800`; a number past f64 as `null`; a pack entry that is not a
  string, a job file slack-hub did not write, a sent-log blob, a cyclic
  YAML alias, reactions that are not a list, each in plain words; a failed
  `stream --inbox` delivery in the binary's words; the pid in bun's timeout
  warnings.
- **Data editions.** Where bun's ICU zone data and jiff's tzdb 2026f read a
  clock differently (Casablanca and El_Aaiun from 2026-09-20, the Western
  Canada zones from 2026-11-01, Havana in the winter of 2026/27, two
  moments in the past), the binary prints jiff's reading. Short zone names
  before 2000 are those recorded for 2000-2040.
- **bun bugs not copied.** On Windows bun 1.4 ends `send -`, `reply -` and
  `outbox add -` at `Bun.stdin.text()`, exit 0 and nothing said; the
  binary reads the message. On Windows the TypeScript's `auth firefox`
  ends at EBUSY; the binary saves the cookie. `--watch --interval` past
  setTimeout's range waits the interval asked for, where bun waits 1 ms
  again and again. A proxy set only in `~/.config/slack-cli/.env` is used,
  as newer bun uses it (bun 1.4.0 reads proxies only at startup).
- **The rest.** `relay health` against a relay it cannot reach says
  `cannot reach <url>/health: <why>` in its own words for all but the two
  commonest causes; `--version` with a package.json that has no version
  prints the binary's own; `slack upgrade --to` with no value leaves
  slack-hub's cache directory in HOME; WebSocket connections (RTM, the
  relay) do not go through a proxy yet.

Two differences are known without a case: where the TypeScript waits out
several lookups at once (`Promise.all`), the binary waits for each in turn;
and some nested-quantifier patterns (`((a|)+)+?b`) run far slower than in
bun.

## How parity is proven

The parity suites are tests/parity.test.ts (search, news, thread, the
environment, terminals and pipes) and one file per command group in
tests/parity/, sharing the runner tests/parity/runner.ts. A `parity` case
runs the TypeScript kept in the repository (`bun ts/cli.ts`) and the
binary, each in a fresh HOME against a fresh mock Slack (tests/mock.ts,
which also takes WebSocket and SSE connections). The two runs must agree on
stdout and stderr byte for byte, the exit code, every request the mock got
(method, query, body, `Authorization`, `Cookie`, `Content-Type`; requests
sent side by side are compared as a set), the sockets, every file left
under HOME with its mode, and the rows of the SQLite files. Every case must
first pass with the TypeScript run against itself (`PARITY_SELF=1`), so
that it compares nothing that varies by itself. The values that differ from
run to run by design (a pid, a random token, the clock) are masked the same
way on both sides. Cases on a terminal run both under the same pty
(python3's), with the keys a user would type. Long-running commands are
ended by a signal at a set point. The `nativeWithRoot` cases compare too,
from a package laid out as npm installs it. The `native()` cases check the
binary's own answers (above) and prove nothing about parity.

The suites run against the binary just built, in rustify's parity job:
rust-npm-release.yml on every pull request that touches rs/, ts/ or the
suites, and release.yml before anything is tagged or published, on
linux-x64, darwin-arm64 and win32-x64 (`parity-platforms`; 75 minutes
allowed). Each system also runs the clock cases without TZ in its own zone,
the runner put in nine zones in turn (tests/parity/system-zone.test.ts):
`/etc/localtime` relinked on Linux and macOS (and removed, on Linux),
`tzutil` on Windows. At `7ecd47f`, the head of PR #172 (run
50505334094), 3,547 cases passed on Linux, 3,500 on macOS and 3,339 on
Windows, none failed; each of PRs #162 to #171 had passed its own parity
run on the three systems before. The lists differ
by the cases only some systems can run. Linux runs the browser imports from
Linux's cookie stores (the `peanuts` key, secret-tool, the snap and flatpak
profiles); macOS the Keychain cases. Windows skips, each with its reason,
the cases ended by a signal (the harness cannot send a console program
one), on a terminal (no pty), with a POSIX shell script standing in for a
tool, or with an argument past its 32,767-character command line. The Rust
unit tests run on Linux, macOS and Windows; on Linux and macOS one of them
asks bun for every zone's local time at every moment the binary may print
one (598 zones, 22 million local times), and on Windows another compares
the machine's zone and its clock with bun's under six pairs of a Windows
zone and a home region (tzutil, Set-WinHomeLocation). Corpora recorded from
bun hold the Rust to bun where the inputs can be generated: bun's `.env`
loading (tests/parity/dotenv.json), `--at` (post-at.json), YAML read and
written (settings-yaml.json, yaml-stringify.json), the write text, the
redaction, the ask model, `path.win32`, and 1,819 yargs help pages
(rs/src/cli_help_corpus.json).

## bun: the pin and the tables recorded from it

bun is pinned to 1.4.0 in `.bun-version` (`d68b404`), and every workflow
takes it from there. The parity suite and its corpora were recorded with
that bun, and bun's answers change between releases: Bun.YAML 1.4.5 writes
`key: ` with a trailing space and rejects multi-line flow maps that end in a
comma. Moving to a newer bun therefore means re-recording the corpora
(tests/parity/settings-yaml.json, yaml-stringify.json, write-text.json,
redact.json, ask-model.json) and the tables below, together. Users' own bun
no longer matters: the binary runs without it.

Where only bun knows the answer, the binary answers from tables that
generators record from bun: rs/tz.gen.mjs (the name Intl gives the local
zone for each TZ), rs/quiet.gen.mjs (the zone names Intl accepts for the
quiet-hours line, and its clock in each), rs/postat.gen.mjs (how the
schedule gate names the local zone) and rs/unicode.gen.mjs (what
`toLowerCase` does to every code point, so that the answer does not change
with the Rust toolchain's Unicode version). On macOS bun uses Apple's ICU,
which names and knows zones its own way, so each zone table has a macOS twin
(rs/src/tznames_macos.rs, quiet_zones_macos.rs, postat_zones_macos.rs), and
a build carries its own system's tables. The Linux tables are checked by the
parity suite on Linux. `.github/workflows/bun-tables.yml` runs on a Mac
whenever `.bun-version`, a generator or a table changes: it checks the
committed macOS tables against that bun and uploads freshly written ones as
the artifact `bun-tables-macos`. Where bun's zone data and the binary's
disagree, the binary answers from its own (see above). rs/icase.gen.mjs
records the case groups bun's RegExp folds by (`stream -i`), and its
`--check` runs in the parity suite.

## TypeScript bugs the port copied

Each of these is reproduced by the binary on purpose, because parity
demands it. Each is marked in its ledger entry, and the owner can fix it in
both implementations in a separate change. Test names are those of the
parity suites at `1e0a142`. B1-B14 refer to the appendix of
[slack-hub-port-plan.md](slack-hub-port-plan.md).

Every command, or many:

- The dotenv files: the first value of a key wins, although ts/cli.ts:213
  says the project's files are loaded last so that they win (`dotenv:
  ~/.config/slack-cli/.env beats ./.slack-cli/.env.local`).
  `SLACK_RATELIMIT_WAIT_SEC` set in those files never counts, because it is
  read at import, before they are loaded.
- An empty `SLACK_BOT_TOKEN` hides `SLACK_MCP_XOXP_TOKEN` (`??`,
  ts/profiles.ts:282). An empty `SLACK_API_BASE` is kept, so every request
  fails (ts/slack.ts:42). An empty `SLACK_HUB_HOME` makes the working
  directory the global scope (ts/scope.ts:29).
- `init`, `alias *`, `inbox ls/listen`, `done` and `outbox add/ls` demand a
  Slack token although they call no Slack API (B8, ts/cli.ts:6298).
- friendlySlackError's fallback reads "token lacks the the required scope"
  (ts/cli.ts:1224-1228). The errors of `edit`, `delete` and `schedule`
  bypass friendlySlackError, where `send`, `react` and `outbox flush` map
  them (B11).
- The `-w` profile's cookie is never sent by `read` without a target,
  `dump`, `news` or `drafts`' mention lookups (B12).
- Help prints `-w, -w, --workspace` where a subcommand declares `-w` again
  (B13). Bare `channel`, `user`, `files` and `schedule` print `null` before
  their help (B7).
- `@bot` turns `--no-as-bot` into the bot (ts/cli.ts:6291), which may be
  meant. With `@bot`, though, `outbox flush` posts with the bot's token
  while its gate says it posts as the user (`flush: @bot posts with its
  token, not as the bot`).
- `--async` queues a command that yargs refuses, which then fails in the
  worker. `jobs <id>` strips the line breaks out of a failed job's output
  (ts/cli.ts:6857).
- A server that keeps answering 429 with `Retry-After: 0` is retried
  forever, by both implementations. This was found by reading the code; no
  case shows it.

Reading:

- `search` with a bot token chooses its fallback by searching the error
  text, so a query containing `not_allowed_token_type` triggers it on any
  error (ts/cli.ts:648).
- `news`: "Yesterday" is the date 24 hours ago, which around a DST change
  is not the day before (ts/format.ts dayLabel).
- `read <alias of a thread> --unreplied` ignores `--unreplied`.
- `channel ls` cuts a purpose at 60 UTF-16 units, which can split an emoji
  (ts/cli.ts:615). `channel get` takes a bare name that starts with a
  capital C, G or D for an id and refuses it (`channel get Cfoo`).
- `download` without a destination uses the file's name as the path, so a
  name like `../escaped.txt` is written outside the working directory
  (ts/cli.ts:5938).

Writing:

- `reply` with piped text that is exactly `-` reads stdin twice, then
  refuses an empty message.
- `edit` in a restricted scope, with a target that has no ts, is refused in
  `--to`'s words ("--to needs a message permalink", ts/cli.ts:1414).
- The `upload --as-bot` preview lacks `[as bot]` (ts/cli.ts:5592, 5599).
- `schedule ls <target>` fails with `Unknown argument`, because the
  positional is declared but not in the command string (B6).
- `drafts new` posts without a confirm gate, unlike every other drafts
  write (B14). `drafts get` prints `updated: NaN-NaN-NaN NaN:NaN:NaN` for a
  draft without `last_updated_ts` (ts/cli.ts:1167).

ask, poll, todo:

- `poll --no-notify` cannot be used: yargs' negation yields `notify`, which
  `.strict()` rejects (B2).
- `ask --choices` is taken out only when `ask` is the first word, so in
  `slack -w acme ask … --choices a|b` yargs reads `--choices` itself
  (ts/cli.ts:6182).
- `sent` and `ask --ls` create `sent.sqlite` when they only read (B9). Any
  failure to open the log is reported as "this runtime has no SQLite"
  (ts/sentlog.ts:344).
- `todo doctor --fix` adds and removes reactions but is not in the write
  set, so the refusals skip it (B10).

The scope, the outbox and the inbox:

- `outbox flush` counts a string `attempts` up by concatenation ("2"
  becomes "21", ts/inbox.ts:186). A reply that was posted but could not be
  moved to sent/ is recorded as a failure, so the next flush posts it again
  (ts/cli.ts:7303-7309). Its posts carry no attribution metadata and leave
  no sent-log row, unlike `reply`'s; that may be intended.
- In `inbox ls --json` and `inbox listen`, an entry's own `file:` key
  replaces the file's path (ts/cli.ts:7137, 7162).
- `init --prefix a --prefix b` writes `prefix` as a YAML list.

stream and tail:

- A bad `--interval`, `--thread-window`, `--thread-scan` or `--reconcile`
  (stream), or a bad `--timeout` (tail), is reported as "Invalid --since
  format", because tail's parseSince is reused.

auth:

- `auth login firefox --yes` ignores `--yes` (B3). `auth app` with stdin at
  its end asks its question, then exits 0 (B5). `auth use <name that is not
  a profile>` still creates `./.slack-cli/`.

Windows (bun 1.4, found by the Windows parity run):

- `await Bun.stdin.text()` ends the command there, exit 0 and nothing
  printed, whether stdin is a pipe or NUL: `slack send #general -`,
  `reply … -` and `outbox add … -` with a piped message do nothing and say
  nothing. The binary reads the message instead: a difference for the
  owner to bless, not a copy.
- `mkdirSync(".", { recursive: true })` throws EEXIST, so `stream --state
  s.json` (a state file in the working directory) and `SLACK_HUB_HOME=""`
  fail there with `EEXIST: file already exists, mkdir '.'`; `relay init`'s
  report names the folder by its whole path (`0. cd C:\…`), its test for
  `${cwd}/` never true with `\`.
- `chromeUserDataDir` is `""` on Windows, so `auth cookie` and `auth login
  chrome` never find a session there (B4). The binary copies it; its port
  of the elevated cookie helper (rs/src/browser/win.rs) waits for the fix.

Found, but not copied:

- The middleware's "No profiles configured → login wizard" branch is dead
  code, because nothing throws that text any more (B1). The binary has no
  such branch.
- The bundle `dist/cli.js` started with `// @bun`, so bun read it as
  Latin-1 and printed its non-ASCII text as mojibake. Nothing ran it, and
  since PR #172 it is no longer built.

## For the owner besides

- PR #172 is not merged, and its native package cannot publish until
  rustify#119 is released to `@releases/v1` (see What ships). Publishing is
  the owner's call.
- The Rust-only answers above, listed in PR #172 and in the ledger, are
  for the owner to bless or remove.
- On a terminal, stderr is still coloured only when bun is on PATH, a copy
  of the TypeScript, which ran under node, without colour, when bun was
  missing. The binary could colour it whenever stderr is a terminal.
- `tokio`, `clap` and `dotenvy` are still in Cargo.toml, though nothing in
  `rs/src` names them.
- Undecided: whether `worker/` moves to Rust; whether the slack-term rename
  notice, which only the JavaScript-only mirror ever shows, counts as
  dropped; whether a bunfig.toml or `BUN_OPTIONS`, which the binary does
  not read, counts as dropped.
- The parity cases prove behaviour under bun 1.4.0, the bun pinned in
  `.bun-version`.
