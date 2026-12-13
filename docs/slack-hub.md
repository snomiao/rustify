# slack-hub

State at slack-hub main `7623e19` (2026-12-13), where PR #153 brought
the machine's own zone to every system and the parity suites to Windows.
Every `slack` command has a native Rust path, proven against the TypeScript
case by case on Linux, macOS and Windows. How the port went, package by package,
and the survey it started from: [slack-hub-port-plan.md](slack-hub-port-plan.md).
Feature by feature: [parity/slack-hub.toml](../parity/slack-hub.toml).

## What ships

The npm package `slack-hub` is a rustify hybrid package (`"rustify": {
"mode": "hybrid" }` in package.json):

- `slack` is the launcher `rustify/slack`. The binary for the machine comes
  as an optional dependency, one of six (`slack-hub@<version>-linux-x64` and
  so on). Where it can, the first run puts the binary in the launcher's
  place, so later runs start no JavaScript runtime
  ([npm-distribution.md](npm-distribution.md)).
- The TypeScript CLI ships beside it, as before (`ts/`, `locales/`, and the
  unused bundle `dist/cli.js`). When the binary cannot prove that it would
  answer exactly as the TypeScript does, it hands the invocation to
  `bun <package>/ts/cli.ts` before it prints or sends anything: the same
  arguments, stdin and environment, so the user sees the TypeScript's
  answer. A hand-back needs bun; without it the binary says so and exits
  127.
- `SLACK_HUB_NO_NATIVE=1` hands every invocation back: the user's way out if
  a native command misbehaves. `RUSTIFY_HANDBACK_TRACE=1` makes the binary
  say on stderr when it hands back. `SLACK_HUB_PACKAGE_ROOT` names the
  package the JavaScript is taken from.
- `slack-term`, the old name, is still published with each release as a
  JavaScript-only mirror (release.yml); it carries no binary.
- `worker/` (the Cloudflare relay Worker, exported as `slack-hub/worker`)
  stays TypeScript (`keep_ts` in projects.toml).

Releases: 1.58.0 (2026-12-03, from main at `c2c578f`) was the first with the
binary and carried the port up to `a050c81` (the core, the middleware, auth
without prompts, relay setup, search, news, thread, channel and user reads).
1.58.1 (2026-12-03, from main at `1e0a142`, run 47098233571) is the first
with every command native. The registry served the main package about 16
minutes after the six platform builds (12:02 against 12:18 UTC; 1.58.0 took
as long), so the run's verify jobs, which ran a minute after publishing,
found no such version; rerun once it was served, they passed on all six
systems. `npm i -g slack-hub` and `bun i -g slack-hub` both make `slack` the
native binary (`slack-hub/rustify/slack`), checked with
`RUSTIFY_HANDBACK_TRACE=1`. The verify step should wait for the main version
for longer than a minute (rustify's pipeline, a follow-up).
2.6.0 (2026-12-13, from main at `7623e19`, run 49067322239) is the first
whose parity run covers Windows, and the first that names and reads the
machine's own zone natively on macOS and Windows. The parity suites passed
on Linux, macOS and Windows before the tag. The registry served the main
package 1,055 seconds after publishing, and the verify jobs, which wait up
to 30 minutes, passed on all six systems. On windows-latest, `bun i -g` and
`npm i -g` both start the binary directly (26.7 ms installed, under bun).
Under bun on Windows the native copy stays beside the launcher inside the
package, because the crate carries hand-back helper v6. Copying
`templates/rust/js_fallback.rs` v7 or later into it would move the copy to
the commands directory ([npm-distribution.md](npm-distribution.md)).

## What is native

On Linux, macOS and Windows, every command:

- reading: `read`/`msgs`, `thread` (every target and format), `dump`,
  `search`, `news`, `channel ls/get`, `user ls/get`, `files ls`, `download`,
  `lists <ref>`;
- writing: `send`, `reply`, `edit`, `tick`, `delete`, `react`,
  `schedule send/ls/rm`, `upload`, `channel invite/create/rename`, `doctor`;
- `ask` in every mode (posting, `--wait`, `--waitFor`/`collect`, `--void`,
  `--reask`, `--edit`, `--explain`, `--ls`, `--pending`, `--push`,
  `--watch`), `poll`/`vote`;
- the `.slack-hub/` scope: `init`, `alias ls/set/unset/who/import`,
  `inbox ls/nudge/listen`, `done`, `outbox add/ls/flush` (with the gitleaks
  redaction), `sent`;
- `pinlog *`, `todo *`, `mytodo ls`, `todos *`, `drafts *`, `lists *`;
- `auth` (all of it, the browser and desktop imports and every prompt on a
  terminal among them), `login`, `relay init/health`;
- `stream` (polling, the relay client over WebSocket and SSE, and
  `--threads-file`), `tail` (polling and RTM), `watch`, `agent status/run`;
- `upgrade`, and the update check every command starts in the background;
- what every command goes through: the dotenv files, `settings.yml`,
  `slack @<who>`, the global middleware and its refusals, `--async` and
  `jobs`, every `--help`, `--version` and every usage error, the lookup
  cache, `SLACK_HUB_TIMING`;
- the machine's own zone when TZ is not set (the /etc/localtime link on
  Linux and macOS, the Windows zone on Windows), named and read as bun
  does, for `user ls/get`, `schedule send`, `todos --due` and every time a
  command prints.

On Windows, all but what the Windows group below lists: there the browser
and desktop imports, the prompts, a token or a message read from stdin, and
`relay init` hand back.

## What hands back, and why

The binary hands an invocation to the TypeScript, before it prints or
sends anything, whenever it cannot show that its answer would be the same.
Each such shape has a hand-back route in the suites. The hand-backs fall
into these groups. The ledger gives each one users plausibly meet an entry
of its own.

- **What bun reads before the script runs.** This covers a bunfig.toml in
  the working directory, `BUN_OPTIONS`, the proxy and CA variables
  (`HTTPS_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`, …) and
  `YARGS_MIN_NODE_VERSION`. It also covers lines in the working directory's
  `.env` files that the binary has not been shown to read as bun does:
  `${VAR:-x}`, a `$VAR` that names a key the files define, multi-line
  values, backticks, and keys bun's runtime reads itself (`NODE_OPTIONS`,
  `LANG`, `TZ`, …). Each of these sends every command back. In a bun
  project with a bunfig.toml, or behind a proxy, `slack` is therefore still
  the JavaScript.
- **Words only the JavaScript runtime would print.** This covers an answer
  that only `JSON.parse` reads, a lone surrogate, a `null` answer, a file
  error in node's words (a lockfile that is a directory, say), and bun's
  YAML error messages. It also covers a `settings.yml` that uses YAML the
  binary has not been shown to read as Bun.YAML does: anchors, tags,
  several documents, hexadecimal numbers, flow collections over several
  lines.
- **Dates and text beyond the recorded tables.** This covers dates that
  only `Date.parse` reads (`schedule send --at "Dec 25 2026"`, `todos
  --due`, `ask --since`) and a character whose lower case the binary
  cannot be sure of (a capital Σ). It also covers code points bun does not
  assign (NFKC) and `stream -i` with a pattern outside ASCII. Then come the
  time zones: a TZ that bun reads as UTC, a TZ set in a dotenv file,
  `TZDIR` and `ICU_TIMEZONE_FILES_DIR`. A local zone with two short names
  for one offset (Istanbul, Minsk, …) goes back for the schedule gate, and
  any zone at a moment where bun's ICU data and the binary's tz database
  read its clock differently. With bun's own ICU (Linux and Windows) that
  is Casablanca and El_Aaiun from 2026-09, the Western Canada zones
  (Vancouver, Edmonton, Winnipeg) from 2026-11-01 and Havana in the winter
  of 2026. With Apple's (macOS), it is Havana in that winter and the
  POSIX-style US zones (rs/src/tz.rs READ_DIFFERENTLY_ICU and _MACOS,
  checked against bun for every zone and moment by a unit test on Linux and
  macOS). Without TZ, an /etc/localtime
  that is not a link, and on macOS an edition of Apple's zone data no one
  has compared (2026e and 2026f have been), go back too.
- **yargs' text in another language or width.** `--help`, the usage
  errors and bare `auth` go back when the locale has a yargs translation
  (`LANG=ja_JP.UTF-8`, `de`, `zh_CN`, …), when stdout is a terminal under
  80 columns, and on a Windows console. Only that text goes back: the
  commands themselves are native under any locale.
- **Command lines the handlers do not take.** These are mostly an option
  given twice, which yargs turns into an array, a number option that yargs
  makes NaN, and names that are members of `Object.prototype`.
- **Paths no case has walked.** These include `download` answered with a
  redirect, `relay health` against a relay that cannot be reached, and
  `ask --pending --push --watch` with a relay configured.
- **Windows.** The browser and desktop imports, every prompt and a token
  piped to `auth token`/`login` go back. So does a message read from stdin
  (`send -`, `reply -`, `outbox add -`): there bun 1.4's `await
  Bun.stdin.text()` ends the TypeScript at once, exit 0 and nothing said,
  and only the JavaScript can answer that way. `relay init` goes back, as
  does a folder bun's `mkdirSync` takes its own way there (`.` or `..`
  among other names, a trailing separator), and `sent --cwd` where the real
  path is spelled otherwise than typed (bun 1.4.0's `realpathSync` keeps
  8.3 short names). Everything else is native there and compared by the
  suites.

Once a write has been sent or a line printed, the binary does not hand back,
because the JavaScript would send or print it again. Instead it ends with
its own message naming `SLACK_HUB_NO_NATIVE=1`, and exit 1. That message is
behaviour only the binary has, and the owner has to bless or remove it
together with the variables above. Two more differences are known, neither
of them a hand-back. First, a registered `settings.yml` that the binary
cannot read ends `stream --inbox` with exit 1, where the TypeScript says
"inbox delivery failed" and goes on. Second, when the TypeScript would wait
out several lookups at once (`Promise.all`), the binary waits for each in
turn.

## How parity is proven

The parity suites are tests/parity.test.ts (search, news, thread, the
hand-back, terminals and pipes) and one file per command group in
tests/parity/, 19 files sharing the runner tests/parity/runner.ts. A case
runs the TypeScript (`bun ts/cli.ts`) and the binary, each in a fresh HOME
against a fresh mock Slack (tests/mock.ts, which also takes WebSocket and
SSE connections). The two runs must agree on stdout and stderr byte for
byte, the exit code, every request the mock got (method, query, body,
`Authorization`, `Cookie`, `Content-Type`; requests sent side by side are
compared as a set), the sockets, every file left under HOME with its mode,
and the rows of the SQLite files. Every case must first pass with the
TypeScript run against itself (`PARITY_SELF=1`), so that it compares nothing
that varies by itself. The values that differ from run to run by design (a
pid, a random token, the clock) are masked the same way on both sides. Cases
on a terminal run both under the same pty (python3's), with the keys a user
would type. Long-running commands are ended by a signal at a set point. The
`handedBack` routes check that each shape the binary does not answer
reaches ts/cli.ts unchanged, and the `nativeWithRoot` cases run from a
package laid out as npm installs it.

The suites run against the binary just built, in rustify's parity job:
rust-npm-release.yml on every pull request that touches rs/, ts/ or the
suites, and release.yml before anything is tagged or published, on
linux-x64, darwin-arm64 and win32-x64 (`parity-platforms`; 75 minutes
allowed). Each system also runs the clock cases without TZ in its own zone,
the runner put in nine zones in turn (tests/parity/system-zone.test.ts):
`/etc/localtime` relinked on Linux and macOS (and removed, on Linux),
`tzutil` on Windows. At `5ba582c` (run 49065593414, the tree `7623e19`
merged) 3,274 cases passed on
Linux, 3,229 on macOS and 3,112 on Windows, none failed. The lists differ
by the cases only some systems can run. Linux runs the browser imports from
Linux's cookie stores (the `peanuts` key, secret-tool, the snap and flatpak
profiles); macOS the Keychain cases. Windows skips, each with its reason,
the cases ended by a signal (the harness cannot send a console program
one), on a terminal (no pty), with a POSIX shell script standing in for a
tool, or with an argument past its 32,767-character command line, and
checks the cases it hands back reach the JavaScript (`handback: { win32 }`).
The Rust unit tests run on Linux, macOS and Windows; on Linux and macOS one
of them asks bun for every zone's local time at every moment the binary may
print one (598 zones, 22 million local times), and on Windows another
compares the machine's zone and its clock with bun's under six pairs of a
Windows zone and a home region (tzutil, Set-WinHomeLocation).

## bun: the pin and the tables recorded from it

bun is pinned to 1.4.0 in `.bun-version` (`d68b404`), and every workflow
takes it from there. The parity suite and its corpora were recorded with
that bun, and bun's answers change between releases: Bun.YAML 1.4.5 writes
`key: ` with a trailing space and rejects multi-line flow maps that end in a
comma. Moving to a newer bun therefore means re-recording the corpora
(tests/parity/settings-yaml.json, yaml-stringify.json, write-text.json,
redact.json, ask-model.json) and the tables below, together. Users' own bun
is not pinned. A hand-back runs whatever bun they have, as `slack` always
did.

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
the artifact `bun-tables-macos`. A zone or character the tables do not hold
is handed back.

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
  nothing. The binary hands these back, so they do the same.
- `mkdirSync(".", { recursive: true })` throws EEXIST, so `stream --state
  s.json` (a state file in the working directory) and `SLACK_HUB_HOME=""`
  fail there with `EEXIST: file already exists, mkdir '.'`; `relay init`'s
  report names the folder by its whole path (`0. cd C:\…`), its test for
  `${cwd}/` never true with `\`.

Found, but not copied:

- The middleware's "No profiles configured → login wizard" branch is dead
  code, because nothing throws that text any more (B1). The binary hands
  it back.
- On Windows `chromeUserDataDir` is `""`, so `auth cookie` and `auth login
  chrome` never find a session there (B4). The binary hands these commands
  back on Windows.
- The bundle `dist/cli.js` starts with `// @bun`, so bun reads it as
  Latin-1 and prints its non-ASCII text as mojibake. Nothing runs the
  bundle (`bin` is ts/cli.ts), so users do not see it. This was found on
  2026-11-26 and has not been checked again.

## For the owner besides

- A quiet-hours clock met after a write has gone out cannot hand back: in
  the stretches where bun's zone data and the binary's read a zone's clock
  differently (above), it prints the binary's reading, an hour off bun's.
  No case meets it; the alternative is to refuse natively there.
- Rust-only on Windows: without bun, a hand-back says `…; bun was not
  found in PATH` and exits 1, as the command prompt's shim does (127
  elsewhere).
- rs/src/legacy.rs, the first Rust read, thread, news, send and dump, is
  dead code.
- Undecided: whether `worker/` moves to Rust, and whether the slack-term
  rename notice, which only the JavaScript-only mirror ever shows, counts
  as dropped.
- The parity cases prove behaviour under bun 1.4.0. Users' own bun is not
  pinned, and any hand-back runs it, as `slack` always did.
