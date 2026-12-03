# slack-hub: plan for the rest of the TypeScript → Rust port

**The port is complete.** slack-hub PR #127 merged `build/rs-full` (at
`724a1fb`) into main at `1e0a142` on 2026-12-03. Every `slack` command now
has a native Rust path. The parity suites, tests/parity.test.ts and
tests/parity/*.test.ts, hold about 3,100 cases, and each case compares the
TypeScript and the binary. CI runs them against the binary it has just built
on linux-x64 and darwin-arm64: 3,095 and 3,059 cases passed in run
47095543704 at `724a1fb`, whose tree is the same as `1e0a142`'s. release.yml
publishes only when both runs pass. The binary still hands an invocation back
to ts/cli.ts when it cannot prove the outcome would be identical, and each
such shape has a hand-back route in the suites. Windows has no parity job.
There the auth file writes, `outbox`, `sent`, `upload` and `download`, and
the long-running commands (`stream`, `tail`, `agent run`, `inbox listen`)
hand back. slack-hub 1.58.0 (2026-12-03, from main at `c2c578f`, PR #129)
was the first release with the binary. It carried the port up to `a050c81`:
the core, the middleware, auth and relay setup (P13) and the directory reads
(P3).

For where things stand now, see [slack-hub.md](slack-hub.md): what ships,
what hands back and why, and the TypeScript bugs the port copied. The ledger
[parity/slack-hub.toml](../parity/slack-hub.toml) goes feature by feature.
The table below is the progress log as it was kept while the port ran.
Everything after the table is the survey as it was written before the port,
kept as the record. Its line numbers, its "Rust today" columns and its
estimates describe `ea274cb`, not main.

Written 2026-12-03 from `/code/snomiao/slack-hub/tree/build/rs-full`, branch
`build/rs-full` at `ea274cb` ("test(rs): one parity runner, one file per
command group"; ts/ and rs/ are as in `1d1e180`, so all ts/ and rs/src line
numbers hold for both; package.json `version` 1.8.0, yargs 18.0.0,
yargs-parser 22.0.0, bun 1.4.0 here). Made by reading the source, plus
`bun ts/cli.ts <cmd> --help` for every command and a few probes, each in a
fresh empty HOME with `SLACK_API_BASE` pointing at an unreachable port. No
code was changed. `worker/` (the Cloudflare Worker) is out of scope.

The purpose is to let independent agents port command groups in parallel:
section 4 cuts the work into 16 packages with owned files, dependencies and
the parity-test work each needs. Line numbers are those of this commit; "cli"
or `cli.ts` is ts/cli.ts.

## Progress and decisions

Kept up to date while the port ran; the sections below are the survey as
written. All work landed on `build/rs-full` (PR snomiao/slack-hub#127, merged
at `1e0a142`), each package on its own branch first.

| Item | State |
|---|---|
| Parity runner split (one file per group) | done, `ea274cb` |
| I1 hand-back v6 | done, `b430069` |
| R1 failures after a write | resolved in the TypeScript, `57f2345`: no answer → `Slack request failed on <method>: no answer from <origin>`; not JSON → `Slack error on <method>: the answer (HTTP <status>) is not JSON`. The Rust prints the same, so writers need no bun text. |
| P1 core | done. `build/rs-args` merged `f7372a2`: yargs-compatible parser (rs/src/yargs.rs) driven by a table generated from the TypeScript (scripts/cli-table.ts → rs/src/cli_table.rs, checked in CI), one dispatch table `NATIVE` (`Native::Handler(fn(&Ready, &Argv) -> !)`), `--help` for all 156 command paths, `--version`, every usage error native (P16 done with it); 841 parity cases. `build/rs-global` (I4 middleware, dotenv, and P2's settings.yml reader) — merged `522679a`: settings.yml, bun's cwd `.env` files, `@who` and the middleware are native; 336 parity cases |
| Wave 1 | merged: P13 (`856d7be`), P3 (`a050c81`), P4 (`44a0b54`: write pipeline, `send`), scope + P8a (`17b422f`: YAML emitter, scope writers, init, alias, inbox ls/nudge, done), P14 (`088122b`: browser/desktop import and every auth prompt on Linux; macOS implemented, parity on darwin-arm64 added; Windows hands back) |
| Wave 2 | merged: P5 (`811a34a`), P12 (`2e08843`), P7 (`66ffdf1`), P9 (`0aa8eb0`), P8b (`37f6ac6`: outbox, sent, redaction), P6 (`6683e83`: channel writes, files, download, upload), P11 (`54c30c1`: pinlog, todo, mytodo), P10 (`5cf211d`: ask --ls/--pending/--push/--watch) |
| Wave 3 | merged: P15 (`6051d19`: stream with the relay client, tail with RTM, inbox listen, agent). Every command is native on Linux and macOS; on Windows some writers and the long-running commands hand back. 2,963 parity cases. |
| macOS | zone tables recorded by bun on a Mac (`e8847c0`, `.github/workflows/bun-tables.yml`); parity runs on linux-x64 and darwin-arm64 in CI |
| main | moved: harvest PR #129 merged the port up to `a050c81` plus `--async`/`jobs`, cached lookups and more, released as 1.58.0 (with native binaries). `build/rs-sync` merges main back into the port. |
| bun | pinned to 1.4.0 (`.bun-version`, `d68b404`): Bun.YAML changed in 1.4.5 (stringify writes `key: ` with a trailing space; multi-line flow maps with a trailing comma are rejected). A newer bun means re-recording the corpora. |
| P14 | merged with wave 1 (`088122b`); a branch whose exact terminal bytes cannot be proven keeps handing back |
| Done | PR #127 merged into main at `1e0a142` (2026-12-03); the parity suites ran 3,095 cases on linux-x64 and 3,059 on darwin-arm64, all passing (run 47095543704 at `724a1fb`) |

**Contents.** 0 At a glance · 1 Global behaviour · 2 Command inventory
(2.1 one line per command, 2.2-2.5 detail by group) · 3 Shared Rust
infrastructure and harness changes · 4 Work packages · 5 Risks · Appendix:
TypeScript bugs a port must copy.

## 0. At a glance

| | |
|---|---|
| Commands | **102 registered command nodes**: 38 top-level (37 in `--help` + hidden `login`) and 64 subcommands (incl. hidden `pinlog pin`). Folding the 12 pure groups and the 3 `$0` defaults (`auth` → help, `todos` → `todos ls`, `drafts` → `drafts ls`) leaves **87 distinct handlers**, plus **33 alias spellings** (`msgs`, `channels`/`ch`, `usr`, `vote`, `list`, `new`, `mv`, `rm`, `remove`, `delete`, `show`, `save`, `update`, `complete`, `status`, `chrome`, …). `ask` alone has 10 modes chosen by flags or verbs, `poll` 3. |
| Native today | `search` and `news` (all common shapes), `thread` for a channel-ID target in text mode; `slack --version`. Everything else, every `--help`, every usage error, and any machine with a `settings.yml` is handed back to `bun ts/cli.ts` (rs/src/main.rs:39-46, rs/src/config.rs:217-243). |
| Size of what is left | ~20k lines of TypeScript (ts/cli.ts 8.9k + 40 modules), against 3.75k lines of Rust in rs/src. Section 2.1 rates the 95 handlers and ask/poll modes still to port: 39 S, 39 M, 12 L, 4 XL (`send`, `ask --wait`, `auth login`, `stream`); the shared infrastructure of section 3 comes on top (P1, P2, P4 and the redaction half of P8 are each L-XL on their own). |
| Packages | 16 (section 4): one foundation package first, then three waves. Two are optional and recommended to stay TypeScript or come last (P14 browser/interactive auth, P16 help text). |
| Biggest risks | (1) failures after a write print bun's own words, which Rust cannot reproduce and must not repeat by handing back; (2) `settings.yml` through `Bun.YAML` (parse and stringify) on every configured machine; (3) clock/ICU/regex/SQLite output — quiet-hours `Intl` line in every confirm gate, gitleaks rules as JS regexes, sent.sqlite bytes and per-run pids in request bodies. Section 5. |

### The bar: the parity suite

A command is served natively only once the parity suite proves it:
tests/parity/runner.ts (runner, shared fixtures, suite helpers `parity`,
`handedBack`, `nativeWithRoot`, `onATerminal`), tests/parity.test.ts (search,
news, thread) and one file per command group in tests/parity/ from now on;
CI runs `bun test tests/parity.test.ts tests/parity/` against the built
binary, also on changes to ts/. Each
case runs both implementations in a fresh HOME (cwd `HOME/work`, `TZ=Asia/Tokyo`,
`SLACK_TOKEN=xoxp-fake`, `SLACK_API_BASE` = a fresh tests/mock.ts) and
requires equal stdout, stderr, exit code, the list of requests the mock got
(HTTP method, Slack method, query, body, `Authorization`, `Cookie`) and every
file left under HOME (only cache.json's `expires` is normalised)
(tests/parity.test.ts:1-30; runner.ts:66-150). Cases must first pass TypeScript
against itself (`PARITY_SELF=1`). A second suite checks the hand-back: an
invocation Rust does not implement reaches a stub `ts/cli.ts` unchanged
(runner.ts:290-340; cases at parity.test.ts:300). Terminal cases run both under a python
pty (stderr red as bun prints it, runner.ts:344-380) and a closed-pipe
case expects exit 141. The mock (tests/mock.ts) answers GET fixtures keyed by
`method__sorted&params` (falling back to the bare method), has success
defaults for `chat.postMessage/update/delete/scheduleMessage/deleteScheduledMessage`,
`conversations.open/create/invite`, `files.getUploadURLExternal` +
`upload-slot` + `files.completeUploadExternal`, and fixture modifiers
`__sequence`, `__byAuth`, `__whenBodyIncludes`, `__raw`, `__status`,
`__retryAfter`, `__headers` and an opt-in `rememberEdits`. It has no
websocket, no binary bodies, no `{mock}` substitution inside fixtures, and the
runner gives no stdin (`stdio: "ignore"`).

## 1. Global behaviour every native command must reproduce

Everything below runs before (or around) a command's handler, in this order:
`main()` (ts/cli.ts:5930) → `installSyncConsole` → `loadDotenvFiles` →
`renameNotice` → `splitWho`/`applyIdentity` → yargs parse (usage validation,
`--help`, `--version`) → global middleware (token, bot intent, user session) →
handler → `.fail()` / `main().catch`. A native command reproduces every step
that can fire for the invocations it accepts, or hands the invocation back
before it prints or sends anything.

| # | Behaviour | Where (file:line) | What it touches | Applies to | Rust today |
|---|---|---|---|---|---|
| G1 | **Synchronous console.** Off a TTY, `console.log/error` go through `writeAll` (blocking `writeSync`); EPIPE exits 141; another write error prints `slack: cannot write output (…)` and exits 1. On a TTY bun's console stays (stderr red unless `NO_COLOR` is non-empty). | ts/stdout.ts:26-59, called at ts/cli.ts:5932 | fd 1/2, `NO_COLOR` | every command | done: rs/src/out.rs |
| G2 | **Dotenv files.** In order: `~/.slack-cli/.env.local`, `~/.config/slack-cli/.env` (both via `os.homedir()`), `./.slack-cli/.env.local`, `./.env.local`, `./.env`. `KEY=value`, `#` comments, trimmed, one pair of matching quotes stripped, no `export`. First value wins; the shell's own value beats all (so the "local overrides" comment at cli.ts:206 is wrong — a known owner bug). Records `dotenvSource` (key → file) and `globalDotenvValue` for the bot-intent check. | ts/cli.ts:166-210 | the five files; `process.env` | every command | done: rs/src/config.rs:160-190 |
| G2b | **bun's own `.env` loading** before the script runs: `.env`, `.env.local`, `.env.<NODE_ENV>`, `.env.<NODE_ENV>.local` in the cwd (variable expansion, `export`, multi-line). Plus `bunfig.toml`, `BUN_OPTIONS`. | bun runtime | cwd files | every command | hands back (config.rs:65 `BUN_ENV_FILES`, :164 `BUN_OPTIONS`) |
| G2c | **Directory-walk dotenv** for `SLACK_TOKEN`/`SLACK_COOKIE`/legacy vars: `.slack-hub/.env.local`, `.slack-term/.env.local`, `.env.local` from cwd up to `$HOME`, then `~/.slack-hub/.env.local` (or `~/.slack-term/`). Last value of a key wins inside one file. | ts/profiles.ts:93-146 (`parseEnvVars`, `readEnvFile`, `walkDirEnv`) | those files | token/cookie resolution | done: config.rs:136, :283 |
| G3 | **`SLACK_RATELIMIT_WAIT_SEC`** is read at import time, i.e. before G2: only the shell's value counts (default 120 s, non-finite/negative → 120). `stream` sets it to 0. | ts/slack.ts:50-56, :60-72 | env | every Slack call | done: api.rs:57-62 |
| G4 | **Rename notice.** When package.json `name` is `slack-term`, one stderr line per run unless `SLACK_HUB_NO_RENAME_NOTICE` (or `SLACK_TERM_…`) is `1/true/yes/on`. | ts/brand.ts:45-50, ts/cli.ts:5934 | package.json, env | every invocation, `--help` included | not done: the binary must know which npm package it was installed from (read `<package root>/package.json`, rs/src/js_fallback.rs:30) |
| G5 | **Brand / legacy names.** `SLACK_HUB_<X>` falls back to `SLACK_TERM_<X>` (`hubEnv`); `.slack-hub/` scope dirs, falling back to an existing `.slack-term/`; `~/.config/slack-hub` vs `~/.config/slack-term`, `~/.slack-hub` vs `~/.slack-term`, `$XDG_STATE_HOME/slack-hub` (`namedDir`/`preferExisting`). | ts/brand.ts:22-41 | env, dirs | everything that reads a scope, settings, inbox, relay state | partial: config.rs:158 `prefer_existing`, :217 |
| G6 | **Identity prefix `slack @<who> …`.** `argv[0]` matching `^@([a-z0-9][a-z0-9._-]{0,63})$` is split off before yargs. `applyIdentity` looks the name up in `listIdentities()`: `identities:` from the global scope dir (`$SLACK_HUB_HOME` or `~/.config/slack-hub`) and the nearest `.slack-hub/`, each `settings.yml` then `settings.local.yml` (the latter skipped when `restrict_to_subscriptions: true`), parsed with **`Bun.YAML`**; nearer wins. A `kind: user` + `profile:` sets `SLACK_WORKSPACE`, deletes `SLACK_TOKEN`/`SLACK_BOT_TOKEN`; otherwise reads `env` (default `SLACK_BOT_TOKEN`/`SLACK_TOKEN`) from the process env or from `env_file` (its own parser: `export` allowed, `~` expanded). Bot → `SLACK_BOT_TOKEN` = `SLACK_TOKEN` = token; user → `SLACK_TOKEN`, `SLACK_BOT_TOKEN` deleted. Always sets `SLACK_HUB_IDENTITY` (written to the sent log). Unknown identity / missing var / wrong token kind → `Error: …` on stderr, **exit 2**. In the middleware: `@bot` forces `--as-bot` on commands that define it; `@user` with `--as-bot` → `Error: @x is a user identity, but --as-bot was given`, exit 2. | ts/identity.ts:31-121; ts/cli.ts:6124-6133, 6155-6161 | settings.yml/settings.local.yml (2 scopes), env files, env vars | every command, including `--help` (the split happens first) | not done: `@…` as argv[0] is handed back by main.rs's match |
| G7 | **Global options.** `-w/--workspace` (string), `--as-user` (boolean), `-h/--help`, `--version`. `.strict()`: unknown options and commands are usage errors. `.demandCommand(1, "Specify a command. Run with --help for usage.")`. | ts/cli.ts:6152-6153, 8909-8913 | — | every command | partial: rs/src/cli.rs:26 parses `-w`/`--as-user` only |
| G8 | **Token resolution** (`resolveToken`): `-w` → profile; `SLACK_TOKEN`; legacy `SLACK_BOT_TOKEN`/`SLACK_MCP_XOXP_TOKEN` when no profiles (with the one-time "Warning: SLACK_MCP_XOXP_TOKEN / SLACK_BOT_TOKEN is set but workspace profiles exist" otherwise); G2c walk; `SLACK_WORKSPACE`; `./.slack-cli/workspace`; `~/.slack-cli/workspace`; "Workspace not selected" / "No Slack token found" errors. Cookie (`resolveCookie`) the same way plus profile/identity cookies. | ts/profiles.ts:251-345, 353-385; profiles at `~/.config/slack-cli/profiles.json` | profiles.json, lockfiles, env | every command not exempt from the middleware | done: config.rs:301-420 |
| G9 | **Global middleware** (`applyBeforeValidation`, but positional-count usage errors still win — measured: `slack search` with no token prints the usage error). Exempt: no command, `auth`, `login`, `agent`, `sent`, `relay` (cli.ts:6164). Otherwise, in order: (a) `resolveToken(-w)` — a throw goes to `.fail` → message, exit 1; (b) `resolveBotToken()` (`SLACK_BOT_TOKEN` if `xoxb-`); (c) **bot-intent refusal**; (d) `listIdentities()` (settings.yml again; a YAML error throws `<path>: <message>`, exit 1, for *every* non-exempt command — reads included); (e) **user-session refusal**. Consequences: `init`, `alias *`, `inbox ls/listen`, `done`, `outbox add/ls` demand a Slack token although they call no Slack API; `stream` and `tail` are not exempt (a missing token fails before their handlers). | ts/cli.ts:6154-6204 | env, dotenv provenance, settings.yml | all commands except the exempt ones, reads included | partial: (a) done; (c)-(e) not needed while only reads are native, except (d) — settings.yml is why config.rs hands back (config.rs:217-243) |
| G10 | **Bot-intent refusal** (`botIntentRefusal`): when `SLACK_BOT_TOKEN` (xoxb-) came from the shell or a non-global dotenv, `SLACK_TOKEN` is unset, the active token is not that bot token, the command is a write (`isWriteCommand`), not a read mode (`isReadMode`: `ask --ls`, `ask --pending` without `--push`) and not `--as-bot` → three-line `Error: refusing to act as YOU — …`, exit 2. | ts/botIntent.ts:13-70; ts/cli.ts:6167-6180 | env + `dotenvSource`/`globalDotenvValue` | writes: `send reply outbox·flush channel·invite inbox·nudge ask poll/vote edit tick delete react upload schedule·send schedule·rm pinlog·{new,set,note,pin} todo·{set,flag} todos·{add,done,complete,edit,rm,remove,delete} lists·{create,add,set,share} drafts·{new,save,edit,update,delete,rm} channel·{create,new,rename,mv}` (aliases `channels`/`ch` folded) | not done |
| G11 | **User-session refusal** (`userSessionRefusal`): a write without `@who`, `--as-bot`, or an xoxb- active token is refused (exit 2) when `inAgent()` (`AY_AGENT_ID`, `AGENT_YES_PID` or `CLAUDECODE` set — `--as-user` does not count there), or when ≥2 identities exist and `--as-user` is not given. Message lists identities. | ts/identity.ts:123-163; ts/cli.ts:6182-6193 | env, settings.yml | same write set as G10 | not done |
| G12 | **"No profiles configured" → login.** The middleware catches an error starting with `No profiles configured` and runs the interactive `cmdAuthLogin()` after printing `No workspace configured. Let's set that up:` (stdout). **Nothing throws that text any more** (only cli.ts:6197 mentions it); `resolveToken` now throws `No Slack token found…`. Dead code: do not port; report to the owner. | ts/cli.ts:6194-6202 | — | — | n/a |
| G13 | **yargs `.fail()`.** Usage error (no `err`): `msg`, empty line, then `y.showHelp()` — all on stderr — exit 1. Handler error (`err` set): `err.message` on stderr, exit 1. Bare groups with `demandCommand(1, "")` + `showHelpOnFail(true)` (`channel`, `user`, `files`, `schedule`; cli.ts:6482, 6641, 7758, 8184) reach `.fail` with `msg === null` and print `null`, an empty line and the group's help (measured), exit 1; bare `auth` prints its help on stderr and exits **0** (cli.ts:8653). `main().catch` does the same for anything else (ts/cli.ts:8915-8918). Many handlers catch first and print `friendlySlackError(e)` (cli.ts:1210-1240: maps `missing_scope`, `invalid_name`, `already_reacted`, `no_reaction`, `message_not_found`, `channel_not_found`), then `exit(1)`. | ts/cli.ts:6142-6151 | stderr | every command | partial: rs/src/cli.rs:97 `fail` (handler errors only); usage errors are handed back |
| G14 | **`--help` / usage text.** Generated by yargs from the command tree: wrapped at 80 columns off a TTY and at the terminal width on one; the global options listed on every page; `[aliases: …]`, `[default: …]`, `[choices: …]`, `[required]`; **localised by y18n from `LC_ALL`/`LC_MESSAGES`/`LANG`/`LANGUAGE`** (measured: `LANG=ja_JP.UTF-8` prints `オプション:` and a Japanese "not enough arguments" error; `de_DE` prints `Optionen:`). | yargs; ts/cli.ts:6135-8913 | env | every command | hands back |
| G15 | **`--version`**: package.json `version`. | yargs | package.json | `slack --version` (and `slack <cmd> --version`) | `slack --version` alone: rs/src/main.rs:41 prints `CARGO_PKG_VERSION`, which the release must keep equal to package.json |
| G16 | **Confirm-hash gate.** `safetyCode(...parts)` = first 4 hex chars of SHA-256 of the parts joined by `\n`. Without `--code` (or with a wrong one), `requireCode` prints the preview lines to **stdout**, then the quiet-hours line (G17) to stdout, then `Code mismatch (got X, expected Y)` (only when a code was given) and `Rerun with --code=Y` to **stderr**; exit 1. Nothing is persisted: the code is recomputed from the inputs, so a test can precompute it. | ts/cli.ts:1167-1169, 1267-1290; 25 call sites (1104, 1758, 1818, 1969, 2111, 2130, 2700, 2711, 3854, 4132, 4776, 5110, 5430, 5510, 5590, 5788, 5818, 5850, 5876, 6305, 6344, 6451, 7060, 8444, 8471) | stdout/stderr, SHA-256 | send, reply, edit, tick, delete, ask (post/void/edit/reask), poll, pinlog new/set/note, schedule send/rm, upload, lists create/add/set/share, channel invite/create/rename, outbox flush, drafts edit/delete, todos add/done/edit/rm. Not gated: react, drafts new, todo set/flag, pinlog pin, inbox nudge | not done (rs/src/legacy.rs:108 has a `sha256_hex`) |
| G17 | **Quiet hours.** `quietHoursNotice(when, recipientTz)`: `🕐 <en-GB Intl date> (<tz>, recipient|sender — recipient's timezone unknown)` and, between `SLACK_QUIET_START` (23) and `SLACK_QUIET_END` (8) in `SLACK_QUIET_TZ` (Asia/Tokyo) or the recipient's zone, a `⚠ QUIET HOURS …` line. Recipient zone only for DMs: `recipientTzFor` → `imCounterpart` → `users.info` `tz` (cached). `schedule send` judges `post_at`, not now. An invalid `SLACK_QUIET_TZ` makes `Intl` throw and suppresses the line entirely (useful to pin parity cases). | ts/quietHours.ts:35-81; ts/cli.ts:1249-1265, 1280, 1914 (pinlog) | clock, env, users.info | every confirm gate; pinlog writes | not done |
| G18 | **Sent log + attribution.** Every send/ask/edit/poll that posts appends a row to SQLite `$SLACK_HUB_SENT_DB` or `~/.config/slack-cli/sent.sqlite` (chmod 600, schema at sentlog.ts:226) and attaches Slack `metadata` `{event_type: "slack_hub_sent", event_payload: {kind, pid, host, cwd, agent_pid?, git_branch?, cli?, session_id?}}` to the post. Attribution walks up to 12 ancestors with `ps -o ppid=,comm= -p <pid>` looking for `claude`, `codex`, … , runs `git rev-parse --abbrev-ref HEAD`, reads `SLACK_HUB_AGENT_{CLI,PID,SESSION}`, `AI_AGENT`, `CLAUDECODE`, `CLAUDE_PID`, `CLAUDE_CODE_SESSION_ID`, `SLACK_HUB_IDENTITY`. `SLACK_HUB_ATTRIBUTION=0/off/false/no` turns both off. Fail-soft. Written by send/reply (kind `send`), edit/tick (`edit`), ask, poll and pinlog writes — not by delete, react, schedule or outbox flush. Read by `sent`, `ask --ls/--pending/--push` (opening it **creates** the file, so even these reads leave a 20480-byte sent.sqlite); `markAsk*` update rows. | ts/sentlog.ts:83-494; ts/cli.ts:1479-1491 | sent.sqlite, `ps`, `git`, hostname, env | send, reply, ask, poll, edit, tick, pinlog new/set/note; readers: sent, ask --ls/--pending | not done |
| G19 | **URL guard.** `guardUrlBoundaries(text, allowAdjacent, …, {sides, markdown})` throws when a bare URL touches a non-space character (Slack would swallow it into the link); `--allow-url-adjacent` downgrades to a warning; `--fix-urls` (`fixUrlBoundaries`) inserts spaces first (send, edit). | ts/urlGuard.ts:95-209; call sites cli.ts:1717, 1945-1947, 2069-2070, 2508, 3816, 4121, 5087, 5386, 5535, 5972, 6019, 7049, 8411, 8437 | — | send, reply, edit, tick, pinlog new/set/note, ask, ask --edit, poll, schedule send, upload --comment, outbox flush, drafts new/edit | not done |
| G20 | **Argument escapes.** `unescapeArg`: `\n`, `\t`, `\\` and the same with `¥` (U+00A5) in message arguments. | ts/escapes.ts:32-59; cli.ts:1886, 2507, 3721-3722, 3792, 4085, 4093 | — | send/reply, ask, poll, pinlog | not done |
| G21 | **stdin as the message** (`-`): `isStdinArg`/`stdinText` read all of stdin. | ts/cli.ts:2864-2889; 6014, 6857, 6996 | stdin | send, reply, outbox add | not done |
| G22 | **Redaction.** (a) `redact()` — gitleaks v8.30.1 rules (ts/vendor/gitleaks.toml, Go regex converted to JS by `goToJs`) plus `OWN_RULES`, with keyword prefilter and Shannon-entropy thresholds — on every text written to `.slack-hub/inbox|outbox|sent` files: 222 rules using lookbehind, scoped flags and `\p{…}`, spans in UTF-16 units. (b) `maskSecrets` (one regex, `abcd…(N masked)`) on preview/echo lines. | ts/redact.ts:35-225; ts/inbox.ts:13; ts/format.ts:478; cli.ts:1099, 1540, 2713, 3856, 5112 | vendored TOML | (a) stream --inbox, outbox add, inbox ls; (b) gates of send/ask/poll, thread lines | not done |
| G23 | **Lane prefix and scope settings.** `readSettings(findScope())`: nearest `.slack-hub/settings.yml` + `settings.local.yml` (Bun.YAML) → `prefix`, `channel`, `as_bot`, `subscriptions`, `restrict_to_subscriptions`, `auto_subscribe`, `nudge_after_min`, `owner`. `applyPrefix` prepends the prefix (reply, outbox flush); `keepLanePrefix` keeps it on edit/tick; `isRestricted` limits edit/reply/outbox flush to subscribed threads (exit 2). These files, and inbox/outbox/sent entries, are written with **`Bun.YAML.stringify`** (quirks: a key `n` is quoted, a nested map's key line ends in a space, ts strings and `yes` are quoted). | ts/scope.ts:33-47, 200-256, 320-348, 449-475; ts/tick.ts; cli.ts:1707, 5955-5975, 6880, 7045 | settings files, `scopes` registry (`~/.config/slack-hub/scopes`) | reply, edit, tick, outbox, alias, inbox, init, stream --inbox | not done |
| G24 | **Locales.** (a) yargs strings (G14). (b) Language packs `locales/<lang>.json` in the package, overridden key by key by `.slack-hub/locales/<lang>.json` (mtime-cached), for the text `ask`/`poll` post and for `choice_patterns` (JS regex, flags `iu`). Language choice: `--lang`, `SLACK_HUB_LANG`, the answerers' Slack `locale` (users.info), the question's script, the system locale (`LC_ALL`/`LC_MESSAGES`/`LANG`), else `ja`. (c) `TZ` decides every local timestamp the CLI prints. | ts/locales.ts:1-110; locales/en.json, ja.json; ts/ask.ts; ts/choiceHint.ts | package dir, scope dir, env | ask, poll, choice hints on send/reply; all timestamp output | not done (only `TZ` via chrono for search/news) |
| G25 | **Lookup cache.** `~/.config/slack-cli/cache.json`, users and channels per team for 1 h, fail-soft; `--no-cache` on `todo`/`mytodo` turns it off. | ts/cache.ts:22-117; cli.ts:8020, 8114 | cache.json | everything that resolves names | done: rs/src/cache.rs (users; channels keyed but unused) |
| G26 | **Rate limits and HTTP errors.** `withRateLimitWait` (G3), `Slack error on <method>?<query>: <code>`, the xoxc-/xoxb-specific messages, session-API variants (`callSession`: `… requires a desktop app session token (xoxc-)`). Transport failures and non-JSON bodies surface **bun's own error text**. | ts/slack.ts:60-180 | network | every Slack call | GET done (api.rs); POST/session/multipart not |
| G27 | **Rust-only switches.** `SLACK_HUB_NO_NATIVE=1` hands everything back; `SLACK_HUB_PACKAGE_ROOT` locates the JS. | rs/src/main.rs:30, js_fallback.rs:27 | env | — | done |

## 2. Command inventory

### 2.1 Every command, one line each

`W` = in the write set of ts/botIntent.ts:13 (bot-intent and user-session
refusals apply); `gate` = confirm-hash gate (G16); `log` = writes the sent
log (G18); `mw-exempt` = skips the global middleware (G9). Effort: S < 1 day,
M 1-3 days, L ~1 week, XL more, for one agent including parity cases. Detail,
options and Slack methods per command: 2.2-2.5.

| Command | Aliases | cli.ts | W | Gate | Log | Long-running / interactive | Platform | Effort | Pkg |
|---|---|---|---|---|---|---|---|---|---|
| `agent status <target> <status>` | | agent.ts:120 | | | | | | S | P15 |
| `agent run <target> -- cmd…` | | agent.ts:128 | | | | child process, heartbeat timer, signal forwarding | signal numbers | M | P15 |
| `read [target]` | `msgs` | 6207 | | | | | | M | P5 |
| `thread <target> <ts>` | | 6227 | | | | | | M (channel-ID text mode native) | P5 |
| `channel ls` | `channels`/`ch`; `list` | 6246 | | | | | | S | P3 |
| `channel get <channel>` | | 6259 | | | | | | S | P3 |
| `channel invite <channel> <users..>` | | 6284 | W | gate | | | | M | P6 |
| `channel create <name>` | `new` | 6326 | W | gate | | | | M | P6 |
| `channel rename <channel> <new-name>` | `mv` | 6399 | W | gate | | | | M | P6 |
| `user ls` | `usr`; `list` | 6489 | | | | | local zone name (`Intl`) | M | P3 |
| `user get <user>` | | 6598 | | | | | local zone name | M | P3 |
| `news` | | 6644 | | | | | TZ | native | — |
| `search <query>` | | 6652 | | | | | | native | — |
| `send <target> <message>` | | 6663 | W | gate | log | stdin `-` | `ps`/`git` (attribution) | XL | P4 |
| `init [dir]` | | 6699 | | | | | | M | P8 |
| `alias ls` | `list` | 6720 | | | | | | S | P8 |
| `alias set <name> <target>` | | 6735 | | | | | | M | P8 |
| `alias unset <name>` | `rm` | 6771 | | | | | | S | P8 |
| `alias who <channel> <ts>` | | 6792 | | | | | | S | P8 |
| `alias import <tsv>` | | 6806 | | | | | | M | P8 |
| `reply [dest] [message]` | | 6837 | W | gate | log | stdin `-` | as send | M | P7 |
| `inbox ls` | `list` | 6894 | | | | | | S | P8 |
| `inbox listen` | | 6904 | | | | polls every 500 ms until `--timeout` | | M | P15 |
| `inbox nudge` | | 6934 | W | | | | file mtimes | M | P8 |
| `done <ref..>` | | 6970 | | | | | | S | P8 |
| `outbox add <dest> <message>` | | 6989 | | | | stdin `-` | | M (+ redaction) | P8 |
| `outbox ls` | `list` | 7004 | | | | | | S | P8 |
| `outbox flush` | | 7012 | W | gate (one per batch) | | | | L | P8 |
| `ask <target> <question> [choices..]` (post) | | 7081 | W | gate | log | reaction seed gap 1.1 s | `ps`/`git` | L | P9 |
| `ask … --wait` | | 7081 | W | gate | log | polling loop until answer/timeout | | XL | P9 |
| `ask --waitFor=<link>` / `ask collect <link>` | | 7081 (verb: 7315) | W | | marks | polling (`--timeout 0` = one look) | | (with --wait) | P9 |
| `ask --void=<link>…` / `ask void <link…>` | | 7081 (verb: 7286) | W | gate | | | | M | P9 |
| `ask --void=<link> --reask …` | | 7081 (7246) | W | gate | log | | | M | P9 |
| `ask --edit=<link> …` | | 7081 (7220) | W | gate | | seed gap | | M | P9 |
| `ask --ls` | | 7081 (7136) | read mode | | reads (creates the file) | | | M | P10 |
| `ask --pending [--undelivered]` | | 7081 (7144) | read mode | | reads | | pid liveness (`kill 0`, `ps -o lstart=`) | L | P10 |
| `ask --pending --push` | | 7081 | W | | marks | spawns `ay` and `slack ask --waitFor` | `/proc`, `ps` | L | P10 |
| `ask --pending --push --watch` | | 7081 | W | | marks | never exits; relay WebSocket/SSE | | L | P15 |
| `poll [target] [question] [choices..]` | `vote` | 7447 | W | gate | log | seed gap | `ps`/`git` | M | P9 |
| `poll --results=<link>` / `--close=<link>` | `vote` | 7447 (7489) | W | | | | | M | P9 |
| `sent [query]` | | 7569 | mw-exempt | | reads (creates the file) | | SQLite | M | P8 |
| `doctor` | | 7619 | | | | | | S | P7 |
| `schedule send <target> <message>` | | 7639 | W | gate | | | `Intl` sv-SE zone names | L | P7 |
| `schedule ls` | `list` | 7707 | | | | | | S | P7 |
| `schedule rm <target> <id>` | | 7728 | W | gate | | | | M | P7 |
| `edit <target> <newText>` | | 7762 | W | gate | log | | | L | P7 |
| `tick <target> [n]` | | 7777 | W | gate | log | | | S | P7 |
| `delete <target>` | | 7788 | W | gate | | | | M | P7 |
| `pinlog new <channel> [state] [reason]` | | 7854 | W | gate | log | stdin (`--file -`) | | M | P11 |
| `pinlog set <board> [state] [reason]` | | 7889 | W | gate | log | lock file | `kill(pid,0)` | L | P11 |
| `pinlog note <board> <reason>` | | 7931 | W | gate | log | lock file | | S | P11 |
| `pinlog get <board>` | `show` | 7952 | | | | | | S | P11 |
| `pinlog ls <channel>` | `list` | 7964 | | | | | | S | P11 |
| `pinlog pin <board>` (hidden) | | 7976 | W | | | | | S | P11 |
| `react <target> <emoji>` | | 7991 | W | none | | | | S | P7 |
| `todo ls` | `list` | 8022 | | | | 429 backoff | | S | P11 |
| `todo set <target> <state>` | | 8034 | W | | | | | S | P11 |
| `todo flag <target> <flag>` | | 8057 | W | | | | | S | P11 |
| `todo doctor` | | 8087 | not in W (but `--fix` writes) | | | | | M | P11 |
| `mytodo ls` | `list` | 8116 | | | | | | S | P11 |
| `upload <target> <file..>` | | 8127 | W | gate | | | | L | P6 |
| `files ls` | `list` | 8163 | | | | | | S | P6 |
| `lists <ref>` (`$0`) | | 8273 | | | | | | M | P12 |
| `lists create <name>` | | 8192 | W | gate | | | | M | P12 |
| `lists add <list> <text>` | | 8211 | W | gate | | | | M | P12 |
| `lists set <list> <row>` | | 8230 | W | gate | | | | M | P12 |
| `lists share <list>` | | 8251 | W | gate | | | | S | P12 |
| `download <ref> [dest]` | | 8295 | | | | | | M | P6 |
| `dump` | | 8305 | | | | | | S | P5 |
| `todos ls` | `$0`, `list` | 8319 | | | | | | M | P12 |
| `todos add <target>` | | 8334 | W | gate | | | | M | P12 |
| `todos done <target>` | `complete` | 8347 | W | gate | | | | S | P12 |
| `todos edit <target>` | | 8358 | W | gate | | | | S | P12 |
| `todos rm <target>` | `remove`, `delete` | 8376 | W | gate | | | | S | P12 |
| `drafts ls` | `$0`, `list` | 8391 | | | | | | M | P12 |
| `drafts new <channel> [text..]` | `save` | 8399 | W | none | | | | S | P12 |
| `drafts get <id>` | | 8418 | | | | | | S | P12 |
| `drafts edit <id> [text..]` | `update` | 8426 | W | gate | | | | M | P12 |
| `drafts delete <id>` | `rm` | 8458 | W | gate | | | | S | P12 |
| `auth` (bare: help, exit 0) | | 8484 | mw-exempt | | | | | S | P13 |
| `auth token` | | 8488 | mw-exempt | | | stdin; TTY wizard | | M | P13 (TTY: P14) |
| `auth env` | | 8505 | mw-exempt | | | | | S | P13 |
| `auth app` | | 8525 | mw-exempt | | | readline always | | M | P14 |
| `auth login` (wizard) / hidden `login` | | 8533 / 8891 | mw-exempt | | | TTY menu, `[y/N]`, stdin | Slack desktop LevelDB, browser stores | XL | P13 (`--token`, stdin) / P14 (rest) |
| `auth login chrome` | | 8537 | mw-exempt | | | profile prompt | Chrome LevelDB; macOS Keychain | L | P14 |
| `auth login firefox` | | 8546 | mw-exempt | | | prompts | Firefox profiles.ini/cookies.sqlite | M | P14 |
| `auth tokens` | | 8585 | mw-exempt | | | | | S | P13 |
| `auth save` | | 8591 | mw-exempt | | | | chmod (not win32) | S | P13 |
| `auth ls` | `status` | 8602 | mw-exempt | | | | | S | P13 |
| `auth use <name>` | | 8608 | mw-exempt | | | | | S | P13 |
| `auth logout <name>` | `rm`, `remove` | 8620 | mw-exempt | | | | | S | P13 |
| `auth cookie` | `chrome` | 8629 | mw-exempt | | | prompts | Chrome cookie DB: peanuts/libsecret (Linux), Keychain (macOS), DPAPI/elevation (Windows) | L (unix) / XL (win) | P14 |
| `auth firefox` | | 8644 | mw-exempt | | | prompts | Firefox | M | P14 |
| `relay init [dir]` | | 8660 | mw-exempt | | | | | S | P13 |
| `relay health` | | 8682 | mw-exempt | | | | | S | P13 |
| `stream` | | 8696 | | | | long-running poll loop, relay WS/SSE, state + lock files, signals | | XL | P15 |
| `tail [target]` | | 8861 | | | | runs until SIGINT/timeout; RTM websocket | | L | P15 |

Groups without a handler of their own: `agent`, `channel`, `user`, `alias`,
`inbox`, `outbox`, `schedule`, `pinlog`, `todo`, `mytodo`, `files`, `relay`
(usage error: message — `null` for those with `demandCommand(1, "")` —,
empty line, help on stderr, exit 1), and `auth login` as a group of `chrome`
and `firefox`.

### 2.2 Reading, channels, users, files, Lists, To-dos, drafts

Line numbers are those of the command-name line in ts/cli.ts (the `.command(` call is one line above). `*` marks an internal session method sent through `postSession` (ts/slack.ts:172): a form-encoded POST whose body also carries `token=…`, with session-only error texts (slack.ts:155-165). All other GETs go through `get` (slack.ts:182, query string as URLSearchParams) and all other POSTs through `post` (slack.ts:187, JSON body). Both run inside `withRateLimitWait`. "cache.json" means `~/.config/slack-cli/cache.json`, written through `userHandleCached` (ts/todo.ts:306); the first lookup also costs one `auth.test` (`cacheScope`, todo.ts:276). Global options (-w, --as-user, -h, --version) are left out.

| Command (aliases) | Registered | Handler | Options | Slack API methods | Local files | Interactive / long-running | Platform | Effort |
|---|---|---|---|---|---|---|---|---|
| `read [target]` (`msgs`) | cli.ts:6207 | inline 6215-6224 → `cmdMsgsTarget` cli.ts:428, `cmdThread` 479 (alias with thread_ts), `cmdMsgs` 507 (no target) | `[target] str`; `-n/--limit num=20`; `--format str{text,jsonl}=text`; `--json bool=false`; `--unreplied bool=false` | target: `resolveChannel` (see Shared), `conversations.history` GET (or `conversations.replies` for a permalink with thread_ts); `--unreplied`: `auth.test` + `conversations.replies` (limit 200) per thread parent (`filterUnreplied` 407). No target: `conversations.list` (all types, paged) + `conversations.history` limit=5 per channel (top 10 by `updated`) + `users.info` | cache.json (text mode); alias lookup reads `.slack-hub/settings.yml` + `settings.local.yml` (nearest scope, then global `~/.config/slack-hub/`) via `lookupAlias` scope.ts:276 | rate-limit sleeps only | — | M |
| `thread <target> <ts>` | cli.ts:6227 | `cmdThread` cli.ts:479 (`wholeThread` 467, `tsvLine` 458, `parseInputTs` 276) | `<target> str`, `<ts> str` (Slack ts or ISO `2026-05-11T06:01:04.000100`); `-n/--limit num=100`; `--format str{text,jsonl,tsv}=text`; `--json bool=false`; `--since str` | `resolveChannel`; `conversations.replies` GET (`limit`), or every page by cursor (limit 200, at most 200 pages) for `--since`/tsv; `users.info` | cache.json (text) | — | — | M (channel-ID text mode already native; still to do: #name/@user/permalink targets, ISO ts, jsonl, tsv, --since, `-n5`) |
| `channel` (`channels`, `ch`) | cli.ts:6242 | group: `demandCommand(1,"")` + `showHelpOnFail(true)` 6480-6481 (bare: `null`, empty line, help on stderr, exit 1) | — | — | — | — | — | S (group plus usage path) |
| `channel ls` (`list`) | cli.ts:6246 | `cmdChannels` cli.ts:583 | `-n/--limit num=200`; `-f/--filter str`; `--all bool=false`; `--format str{text,jsonl}=text`; `--json bool=false` | `conversations.list` GET types=public_channel,private_channel,im,mpim limit=200, paged (`listConversations` slack.ts:725) | — | — | — | S |
| `channel get <channel>` | cli.ts:6259 | inline 6262-6280 | `<channel> str` (a bare word gets a `#` unless it starts with `#@CGD`) | `resolveChannel`; `conversations.info` GET | — | — | — | S |
| `channel invite <channel> <users..>` | cli.ts:6284 | inline 6290-6323 | `<channel> str`, `<users..> str[]`; `--code str` | `resolveChannel`; `resolveUserId` for refs not matching `/^[UW][A-Z0-9]{2,}$/`; `auth.test` (`selfIdentity`, reads X-OAuth-Scopes header, no rate-limit wait); `conversations.info` (`destLabel` 1426) + `users.info`; `conversations.invite` POST JSON (`users` comma-joined). `already_in_channel` counts as success | — | confirm gate | — | M |
| `channel create <name>` (`new`) | cli.ts:6326 | inline 6332-6396 | `<name> str` (leading `#` stripped, lowercased); `--private bool=false`; `--invite str[]=[]`; `--code str` | `auth.test` (self); `conversations.create` POST JSON `{name,is_private}`; then per invite: `resolveUserId`, `users.info` (guest warnings), `conversations.invite` POST JSON | — | confirm gate | — | M |
| `channel rename <channel> <new-name>` (`mv`) | cli.ts:6399 | inline 6406-6478 | `<channel> str`, `<new-name> str`; `--dry-run bool=false`; `--code str` | `resolveChannel`; `conversations.info` GET (fail-soft except `channel_not_found`); `auth.test` (self); `conversations.rename` POST JSON (mock has no default for it: inline fixture needed). Error codes mapped to hints 6460-6469 | — | confirm gate | — | M |
| `user` (`usr`) | cli.ts:6485 | group 6640-6641 | — | — | — | — | — | S |
| `user ls` (`list`) | cli.ts:6489 | inline 6497-6595 | `-n/--limit num=200`; `-f/--filter str`; `--format str{text,jsonl,yaml}=text`; `--json bool=false`; `--external bool=false` | `users.list` GET paged (slack.ts:1110); `--external`: `conversations.list` + `conversations.members` GET paged per ext-shared channel + `users.info` per extra id | — | — | text mode compares `u.tz` with `Intl…resolvedOptions().timeZone` (the IANA zone from TZ, or the OS) | M |
| `user get <user>` | cli.ts:6598 | inline 6600-6638 | `<user> str` (`@` added if missing) | `resolveUserId` (slack.ts:945: `auth.test`, `users.list` paged, `conversations.list` types=im paged, up to 200 `users.info`); `users.info` | — | — | same local-zone comparison | M |
| `news` | cli.ts:6644 | `cmdNews` cli.ts:541 | `-l/--limit num=20` | `search.messages` GET `to:me` page 1; `users.info` | cache.json | — | local-day grouping (TZ) | done (native, rs/src/news.rs); hand-back forms remain: `-l5`, POSIX TZ, settings.yml |
| `search <query>` | cli.ts:6652 | `cmdSearch` cli.ts:633 | `<query> str`; `-n/--count num=100`; `--json bool=false` | `search.messages` GET paged (`searchAll` slack.ts:470); `users.info`; bot-token fallback to a same-team user profile (`findUserTokenProfile` 625) | cache.json | — | — | done (native, rs/src/search.rs); hand-back forms remain: `-n10`, `-n=10`, `--count -1`, settings.yml |
| `dump` | cli.ts:8305 | `cmdDump` cli.ts:796 | `-d/--days num=7`; `-l/--limit num=200`; `-f/--filter str` | `conversations.list` (all types, paged); `conversations.history` limit per member channel (not IM/MPIM); `users.info` (`displayUser` → `userName`: in-process Map only, no cache.json). Passes no cookie: the `-w` profile's cookie is never used (same bug as `news`) | — | — | cutoff = `Date.now()` − days; `[YYYY-MM-DD HH:MM]` in local time (`formatYmdHm` format.ts:457) | S |
| `files` | cli.ts:8159 | group 8183-8185 | — | — | — | — | — | S |
| `files ls` (`list`) | cli.ts:8163 | `cmdFilesList` cli.ts:5609 | `-l/--limit num=100`; `-t/--type str`; `-c/--channel str`; `-u/--user str`; `--format str{text,jsonl}=text`; `--json bool=false` | optional `resolveChannel`; `files.list` GET count=200, paged by page number until `paging.pages` | — | — | — | S |
| `download <ref> [dest]` | cli.ts:8295 | `cmdDownload` cli.ts:5899 | `<ref> str` (F-id or `/files/<U>/<F>/` permalink); `[dest] str` | `files.info` GET; then a raw `fetch(url_private_download \|\| url_private)` with `Authorization: Bearer` and `Cookie: d=` (when a cookie exists): not `/api/`, not rate-limit-wrapped, binary body | writes `dest`, `dest/<basename(name)>` when dest is a directory, or `./<name>` (cwd) | — | `path.basename`/`join` separators | M |
| `upload <target> <file..>` | cli.ts:8127 | inline 8139-8155 → `cmdUpload` cli.ts:5534 | `<target> str`, `<file..> str[]`; `--title str`; `--comment str`; `--allow-url-adjacent bool=false`; `--code str`; `--channel-id str`; `--user-id str`; `--as-bot bool=false` | target via `parseTargetThread` (1327; a bare alias name reads settings.yml); `conversations.open` POST (`--user-id`) or `resolveChannel`; `auth.test` (self, memoised `selfLookup` 1468); `conversations.info` (self-DM warning, `isSelfDmChannel` 2430); per file: `files.getUploadURLExternal` GET (filename, length), raw POST of the bytes `application/octet-stream` to `upload_url`, `files.completeUploadExternal` POST JSON | reads the local files (`existsSync`, `statSync`, `readFileSync`) relative to cwd; settings.yml for alias targets | confirm gate | `basename` | L |
| `lists` | cli.ts:8188 | group; default `$0 <ref>` | — | — | — | — | — | — |
| `lists <ref>` (`$0`) | cli.ts:8273 | inline 8282-8292 → `cmdLists` cli.ts:5678 | `<ref> str` (F-id or list URL); `-l/--limit num=100`; `--format str{text,jsonl}=text`; `--json bool=false`; `--as-bot bool=false` | user session: `lists.records.list`* (form; slack.ts:438), paged by cursor; `--as-bot`: `slackLists.items.list` POST JSON with the bot token (`resolveBotToken`) | — | — | — | M |
| `lists create <name>` | cli.ts:8192 | `cmdListsCreate` cli.ts:5781 | `<name> str`; `--col str[]=[]` (`name:type`, `name:select:a,b`); `--todo bool=false`; `--code str` | bot token only (`listsBotToken` 5729): `auth.test` raw (scopes header, `requireListsWrite` 5743), `auth.test` again (self), `slackLists.create` POST JSON, `auth.test` GET (`listUrl` 5759) | — | confirm gate | — | M |
| `lists add <list> <text>` | cli.ts:8211 | `cmdListsAdd` cli.ts:5807 | `<list> str`, `<text> str`; `--set str[]=[]` (`col=value`); `--code str` | bot: `auth.test` (scopes), `slackLists.items.list` POST JSON `{list_id,limit:1,include_list:true}`, `auth.test` (self), `slackLists.items.create` POST JSON | — | confirm gate | — | M |
| `lists set <list> <row>` | cli.ts:8230 | `cmdListsSet` cli.ts:5834 | `<list> str`, `<row> str`; `--set str[]=[]`; `--done bool` (`--no-done` unchecks; no default); `--code str` | bot: `auth.test` (scopes), `slackLists.items.list` (schema), `auth.test` (self), `slackLists.items.update` POST JSON | — | confirm gate | — | M |
| `lists share <list>` | cli.ts:8251 | `cmdListsShare` cli.ts:5866 | `<list> str`; `--user str[]=[]`; `--channel str[]=[]`; `--level str{read,write,owner}=write`; `--code str` | bot: `auth.test` (scopes), `auth.test` (self), `slackLists.access.set` POST JSON | — | confirm gate | — | S |
| `todos` (default `ls`) | cli.ts:8316 | group; `$0` = ls | — | — | — | — | — | — |
| `todos ls` (`$0`, `list`) | cli.ts:8319 | inline 8326-8331 → `cmdTodos` cli.ts:947 | `--filter str{todo,saved,completed,archived}=todo`; `-n/--limit num=50` (not a whole number ≥ 1 → exit 2, 8326-8329); `--json bool=false` | `saved.list`* (form) paged up to 20 pages of 50; `auth.test` raw (`authScopes`, for the team URL); `conversations.replies` limit=1 per item; `conversations.info`* (`buildChLabelResolver` 866) + `users.info` (no cookie); `users.info` (`userName`) | — | — | `OVERDUE` against `Date.now()`; due dates in local time (`formatYmdHm`) | M |
| `todos add <target>` | cli.ts:8334 | `cmdTodosWrite` cli.ts:1062 (`kind:"add"`) | `<target> str` (permalink or `#chan:<ts>`, `splitRefTs` 1292); `--due str` (ISO or unix, `todoDue` 5335 → exit 2 on parse failure); `--saved bool=false`; `--code str` | `resolveChannel`; `saved.list`* across filters (`findSavedItem` 1026, cap 20 pages); `auth.test` raw; `conversations.info`*; `conversations.replies`; `users.info`; `saved.add`* | — | confirm gate | due shown by `fmtPostAt` 5357 (Intl sv-SE plus a short zone name, and ISO) | M |
| `todos done <target>` (`complete`) | cli.ts:8347 | `cmdTodosWrite` (`kind:"done"`) | `<target> str`; `--undo bool=false`; `--code str` | as `add`, then `saved.update`* `mark=completed\|uncompleted` | — | confirm gate | — | S (on top of add) |
| `todos edit <target>` | cli.ts:8358 | `cmdTodosWrite` (`kind:"edit"`) | `<target> str`; `--due str` (`none` clears it); `--todo bool`; `--saved bool` (`.conflicts("todo","saved")`); `--code str` | as `add`, then `saved.update`* (todo_state, date_due) | — | confirm gate | fmtPostAt | S |
| `todos rm <target>` (`remove`, `delete`) | cli.ts:8376 | `cmdTodosWrite` (`kind:"rm"`) | `<target> str`; `--code str` | as `add`, then `saved.delete`* | — | confirm gate | — | S |
| `drafts` (default `ls`) | cli.ts:8387 | group | — | — | — | — | — | — |
| `drafts ls` (`$0`, `list`) | cli.ts:8391 | `cmdDrafts` cli.ts:908 | `-a/--all bool=false` | `drafts.list`*; `auth.test`* (`authTestSession` slack.ts:1270); `conversations.info`* per channel; `users.info` (no cookie) | — | — | `formatYmdHmsUtc` (UTC) | M |
| `drafts new <channel> [text..]` (`save`) | cli.ts:8399 | inline 8404-8416 | `<channel> str`, `[text..] str[]=[]` (joined with spaces; empty → usage text, exit 2); `--allow-url-adjacent bool=false` | `resolveChannel`; `drafts.create`* (form: `client_msg_id`=`randomUUID()`, destinations/blocks JSON strings built by `linkifyRichText` urlGuard.ts:156) | — | no gate (a write without a confirm code) | — | S |
| `drafts get <id>` | cli.ts:8418 | `cmdDraftGet` cli.ts:1139 | `<id> str` | `drafts.list`*; `auth.test`*; `conversations.info`*; `users.info` | — | — | UTC stamps | S |
| `drafts edit <id> [text..]` (`update`) | cli.ts:8426 | inline 8433-8456 | `<id> str`, `[text..] str[]=[]`; `--code str`; `--allow-url-adjacent bool=false` | `drafts.list`*; `auth.test` raw (self); `drafts.update`* (`client_last_updated_ts` = `(Date.now()/1000).toFixed(6)`) | — | confirm gate | — | M |
| `drafts delete <id>` (`rm`) | cli.ts:8458 | inline 8463-8481 | `<id> str`; `--code str` | `drafts.list`*; `auth.test` raw (self); `drafts.delete`* (`client_last_updated_ts` = now) | — | confirm gate | — | S |

None of these commands prompts, reads stdin, opens a websocket or runs a server. The only waiting is rate-limit sleeps: `withRateLimitWait` (slack.ts:60) and, around `users.info`, `withRateLimitRetry` (in todo.ts), which does not sleep under a test environment.

#### Global behaviours, by group

- **Read-only** (never refused by `botIntentRefusal` or `userSessionRefusal`): read/msgs, thread, channel ls/get, user ls/get, news, search, dump, files ls, download, `lists <ref>`, todos ls, drafts ls/get. ts/botIntent.ts:13-22 `WRITES` lists **channel invite/create/new/rename/mv** (`channels`/`ch` folded by `TOP_ALIAS`), **upload**, **lists create/add/set/share**, **todos add/done/complete/edit/rm/remove/delete** and **drafts new/save/edit/update/delete/rm**. `isReadMode` concerns `ask` only.
- **`--as-bot`** exists only on `upload` and `lists <ref>` here. The middleware's `@bot` identity sets `argv["as-bot"]` only when the option is defined (cli.ts:6157). Lists writes always use `resolveBotToken()` (profiles.ts) whatever the identity, and exit 1 with a hint when there is none (cli.ts:5729-5741).
- **Confirm-hash gate** (`safetyCode` cli.ts:1167 = first 4 hex of sha256 of the parts joined with `\n`; `requireCode` cli.ts:1267 prints the preview on **stdout**, then the quiet-hours clock line on stdout, then `Code mismatch…`/`Rerun with --code=XXXX` on stderr, and exits 1). The parts per command:
  - channel invite: `("channel-invite", channel, ids.join(","), self.userId)`
  - channel create: `(name, String(private), invites.join(","), self)`
  - channel rename: `("rename", id, newName, self)`
  - upload: `(channelId, ...[fp, title]*, self)`
  - lists create: `("lists-create", name, JSON.stringify(schema), String(todo), self)`
  - lists add: `("lists-add", listId, JSON.stringify(fields), self)`
  - lists set: `("lists-set", listId, row, JSON.stringify(cells), self)`
  - lists share: `("lists-share", listId, level, who, self)`
  - todos write: `("todos", JSON.stringify(op), channel, ts, me)`
  - drafts edit: `(prevText, text, self)`
  - drafts delete: `(id, prevText, self)`

  `drafts new` has **no** gate. `self` comes from `authScopes` (slack.ts:236): a raw fetch that reads the `x-oauth-scopes` response header, is **not** inside `withRateLimitWait`, and is caught to `null` ("(unknown — auth.test failed)").
- **Quiet hours**: every gate here calls `quietHoursNotice(new Date(), undefined)`, so the line uses `SLACK_QUIET_TZ` (default Asia/Tokyo) and the `en-GB` `Intl` stamp. No command in this group looks up a recipient's zone (only send/ask/poll pass `recipientTzFor`).
- **Sent-log**: none of these commands writes it.
- **Redaction**: `maskSecrets` (format.ts:478) in the todos-write preview line only; ts/redact.ts is not used here.
- **URL guard**: `upload --comment` (`guardUrlBoundaries` full: throws, or warns with `--allow-url-adjacent`); `drafts new/edit` (`sides:["after"], markdown:false`). Drafts also build rich text with `linkifyRichText`.
- **settings.yml / scope**: only alias lookups (`read <alias>`, and `upload`'s bare-name target through `parseTargetThread` → `lookupAlias`). No lane prefix is applied here. rs/src/config.rs hands back whenever a settings.yml exists, so alias forms need the settings.yml reader first.
- **Output modes**:
  - Compact `JSON.stringify` per line (jsonl): read/thread `slimMsg` (cli.ts:366); channel ls (raw object); user ls (raw); files ls (picked fields `?? null`); lists (raw records); todos `--json` (TodoItem spread plus done/permalink/user/text).
  - Pretty `JSON.stringify(v,null,2)`: search `--json` only.
  - tsv: thread (`tsvLine`).
  - Hand-rolled yaml: `user ls --format yaml` (inline `yamlVal`, cli.ts:6563-6570).
  - Empty states: todos with `--json` sends "No to-dos." to stderr; drafts prints "No pending drafts…".

#### Parity-test difficulty

- **Already covered by tests/mock.ts**: GET fixtures keyed by method plus sorted params (with a looser method-only fallback); POST defaults for `conversations.open/create/invite`, `files.getUploadURLExternal` (dynamic `upload_url` at `/api/upload-slot`), `upload-slot` and `files.completeUploadExternal`; `__headers` (covers `x-oauth-scopes` for `authScopes`); `__sequence` for paged POSTs (saved.list, lists.records.list, drafts.list); `__whenBodyIncludes` to branch on a body field such as `filter=completed`; `__byAuth` (bot versus user token for lists `--as-bot`).
- **Needs inline fixtures, no mock change**: `conversations.rename`, `conversations.members`, `files.list`, `files.info`, every `*` session method and every `slackLists.*` method. POST lookup ignores the body, so different `saved.list` filters need `__sequence` or `__whenBodyIncludes`.
- **Mock or runner changes needed**:
  1. **download**: `url_private_download` must point at the mock. Fixtures are built before the port is known and `{mock}` is substituted only in files and env (tests/parity/runner.ts:106), so either substitute in fixtures or answer `files.info` dynamically like `getUploadURLExternal`. The mock also needs a non-JSON body on a non-`/api/` path (`__raw` sends a string; truly binary bytes need a base64 raw option). The file written to HOME/work is caught by the HOME snapshot.
  2. **drafts new**: `client_msg_id = randomUUID()` in the body.
  3. **drafts edit/delete**: `client_last_updated_ts = Date.now()` in the body. Both 2 and 3 make the recorded requests differ run to run, so the runner has to normalise those fields (as it does cache.json's `expires`) or PARITY_SELF fails.
  4. **every gate**: the quiet-hours clock line has minute resolution and sits on stdout, so a case flakes across a minute boundary. It needs a normalising rule or an injectable clock (`SLACK_QUIET_*` sets only the window and zone, not "now").
  5. **upload**: the mock records only Authorization and Cookie headers, so Content-Type (`application/octet-stream` for the slot, JSON for complete) goes unchecked. Add `content-type` to the recorded request.
- **Clock-relative output**:
  - `dump` cutoff (Date.now − days): build fixtures relative to `NOW`, as NEWS does.
  - `todos ls` `OVERDUE`.
  - todos gate `fmtPostAt` uses `Intl` sv-SE with a short zone name.
  - TZ is pinned to Asia/Tokyo by the runner, which makes local-time renderings deterministic.
- **Ordinary cases** (no stdin, pty or websocket in this group): files from the case setup (`upload` paths under HOME/work, a directory for `download` dest).

#### Shared helpers seen (needed in Rust as shared infra)

- **Target resolution**:
  - `resolveChannel` slack.ts:1003: permalink, raw ID, `#ID`, bare `U…` → existing-DM scan, `@name` (auth.test self check → existing DM or `conversations.open`; else `searchUsers`), `#name` (paged conversations.list public+private, exclude_archived).
  - `resolveUserId` slack.ts:945, with `searchUsers` 834 (users.list paged, then the IM scan with `CONNECT_SCAN_LIMIT` 200 and per-partner users.info; a rate limit propagates) and `userNotFoundError` 909 (three different texts).
  - `findExistingDm`/`dmWithUser` 754/775, `openDm` 742, `normName`/`memberMatches` 784/795, `isChannelId`/`isUserId` 992/999.
  - `parseSlackPermalink` 968 (URLSearchParams `thread_ts`/`cid`).
- **Target parsing**: `parseTargetThread` cli.ts:1327, `splitRefTs` 1292, `parseInputTs`/`isoToSlackTs` 276/268, `lookupAlias` scope.ts:276.
- **Paging**: `listConversations` slack.ts:725, `listUsers` 1110, `listConversationMembers` 1130, `wholeThread` cli.ts:467 (dedupe by ts, 200-page cap with an error), files.list page-number paging, saved.list cursor paging capped at `TODOS_MAX_PAGES` (cli.ts:944-945), lists cursor paging.
- **Transport**:
  - `postSession`/`callSessionOnce` slack.ts:136-180: form body including `token`, cookie only when given, no xoxc auto-cookie, different error texts.
  - `post` (JSON) for writes.
  - `authScopes` (headers, raw fetch).
  - Raw `fetch` for upload_url and download URLs.
  - `uploadFile` slack.ts:1279.
- **User names**: `userInfoPair` 1076 versus `userName` 1097 (different fallbacks, both swallow errors), `userHandleCached` todo.ts:306 (+ `cacheScope` 276, `withRateLimitRetry`), `displayUser` cli.ts:228, `resolveMentions` format.ts:390, `resolveDateMarkup` 421.
- **Formatting**:
  - `formatMsgLine` cli.ts:281 (already in rs/src/msgfmt.rs), `slimMsg`/`slimFiles` cli.ts:366/350, `tsvLine` 458, `fmtSize` 344.
  - `formatYmdHmsUtc` 241, `formatYmdHm`/`dayLabel` format.ts:457/436, `fmtPostAt` cli.ts:5357, `parsePostAt` 5344.
  - `blocksToText` 847, `draftText`/`draftChannelId` 903/898, `buildChLabelResolver` 866.
  - `stripTerminalControls` 1174, `maskSecrets` format.ts:478.
- **Gates and errors**: `safetyCode`/`requireCode` cli.ts:1167/1267, `selfIdentity`/`selfLookup` 1457/1468, `senderLabel`/`fromLine` 1514/1527, `destLabel` 1426, `isSelfDmChannel` 2430, `friendlySlackError` 1210 (+ `SCOPE_FOR_METHOD` 1188), `quietHoursNotice` quietHours.ts:35.
- **Lists**: lists.ts `parseColumnSpec` 16, `buildListSchema` 39, `parseListSchema` 59, `findColumn` 74, `cellValue` 81, `parseSets` 111, `completedColumn` 120; cli.ts `parseListId` 5656, `listFieldValue` 5664, `listsBotToken` 5729, `requireListsWrite` 5743, `listUrl` 5759, `listColumns` 5769.
- **To-dos**: slackTodos.ts `parseSavedItems` 44, `sortTodos` 62, `isDone` 70, `todoStatus` 76, `messagePermalink` 84; cli.ts `findOrder`/`findSavedItem`/`todoOpLines` 1021/1026/1048, `todoDue` 5335.
- **URL guard**: `guardUrlBoundaries` urlGuard.ts:121, `linkifyRichText` 156, `fixUrlBoundaries` 188.
- **JSON writers**: compact `JSON.stringify` (js.rs has only `stringify_pretty`), JS `String(x)` of any JSON value, `Object.entries` key order (js.rs `key_order`).

#### Hard to make byte-identical

- **UTF-16 semantics**: `purpose.split("\n")[0].slice(0,60)` (channel ls), `raw.slice(0,100)` + `…` (todos ls/write), `padEnd(7)`/`padStart(9)` (files ls), `(p.col.name\|\|key).padEnd(8)` (lists gates). These need UTF-16 slicing and padding that splits surrogate pairs exactly as JS does.
- **Sorting by `Number(b.updated) - Number(a.updated)`** (channel ls, `read` without target, dump): a non-numeric `updated` gives NaN comparisons whose order depends on JSC's sort algorithm. Hand those fixtures back or reproduce JSC's merge sort.
- **`String(v)` of arbitrary JSON**: topic/purpose/`num_members` in channel get, `yamlVal` numbers (JS number formatting, `[object Object]` for nested values in `String()`), `String(updatedTs.split(".")[0])` → NaN → `"NaN-NaN-NaN NaN:NaN:NaN"` in drafts get. The `\|\|` versus `??` fallbacks differ by field.
- **Intl**:
  - `Intl.DateTimeFormat().resolvedOptions().timeZone` (user ls/get hide `tz` equal to the local zone): Rust needs the same IANA name from TZ or the OS, and Windows maps zones through ICU.
  - The `en-GB` quiet-hours stamp.
  - `fmtPostAt` (`sv-SE`, `timeZoneName:"short"`, with U+2212 replaced): ICU short zone names such as `GMT+9` or `CET` vary by zone.
- **`JSON.stringify` inside safety codes** (lists schema/fields/cells, todos `op`): insertion order of spread objects (`{kind, ...due, saved}`), `Number(raw)` cells (`-0` → `0`, `1e21`). A different byte changes the code users must type.
- **Error text through yargs `.fail`**: handlers that throw (`cmdLists` "Not a list ID…", `parseColumnSpec`, `cellValue`, `wholeThread`'s 200-page error, `--since` validation, `channel get` with no try/catch) print `err.message` and exit 1; the others call `process.exit` with their own text and codes (2 for the todos/drafts usage checks).
- **`download`**:
  - `Download failed: HTTP ${status} ${statusText}`: Bun reports the server's reason phrase; reqwest has only the canonical one.
  - `fmtSize(buf.length)` and the `→ outPath` string with `join`/`basename` semantics.
  - An existing directory versus a file as dest.
- **`upload`**:
  - `existsSync` is checked on every path before any network call (exit 1 on the first missing one).
  - `statSync(fp).size` is formatted through `toFixed(1)`.
  - Self-DM warning order relative to the gate.
- **`authScopes` bypasses `withRateLimitWait`**: a 429 there silently becomes "(unknown — auth.test failed)" in the gate, whereas the same 429 on a `get` waits. Both paths must be kept distinct.
- **Missing cookie**: `cmdMsgs`, `cmdDump` and `cmdNews` pass no cookie, and `buildChLabelResolver` and `cmdDrafts`' mention resolution call `users.info` without one. With `-w` the profile's cookie is therefore not sent; on xoxc the transport falls back to `resolveCookie()`. Rust must reproduce the omission, not fix it.
- **`resolveMentions` builds `new RegExp('<@'+uid+'\\|[^>]*>')`**: an id with regex metacharacters throws. `cli::check_mentions` already hands those back; every new formatter must too.
- **Help text**: groups with a default command (`lists`, `todos`, `drafts`) merge the default's positionals and options into the group's `--help`. `channel`/`user`/`files` set `showHelpOnFail(true)` with `demandCommand(1,"")`, so a bare `slack channel` reaches the top-level `.fail` (cli.ts:6142) with `msg === null`. It prints `null`, an empty line, then the subgroup's help, all on stderr, and exits 1 (measured).

### 2.3 Writes (send, reply, edit, tick, delete, react, schedule), doctor, sent, and the `.slack-hub/` scope commands

The global options `-w/--workspace`, `--as-user`, `-h` and `--version` are left out of the option lists. "mw" means the cli.ts:6154 middleware: it resolves a token for every command here except `sent`. So `init`, `alias *`, `inbox ls/listen`, `done` and `outbox add/ls` fail with "No Slack token found" (exit 1) when there is no token, even though they make no API call. A `W` marks a command in `ts/botIntent.ts:13 WRITES`, which `botIntentRefusal` and `userSessionRefusal` act on.

| Command (aliases) | Registered | Handler | Options | Slack API methods | Local files | Interactive / long-running | Platform | Effort |
|---|---|---|---|---|---|---|---|---|
| `send` W | cli.ts:6662 | runSend cli.ts:6008 → cmdSend cli.ts:2471. `--to` pre-check at 6680 (messagePlace + threadMismatch) | `<target> str`, `<message> str` (`-` = stdin); `--code str`; `--allow-url-adjacent bool=false`; `--fix-urls bool=false`; `--channel-id str`; `--user-id str`; `--as-bot bool=false`; `--broadcast bool=false`; `--mentions bool=true` (`--no-mentions`); `--to str`; `--json bool=false`; `--any-thread bool=false` | GET `conversations.list` (types=public_channel,private_channel, exclude_archived, paged), or for `@x`: GET `auth.test`, `users.list` (paged), `conversations.list types=im`, `users.info`; POST JSON `conversations.open` (`--user-id`, `@me` without a DM, `--as-bot @x`); GET `users.list` (mentions, again for the untagged-mention lint), `conversations.members` + `users.info` per member (unresolved @tokens); GET `conversations.replies limit=100` (thread) or `conversations.history limit=1` + `users.info`; GET `auth.test` read with fetch to get the `X-OAuth-Scopes` header (authScopes slack.ts:236); GET `conversations.info` (D… self-DM check, untagged-lint counterparty, destLabel, recipientTz); `users.info` (tz, cached); `chat.getPermalink` (unreplied guard, and after the post); POST JSON `chat.postMessage` `{channel,text,blocks:[{type:"markdown",text}],thread_ts?,reply_broadcast?,metadata?}`, re-posted without metadata on `invalid_metadata*`/`metadata_*`; after `--as-bot` to a D…: `auth.test` + `bots.info` (botdoctor.ts:29) | R: `.slack-hub/settings*.yml` (a bare-name target is looked up as an alias, cli.ts:1345); `~/.config/slack-cli/cache.json` (tz:U…, cacheScope). W: `~/.config/slack-cli/sent.sqlite` (or `$SLACK_HUB_SENT_DB`), one row of kind=send after the post | stdin when the message is `-`; gate = exit 1 and run again | `ps -o ppid=,comm=` ancestry walk and `git rev-parse` (sentlog.ts:104,174) for attribution; SQLite | XL |
| `reply` W | cli.ts:6836 | inline 6851 → resolveReplyTarget cli.ts:1351 → runSend | `[dest] str`, `[message] str` (`-` = stdin); `--json bool=false`; `--to str`; `--any-thread bool=false`; `--prefix str`; `--code str`; `--as-bot bool` (default from settings' `as_bot`); `--allow-url-adjacent bool=false`; `--fix-urls bool=false`; `--broadcast bool=false`; `--mentions bool=true` | as `send` (the target is always `C…:ts`, so no channel lookup), plus `conversations.replies limit=1` for a permalink or `--to` (messagePlace cli.ts:1393; `thread_not_found` is tolerated); `conversations.list` for `#chan:ts` | R: nearest `.slack-hub/settings.yml` + `settings.local.yml` (prefix, channel, as_bot, restrict_to_subscriptions, subscriptions). W: sent.sqlite (through send) | stdin; gate | as send | M (once send exists) |
| `edit` W | cli.ts:7761 | runEdit cli.ts:5957 → cmdEdit cli.ts:1676 | `<target> str` (must carry a ts), `<newText> str`; `--code str`; `--force bool=false`; `--allow-url-adjacent bool=false`; `--fix-urls bool=false`; `--channel-id str`; `--mentions bool=true`; `--as-bot bool=false` | GET `conversations.list`, or the DM lookup; GET `conversations.replies limit=1` (the original, newline-repaired); `users.list` / `conversations.members` / `users.info` (mentions, on the user token even under `--as-bot`); GET `auth.test` (authScopes); POST JSON `chat.update` `{channel,ts,text,blocks?,metadata?}` (no blocks when the old or new text parses as an ask or poll); `--as-bot @x`: `auth.test`, `users.list`… on the user token, then POST `conversations.open` on the bot token. Restricted scope: `conversations.replies` first (messagePlace) | R: settings.yml/.local (lane prefix, restrict). W: sent.sqlite (kind=edit, no permalink) | gate | as send | L (needs askParseMessage ask.ts:562 and pollParseMessage poll.ts:131) |
| `tick` W | cli.ts:7776 | runEdit with `tick` and `mentions:false` → cmdEdit (tickText tick.ts:18) | `<target> str`, `[n] num`; `--code str`; `--channel-id str`; `--as-bot bool=false` | as edit, without mention lookups | as edit | gate | as send | S (after edit) |
| `delete` W | cli.ts:7787 | inline 7796 → cmdDelete cli.ts:1790 | `<target> str`; `--code str`; `--channel-id str`; `--as-bot bool=false` | `conversations.list` or DM lookup; GET `conversations.replies limit=1`; GET `auth.test` (authScopes); GET `conversations.info` (+`users.info`) for the destLabel of an ID ref; POST JSON `chat.delete {channel,ts}` | none (no sent-log row, no metadata) | gate | none | M |
| `react` W | cli.ts:7990 | inline 7998 → cmdReact cli.ts:2369 | `<target> str` (must carry a ts), `<emoji> str` (outer `:` stripped); `--remove bool=false`; `--channel-id str` | `conversations.list` or DM lookup; POST JSON `reactions.add` / `reactions.remove` `{channel,timestamp,name}` | none | none: **no confirm gate** | none | S |
| `schedule` (group) | cli.ts:7634 | demandCommand(1,"") + showHelpOnFail(true) | | | | | | prints `null`, a blank line and the help, exit 1 (a quirk to keep) |
| `schedule send` W | cli.ts:7638 | inline 7650 → cmdScheduleSend cli.ts:5385 | `<target> str`, `<message> str` (no stdin, no unescape, no mention encoding); `--at str` (required: ISO or unix ts of 10+ digits); `--code str`; `--allow-url-adjacent bool=false`; `--channel-id str`; `--user-id str`; `--as-bot bool=false` | `conversations.list` / DM lookup / POST `conversations.open`; GET `auth.test` (authScopes); `conversations.info` (self-DM and recipient tz) + `users.info` (tz, cached); POST JSON `chat.scheduleMessage {channel,text,post_at,blocks,thread_ts?}`; `--as-bot` to a D…: `auth.test` + `bots.info` | R/W: cache.json (tz). No sent-log row | gate | ICU `Intl` sv-SE with time-zone name (fmtPostAt cli.ts:5357); `new Date(str)` parsing in local TZ | L |
| `schedule ls` (`list`) | cli.ts:7706 | inline 7713 → cmdScheduleList cli.ts:5474 | (`target` is declared as a positional but is not in the command string, so `schedule ls '#x'` fails with "Unknown argument: #x"); `--channel-id str`; `--as-bot bool=false` | GET `chat.scheduledMessages.list [channel]`; `--as-bot @…`: resolveUserId on the user token + POST `conversations.open` on the bot token | none | none | none | S |
| `schedule rm` W | cli.ts:7727 | inline 7737 → cmdScheduleRm cli.ts:5502 | `<target> str`, `<id> str`; `--code str`; `--channel-id str`; `--as-bot bool=false` | `conversations.list`/DM; GET `auth.test` (authScopes); POST JSON `chat.deleteScheduledMessage {channel,scheduled_message_id}` | none | gate | none | M |
| `doctor` | cli.ts:7618 | inline 7622 → cmdDoctor cli.ts:5296 → diagnoseBotMessaging botdoctor.ts:29, formatDiagnosis :70 | none | GET `auth.test` on SLACK_BOT_TOKEN, reading the `x-oauth-scopes` response header; GET `bots.info {bot}` | none | none | none | S |
| `sent` | cli.ts:7568 | inline 7579 → querySent sentlog.ts:348, formatSentRow cli.ts:1493 | `[query] str`; `--channel str`; `--since str` (30m/2h/7d/1w or ISO; parseSince sentlog.ts:373); `--session str`; `--cwd str` (realpath'd); `--kind {send,ask,poll,edit}`; `--json bool=false`; `-n/--count num=50` | none (mw skips it: no token, no network) | R/W: `sent.sqlite`, **created (20480 bytes, chmod 600, schema + ALTERs) even when only reading** | none | SQLite | M |
| `init` | cli.ts:6698 | inline 6706 → initScope scope.ts:132 | `[dir] str="."`; `--prefix str`; `--channel str`; `--as-bot bool` | none (mw still needs a token) | W: `<dir>/.slack-hub/{inbox,archived,outbox,sent}/`, `.gitignore` (`*\n`), `README.md` (fixed text scope.ts:~45), `settings.yml` (commented template plus `Bun.YAML.stringify(given)`); `~/.config/slack-hub/scopes` (`$SLACK_HUB_HOME`/`namedDir`, newline list, under withFileLock `scopes.lock`). Each file goes through atomicWrite as `*.tmp-<pid>-<ms>` and a rename, mode 0600; the legacy `.slack-term` is used if only it exists | none | none | M |
| `alias` (group) | cli.ts:6715 | demandCommand(1,"alias needs a subcommand: ls, set, unset, who, import") | | | | | | S |
| `alias ls` (`list`) | cli.ts:6719 | inline 6723 → listAliases scope.ts:265 | `--json bool=false` | none | R: nearest `.slack-hub/settings.yml` and `settings.local.yml` (Bun.YAML.parse); the global scope when there is none | none | none | S (with the YAML infrastructure) |
| `alias set` | cli.ts:6734 | inline 6742 → setAlias scope.ts:350 | `<name> str`, `<target> str`; `--note str`; `--shared bool=false`; `--dir str` | GET `conversations.replies limit=1` (threaded target, messagePlace) or `conversations.list` (#chan) | W: `settings.local.yml` (LOCAL_HEADER + YAML), or with `--shared` `settings.yml` (keeps its leading comments, sharedWriteRefusal scope.ts:327 owner check); `added: new Date().toISOString()`; `settings*.yml.lock` | none | realpath | M |
| `alias unset` (`rm`) | cli.ts:6770 | inline 6778 → unsetAlias scope.ts:370 | `<name> str`; `--shared bool=false`; `--dir str` | none | W: settings(.local).yml rewritten through YAML | none | none | S |
| `alias who` | cli.ts:6791 | inline 6797 → whoSubscribes scope.ts:433 | `<channel> str`, `<ts> str`; `--json bool=false` | none | R: `~/.config/slack-hub/scopes` and every registered dir's settings files; exit 2 when nothing matches | none | none | S |
| `alias import` | cli.ts:6805 | inline 6811 | `<tsv> str`; `--channel str` (required); `--lane-dir array<str>` (required, `<lane>=<dir>`) | none | R: the TSV. W: initScope per lane, `settings.yml` (shared, asOwner skipped) with `added` timestamps; the scopes registry | none | none | M |
| `reply` | see above | | | | | | | |
| `inbox` (group) | cli.ts:6889 | demandCommand(1,"inbox needs a subcommand: ls, listen, nudge") | | | | | | S |
| `inbox ls` (`list`) | cli.ts:6893 | inline 6897 → listInbox inbox.ts:125 | `--json bool=false` | none | R: `.slack-hub/inbox/*.yml` (Bun.YAML.parse, sorted by name then by Number(ts)) | none | none | S |
| `inbox listen` | cli.ts:6903 | inline 6911 | `--timeout num=3600` (seconds); `--new-only bool=false`; `--thread str`; `--alias str`; `--from array<str>` | none | R: inbox/*.yml | **polls every 500 ms** (setTimeout) until the timeout; prints a JSON line per new file. `--timeout 0` makes a single pass | none | M |
| `inbox nudge` W | cli.ts:6933 | inline 6939 → overdue inbox.ts:190 | `--json bool=false`; `--eyes bool=false`; `--as-bot bool` (default from settings) | `--eyes`: POST JSON `reactions.add {channel,timestamp,name:"eyes"}` (`already_reacted` tolerated) | R: inbox/*.yml + **mtime**; settings `nudge_after_min` (default 30). W (`--eyes`): rewrites the entry with `nudged_at` (YAML) and restores its mtime (utimesSync) | output depends on the clock (`waiting_min`, `N min`); exit 1 when anything is overdue | none | M |
| `done` | cli.ts:6969 | inline 6974 → markDone inbox.ts:130 | `<ref..> array<str>` | none | renames `inbox/<C>-<ts>.yml` → `archived/`; exit 2 if any ref is missing | none | none | S |
| `outbox` (group) | cli.ts:6984 | demandCommand(1,"outbox needs a subcommand: add, ls, flush") | | | | | | S |
| `outbox add` | cli.ts:6988 | inline 6995 → addOutbox inbox.ts:163 | `<dest> str`, `<message> str` (`-` = stdin); `--in-reply-to str` | none | W: `outbox/<ISO with :. → ->-<pid>.yml` (`{to,text,in_reply_to?}`, text **redacted**); prints the path; `⚠ redacted before queueing: <ids>` on stderr | stdin | none | M (redaction is XL infrastructure) |
| `outbox ls` (`list`) | cli.ts:7003 | inline 7007 → listOutbox inbox.ts:158 | none | none | R: outbox/*.yml | none | none | S |
| `outbox flush` W | cli.ts:7011 | inline 7016 | `--code str`; `--as-bot bool` (default from settings) | per item, resolveReplyTarget (`conversations.list` / `conversations.replies limit=1`); after the gate, per item POST JSON `chat.postMessage` (send() with markdown blocks, **no metadata, no sent-log row**) + GET `chat.getPermalink` | R: outbox/*.yml, settings. W: `sent/<same name>.yml` (`{…entry, text redacted, redacted?, ts, permalink, channel, thread_ts, sent_at}`), the outbox file unlinked, the `in_reply_to` inbox file moved to archived/; on failure the outbox file is rewritten with `attempts`/`error` | one `--code` covers the whole batch; exit 2 when nothing can be sent, 1 on any failure | none | L |

#### The write pipeline (send/reply/edit/tick/delete/schedule/outbox flush; ask/poll/pinlog reuse it)

- **Confirm-hash gate.** `safetyCode(...parts)` (cli.ts:1167) is `sha256(parts.join("\n"))`, hex, first 4 characters. Nothing is persisted: the code is recomputed on every run, and a matching `--code` is the whole proof. The parts:
  - send/reply: `channelId, threadTs??"", lastText, message (after unescape and mentions), self.userId??""` (cli.ts:2688). `lastText` is the last thread message, or the channel's latest non-subtype message from `history limit=1`, so a new message in between invalidates the code.
  - edit/tick: `originalText, newText, userId`, prefixed with `"force-edit-ask-poll"` when `--force` breaks an ask or poll (cli.ts:1758).
  - delete: `channelId, ts, originalText, userId` (cli.ts:1820).
  - schedule send: `channelId, message, String(postAt), userId` (cli.ts:5418).
  - schedule rm: `channelId, id, userId` (cli.ts:5510).
  - outbox flush: `"outbox", "bot"|"user", ...channel:threadTs:text` (cli.ts:7059).
- **When the code is missing or wrong**, `requireCode` (cli.ts:1267) prints:
  1. the context lines to **stdout**: a `--- … ---` header block, then the `From:` line (fromLine/senderLabel cli.ts:1514-1530: `@user (Uid) — Team` and ` [as bot]`, or `(unknown — auth.test failed)`), then the target and the message;
  2. the quiet-hours clock line to **stdout**;
  3. `Code mismatch (got X, expected Y)` to **stderr**, if a code was given;
  4. `Rerun with --code=XXXX` to stderr, then **exit 1**.

  Context values come from Slack (display names, other people's text) and pass through `stripTerminalControls` (cli.ts:1174: CSI, C0/C1, bidi controls) and `maskSecrets` (format.ts:478: runs of 32+ token characters become `abcd…(N masked)`).
- **Quiet hours.** `quietHoursNotice` (quietHours.ts:35) is printed on **every** gate, quiet or not: `🕐 <Intl en-GB "Thu, 03/12/2026, 10:48"> (<tz>, recipient|sender — recipient's timezone unknown)`, plus a `⚠ QUIET HOURS (23:00-8:00) …` line inside the window. It reads `SLACK_QUIET_TZ` (default Asia/Tokyo), `SLACK_QUIET_START` (23) and `SLACK_QUIET_END` (8). An invalid `SLACK_QUIET_TZ` makes Intl throw, and then **no clock line is printed at all**: parity cases can use that to pin the output. The recipient's zone comes from recipientTzFor (cli.ts:1249), for D… channels only: `conversations.info`, then `users.info` through userTzCached (todo.ts:332, cache.json key `tz:U…`, `?` = unknown; bots and USLACKBOT are unknown). schedule send judges the hour at `post_at`, everyone else at the current time.
- **URL guard.** `guardUrlBoundaries` (urlGuard.ts:121) throws `Ambiguous URL boundary: "<url>" (glued to "x" before it — Slack will NOT make it a link)… Use --fix-urls to wrap them, or --allow-url-adjacent to warn only.` It masks code spans and fences with a CommonMark-like scanner (maskCode). A trailing-punctuation issue only warns (`⚠ URL ends in punctuation …`). `--allow-url-adjacent` downgrades the error to `⚠ Warning: …`. `--fix-urls` runs fixUrlBoundaries (:188) first. The thrown Error reaches runSend's catch → `friendlySlackError` → exit 1. Where it applies: send checks the unescaped text before mentions, edit checks after mentions, schedule checks the raw text, outbox flush checks the prefixed text and only refuses that item.
- **Escapes.** `unescapeArg` (escapes.ts:32): `\n` `\t` `\\` and their `¥` spellings. Only `send`/`reply` apply it, before the guard and the hash. Edit and schedule do not.
- **Mentions.** `encodeMentionsDetailed` (format.ts:123) matches `@token` with a Unicode regex (`(?<![A-Za-z0-9._@<-])@(…)` over the Han, Hiragana, Katakana and Latin scripts), resolves against `users.list` (all pages), then, for tokens still unresolved, against `conversations.members` + `users.info` per member. CJK runs use the longest-prefix matchCjkRun (:67). Unresolved and ambiguous tokens produce `⚠ …` warnings (mentionWarnings :249) and a `--- Mentions ---` block in the gate. `findUntaggedMentions` (:361) lints plain-text names, with honorific suffixes, against users.list; it is skipped for thread participants and the DM counterparty. Lookups are not cached: every send pays users.list.
- **Other send-only warnings** (stderr, never blocking):
  - choiceHint (choiceHint.ts:20/28, patterns from `locales/*.json choice_patterns`), only without `--code`;
  - self-DM (cli.ts:2430);
  - unreplied guard (`SLACK_UNREPLIED_WARN=0` turns it off; needs chat.getPermalink);
  - duplicate guard: Dice bigram similarity ≥ 0.82 on normalised text (cli.ts:1558-1600, `\p{L}\p{N}` regex);
  - after a bot DM, a botdoctor diagnosis.
- **Blocks.** send, edit and schedule attach `blocks:[{type:"markdown",text}]` (slack.ts:491/594/540). There is **no rich_text building** here. Edit drops the blocks for ask/poll bodies (`plain`). The newline repair (newlines.ts:154 repairMessageText) is applied to every `conversations.replies`/`history` response at the fetch (slack.ts:297), so `originalText`, and with it the hash, is the repaired text.
- **Metadata.** `postWithMetadata` (slack.ts:528) posts `metadata:{event_type:"slack_hub_sent",event_payload:{kind,pid,host,cwd,agent_pid?,git_branch?,cli?,session_id?}}` (sentlog.ts:186). On an error matching `/: (invalid_metadata\w*|metadata_\w+)$/` it posts once more without it. Attached by send, edit, ask, poll and pinlog, not by flush or schedule. `SLACK_HUB_ATTRIBUTION=0|off|false|no` (hubEnv, which also reads `SLACK_TERM_*`) removes the metadata and the sent-log row.
- **Attribution** (captureAttribution sentlog.ts:138):
  - pid, hostname and cwd;
  - `cli`: `SLACK_HUB_AGENT_CLI`, else `AI_AGENT` up to the first `_`, else `CLAUDECODE=1`;
  - `agentPid`: `SLACK_HUB_AGENT_PID`, else `CLAUDE_PID`, else **up to 12 runs of `ps -o ppid=,comm= -p <pid>`** up the process tree, matching `claude|codex|gemini|opencode|cursor-agent|aider|amp`;
  - session: `SLACK_HUB_AGENT_SESSION`, else `CLAUDE_CODE_SESSION_ID`;
  - `git rev-parse --abbrev-ref HEAD` in the cwd.

  Measured: with the environment cleared, a run under Claude Code still finds `agent_pid` and `cli:"claude-code"` through `ps`.
- **Sent log** (sentlog.ts):
  - **SQLite**, `~/.config/slack-cli/sent.sqlite`, or `$SLACK_HUB_SENT_DB`; HOME comes from `process.env.HOME || homedir()`;
  - opened with bun:sqlite (node:sqlite under node), `mkdir -p`, chmod 0600 on every open, then `SCHEMA` (table `sent`, 27 columns, two indexes, sentlog.ts:226) and five `ALTER TABLE ADD COLUMN` attempts;
  - `recordSent` (:301) INSERTs kind, team, channel, target, ts, thread_ts, permalink, text, `sent_at=Date.now()`, pid, agent_pid, host, cwd, git_branch, cli, session_id, as_bot, `identity=$SLACK_HUB_IDENTITY`, after a successful post (send: after getPermalink);
  - when the log cannot be opened it prints `  (could not record to the sent log: … — <path>)` on stderr and never fails the command;
  - no locking beyond SQLite's own; one open and close per write;
  - written by send/reply (kind send), edit/tick (edit), ask and poll; not by delete, react, schedule or flush.
- **Lane prefix and scope.** findScope (scope.ts:33) walks up from the cwd to `.slack-hub/` (or the legacy `.slack-term/`), else the global `$SLACK_HUB_HOME` or `~/.config/slack-hub`. readSettings (:232) merges `settings.yml` with `settings.local.yml`; local wins, except that under `restrict_to_subscriptions: true` (only honoured in settings.yml) the local prefix, as_bot, channel and subscriptions are dropped.
  - reply: `applyPrefix` (:449) adds `[lane]` exactly once and strips a `[lane@x]` already there.
  - edit: `keepLanePrefix` (tick.ts:39) keeps the original's tag.
  - restricted scope:
    - `reply` and `flush` refuse a thread outside the subscriptions (exit 2);
    - `reply` also refuses `--prefix`, and an `--as-bot` that differs from settings;
    - `edit` refuses a message outside the subscriptions (cli.ts:5961);
    - `alias set` without `--shared` throws RestrictedError (exit 2).

  The settings file is YAML read by **Bun.YAML.parse**; a file that does not parse throws `<path>: <bun's message>`. A bare-word target (no `#`, `@` or `:`) in parseTargetThread (cli.ts:1345) is looked up as an alias, so even `send` reads the settings files.
- **--as-bot.** resolveBotToken (profiles.ts:347) is `process.env.SLACK_BOT_TOKEN` when it starts with `xoxb-`; there is no profile lookup.
  - send/schedule: resolve `@x` to a user id with the **user** token (resolveUserId slack.ts:945), then `conversations.open` with the bot token (cmdSend opens it; schedule calls openDm).
  - edit/delete: asBotTarget (cli.ts:1642), which is skipped when `--channel-id` is known.
  - Mention encoding always uses the user token and its cookie, and the bot token gets no cookie.
  - With no bot token: `Error: --as-bot needs a bot token, but no xoxb- token was found.\n  Set SLACK_BOT_TOKEN=…` and exit 1.
- **Stdin.** isStdinArg (cli.ts:2864): the message is `-`, or `""` while the raw argv contains `-`. stdinText (:2869) is `Bun.stdin.text()` with trailing whitespace stripped. An empty message prints `Error: message is empty` and exits 1 (send checks before reading stdin, reply after).
- **friendlySlackError** (cli.ts:1210) rewrites `Slack error on <m>: <code>` for missing_scope (scope looked up in SCOPE_FOR_METHOD), invalid_name, already_reacted, no_reaction, message_not_found and channel_not_found; any other message passes through unchanged. send, react and flush catch errors and exit 1. edit, delete and schedule let them reach yargs `.fail`, which prints `err.message` and exits 1: the same bytes, but **no** friendly mapping.
- **Readback** (readback.ts storedAsSent) is used only by pinlog (cli.ts:2174), not by these commands.

#### Testing each command against tests/mock.ts

- **Global parity settings** for every write case: `SLACK_HUB_ATTRIBUTION=off` (otherwise pid, host and cwd vary in the `metadata` POST body and in sent.sqlite) and `SLACK_QUIET_TZ=Invalid/Zone` (otherwise the clock line can flip at a minute boundary between the two runs). Add a few cases with attribution on, but the harness must normalise `"pid":N` and sent.sqlite (dump its rows and drop `sent_at`/`pid`) and replace the `ps` ancestry with something fixed (e.g. `SLACK_HUB_AGENT_CLI` + `SLACK_HUB_AGENT_PID`, which short-circuit the walk).
- **send/reply/edit/tick/delete/schedule.** The mock already fakes `chat.postMessage/update/delete/scheduleMessage/deleteScheduledMessage` and `conversations.open`. GET fixtures cover `conversations.list/history/replies/info`, `users.list/info`, `chat.getPermalink` and `bots.info`. `auth.test`'s `x-oauth-scopes` needs `__headers`. `__whenBodyIncludes:{needle:"metadata"}` covers the metadata retry, `__sequence` covers paging, and `__byAuth` covers bot versus user tokens.
  - Missing: stdin (Setup has no `stdin`; spawn uses `stdio: ignore`, so `-` yields "message is empty"); clock control (schedule's `--at` is absolute, but quiet hours read `Date.now()` unless the clock line is suppressed; TZ is fixed at Asia/Tokyo, so fmtPostAt prints `GMT+9`).
  - Two-step gate cases are easy: the code is deterministic given the fixtures, so the case can pass the expected `--code`, which is computed by running TS first or hard-coded.
- **sent.** Needs a seeded SQLite file. Setup `files` are written as utf8 strings, so the harness needs binary files, or a setup command that runs the TS `send` first. Even an empty `sent` run leaves a 20480-byte `sent.sqlite` in HOME, and that file is compared byte for byte.
- **init/alias/outbox/inbox/done** need no network, but:
  - `alias set` writes an `added:` ISO time;
  - `outbox add` puts the time and pid in the **file name**;
  - `flush` writes `sent_at`;
  - `nudge` depends on mtimes, which Setup cannot set (it needs an `mtime` field or a pre-aged file);
  - `inbox listen` needs `--timeout 0` (a single pass) or a short timeout plus a concurrent writer, which the harness does not have.

  The snapshot needs normalisers for ISO timestamps and `-<pid>.yml` names, or the cases must avoid those paths. withFileLock `.lock` files and the atomicWrite `*.tmp-pid-ms` files are transient, so they are fine.
- **doctor** needs a mock response with `__headers: {"x-oauth-scopes": "…"}` (supported) and SLACK_BOT_TOKEN.

#### Shared helpers seen (future shared Rust infrastructure)

- **Gate:** safetyCode cli.ts:1167, requireCode :1267, quietHoursNotice quietHours.ts:35, recipientTzFor cli.ts:1249 + userTzCached todo.ts:332 + cacheScope todo.ts:274, selfIdentity/selfLookup cli.ts:1457/1468 (authScopes slack.ts:236, which returns the header), senderLabel/fromLine :1514/:1527, destLabel :1426, threadMsgLine/threadParentLine :1533/:1549, stripTerminalControls :1174, maskSecrets format.ts:478.
- **Targets:** splitRefTs cli.ts:1292, parseTargetThread :1327 (alias lookup), messagePlace :1393, resolveReplyTarget :1351, threadMismatch scope.ts:468, parseSlackPermalink slack.ts:968, resolveChannel :1003, resolveUserId :945, searchUsers :834, userNotFoundError :909, findExistingDm/openDm :754/:742, conversationInfo :1260, userName :1097.
- **Posting:** post() JSON slack.ts:187 (the JSON.stringify key order and escaping are compared in the request body), postWithMetadata :528, send :491, editMessage :594, deleteMessage :611, reactionAdd/Remove :646/:674, schedule* :540-579, getPermalink :581, repairMessages :297.
- **Text:** unescapeArg escapes.ts:32, guardUrlBoundaries/fixUrlBoundaries urlGuard.ts:121/:188, encodeMentionsDetailed/findUntaggedMentions/mentionWarnings format.ts:123/:361/:249, choiceQuestionLang choiceHint.ts:20 (locales), textSimilarity cli.ts:1570, tickText/keepLanePrefix tick.ts:18/:39, applyPrefix scope.ts:449, friendlySlackError cli.ts:1210.
- **Local state:** findScope/readSettingsFile/readSettings/listAliases/lookupAlias/setAlias/unsetAlias/updateSettings/withFileLock/atomicWrite/registerScope/whoSubscribes (scope.ts), inbox.ts (listDir, addOutbox, recordSent, recordFailure, markDone, overdue, markNudged), redact.ts (findSecrets/redact with 222 gitleaks rules from ts/vendor/gitleaks.toml plus OWN_RULES), sentlog.ts (captureAttribution, attributionMetadata, openSentLog, recordSent, querySent, parseSince), formatYmdHm format.ts:457.
- **Bot:** resolveBotToken profiles.ts:347, asBotTarget cli.ts:1642, requireBotToken :5306, botDmForTarget :5324, diagnoseBotMessaging/formatDiagnosis botdoctor.ts:29/:70.
- **Ask/poll parsers that edit needs:** askParseMessage ask.ts:562, pollParseMessage poll.ts:131.

#### Hard to make byte-identical

1. **Bun.YAML.stringify/parse.** Measured:
   - `{n:3}` → `"n": 3` (YAML 1.1 boolean keys get quoted);
   - a nested map line ends in a trailing space (`s: \n  x: \n`);
   - `"1700000000.000100"` is quoted, `"yes"` is quoted, `C00000001` is not;
   - `"multi\nline"` becomes a double-quoted string with escapes.

   The settings, inbox, outbox and sent files are written this way. The parse errors are bun's own messages (`<path>: …`). There is no Rust crate with this emitter or these errors.
2. **sent.sqlite bytes.** Bun 1.4.0 bundles SQLite 3.53.2 on Linux, which writes 3053002 at header offset 96 and change counter 3 after the schema. On macOS bun:sqlite uses the **system** libsqlite3, so the header differs by platform. rusqlite's bundled version would have to match exactly, and the rows hold `Date.now()`, pid and host.
3. **Redaction.** 222 gitleaks rules converted from Go RE2 to **JS regex** (`d` indices, `(?i:` scoped flags, lookbehind, `\p{…}`) with Shannon entropy and allowlists. The Rust regex crate has no lookaround, and match spans would have to be in UTF-16 units to splice identically. Redacted text ends up both in files and in the flush gate.
4. **Intl output.**
   - The quiet-hours en-GB format with a weekday (`Thu, 03/12/2026, 10:48`) and the time-zone validity check (ICU zone names).
   - fmtPostAt's sv-SE `timeZoneName:"short"`: `GMT+9`, `UTC` when TZ is unset, `GMT−5` with U+2212 replaced by `-`. Abbreviations for other zones come from ICU data.
   - `new Date("2026-01-01 10:00")` takes local time, while `Date.parse` of a date-only ISO string takes UTC (sent `--since`, schedule `--at`).
5. **Collation.** `listAliases` sorts with `String.prototype.localeCompare` (ICU root collation: punctuation `.`, `_`, `-` against digits and letters is not byte order).
6. **Unicode regexes.** Mention tokens (`\p{Script=Han}`…), normalizeForDup (`[^\p{L}\p{N}\s]` with `u`), and the slicing in `textSimilarity`, `slice(0,100)` (gate previews) and `slice(0,120)` (flush) all count UTF-16 code units, so a cut inside a surrogate pair has to be reproduced.
7. **JSON request bodies.** JSON.stringify key order (`channel,text,blocks,thread_ts,reply_broadcast,metadata`; `blocks` before `thread_ts`) and escaping, since the mock records the body byte for byte.
8. **Quirks to keep.**
   - `schedule` with no subcommand prints `null`.
   - `schedule ls <target>` fails with "Unknown argument".
   - `init`, `alias`, `inbox`, `done` and `outbox` demand a Slack token although they never call Slack.
   - `sent` creates the database on a read.
   - Thrown errors in edit, delete and schedule are not run through friendlySlackError.
   - `send` reads `conversations.history` and `users.info` for the preview even when `--code` is correct.
9. **The attribution `ps` walk and `git` subprocess.** Their output depends on where the test runs; it is the same for both runs only if Rust runs the same commands with the same timeouts and parsing.

### 2.4 ask, poll/vote, pinlog, todo, mytodo

All files are in the slack-hub checkout at build/rs-full. "cli" means ts/cli.ts. Global options (-w, --as-user, -h, --version) are left out of the tables. The column "Reg." gives the line of the command's name string; its `.command(` call is on the line before. The Slack wrappers live in ts/slack.ts:
- GET, query string: `get()` at :182.
- POST, JSON body: `post()` at :187.
- `authScopes` at :236 does its own `fetch` of `auth.test`, reads the `x-oauth-scopes` header, and has no `withRateLimitWait` around it.

Every write wrapper used here posts JSON. No command in this group uses form-encoded or session (`postSession`) calls.

#### Command table

| Command / mode (aliases) | Reg. | Handler | Options | Slack API methods | Local files R/W | Interactive / long-running | Platform-specific | Effort |
|---|---|---|---|---|---|---|---|---|
| `ask <target> <question> [choices..]` (post) | cli:7081 | handler cli:7124-7444 → `cmdAsk` cli:3682 | `target str`, `question str`, `choices arr=[]`; `--code str; --allow-url-adjacent bool=false; --body str; --lang str{ja,en}; --explain bool (no default; --no-explain); --json bool=false; --timeout num=3600; --channel-id str; --user-id str; --as-bot bool=false` (plus every lifecycle flag below; all of them on one yargs command) | `conversations.open` POST (with --user-id); `resolveChannel` → `conversations.list` GET, `auth.test` GET, `users.list` GET; `auth.test` (authScopes); `conversations.info` GET (imCounterpart, destLabel); `users.list`, `conversations.members` GET (encodeMentionsDetailed); `users.info?include_locale=true` GET per audience member; `users.info` GET (names, tz); `conversations.history?limit=1` GET (preview); after `--code`: `chat.postMessage` POST plain `{channel,text[,thread_ts],metadata}` (retried once without metadata on `invalid_metadata*`), then `reactions.add` POST ×(choices + ➕/❓ + optional ℹ️), then `chat.getPermalink` GET | R: profiles/dotenv; `~/.config/slack-cli/cache.json` (tz via `userTzCached`, channels); package `locales/{ja,en}.json` plus the nearest `.slack-hub/locales/<lang>.json` override (locales.ts:24,49). W: `~/.config/slack-cli/sent.sqlite` (recordSent, created with chmod 600) unless `SLACK_HUB_ATTRIBUTION=off`; cache.json | Seeds reactions 1100 ms apart (reactionSeed.ts:29, `SLACK_REACTION_SEED_GAP_MS`, skipped under VITEST/NODE_ENV=test/BUN_TEST). Reads stdin? No (`-` is not special for ask). Prints the resume command on stdout | captureAttribution (sentlog.ts:138): runs `ps -o ppid=,comm=` up to 12 ancestors, `git rev-parse --abbrev-ref HEAD`, `hostname()` | L |
| `ask … --wait` | same | `askWaitForAnswer` cli:3461, `askPoller` cli:3136 | `--wait bool=false; --timeout num=3600; --json; --explain-exit bool=false` | everything in the post row, then a loop: `conversations.history?oldest=ts&inclusive=true&limit=30` GET, or `conversations.replies?ts=parent&limit=100` for a question in a thread; `conversations.replies?limit=30` once reply_count>0; `users.info` (is_bot, names); `chat.update` POST plain (invalid-ballot notice; ✅ rewrite); `reactions.remove`/`reactions.add` (keycaps off, ➕→✅, ℹ️ off); `conversations.replies` paged (repliesPage) and `chat.postMessage` for the ℹ️ explain note; `chat.getPermalink` per note | W: sent.sqlite (`markAskCollected`/`markAskDelivered`, sentlog.ts:403/415) | **Polling loop**: φ-growing delay, 1 s min, 5 s cap for the first 120 s, then 20 s (ask.ts:864-869). Waits out 429 Retry-After. Gives up after 8 consecutive errors (cli:2860). Deadline = timeout. Ctrl-C to stop | as post | XL |
| `ask --waitFor=<link>` / `ask collect <link>` | same | rewrite at cli:7315-7322 (`target==="collect"` → `waitFor=question`) → `cmdAskWaitFor` cli:4806 | `--waitFor str; --after str (must match ^\d{10}\.\d{6}$); --timeout num=3600 (0 = one look); --json; --explain-exit; --as-bot` | `conversations.history` inclusive limit=1 or `conversations.replies` limit=100 (askFetchAt cli:3997); `conversations.info` (askReadBack cli:4932); already resolved: notes (`conversations.replies`/`history`, `chat.getPermalink`) and `users.info`; else the `--wait` poll loop | W: sent.sqlite mark* | Same loop. `--timeout 0` = exactly one look | — | (in --wait) |
| `ask --void=<link>…` / `ask void <link…>` | same | verb at cli:7286-7313 (`target==="void"` → links = question+choices) → `cmdAskVoid` cli:4691, `askApplyVoid` cli:4650 | `--void arr; --reason str; --superseded-by str; --code str; --as-bot` | `auth.test` (authScopes); `conversations.history`/`replies` per link and for `--superseded-by`; gate; `chat.update` POST plain (🚫 text), `reactions.remove` ×(keycaps, marker, ℹ️), `reactions.add` `no_entry_sign` | — (no sent-log row) | — | — | M |
| `ask --void=<link> --reask [new q] [choices]` | same | cli:7246-7282 → `cmdAsk` with `voidAfter` → `askApplyVoid` | `--reask bool=false` (needs exactly one --void; refused with --waitFor) | void lookup (`askLoadOwnOpen` cli:4020) + the whole post path + void writes | sent.sqlite (ask row) | as post (and --wait if given) | as post | M |
| `ask --edit=<link> [q] [choices]` | same | cli:7220-7243 → `cmdAskEdit` cli:4074 | `--edit str; --body; --lang; --code; --allow-url-adjacent; --as-bot` | `auth.test`; fetch (history/replies); mentions (`users.list`, `conversations.members`); `askHasResponses` (replies, history); gate; `chat.update` plain; `reactions.remove`/`add` re-seed (seed gap) | — | seed gap sleeps | — | M |
| `ask --ls` | same | cli:7136-7187 → `cmdAskLs` cli:4190 | `--ls bool=false; --state str{open,answered,void,edited,gone,unknown,all}="open"; --stale str (parseSince); --channel str; --limit num=50; --json` | per sent-log row, with the user or bot token: `conversations.history`/`replies` (askFetchAt) | R: sent.sqlite (`querySent` sentlog.ts:348). **Opening it creates the file and schema** (`openSentLog` :260) even for this read | — | — | M |
| `ask --pending [--undelivered]` | same | cli:7144-7180 → `cmdAskPending` cli:4336 | `--pending bool=false; --since str="7d"; --channel str; --json; --undelivered bool=false` | `auth.test` (team). Per row: `conversations.history`/`replies`, `conversations.info`, a one-look `askPoller(readOnly)` (history/replies, `users.info`). Other identities: `applyIdentity` + probe with their bot token (askFindIdentity cli:4283). `setRateLimitWait(0)`: 429s are never waited out | R: sent.sqlite (`uncollectedAsks` :447); settings.yml identities (listIdentities) | — | `senderAlive` (sentlog.ts:466): `kill(pid,0)` plus `ps -o lstart=,comm=` start-time and comm check | L |
| `ask --pending --push` | same | `askPushAll` cli:4581 | `--push bool=false` | as --pending; then a **child `slack ask --waitFor=<link> --timeout 0 [--as-bot] [--after]`**, spawned as `process.execPath argv[1] [@identity] [-w ws] …` (cli:4622) | W: sent.sqlite (`markAskPushed/Delivered/Identity/Settled`). Lock: `$XDG_STATE_HOME or ~/.local/state` + `/slack-hub/ask-push.lock` (namedDir; legacy `slack-term`), O_EXCL with a pid inside (askPush.ts:112) | Spawns `ay send <pid> --force <msg>` (exe from `$SLACK_HUB_AY`, else `ay`; tries 3 parents), `ay ls --json` (askPush.ts:74/86); 60 s spawn timeout | `/proc/<pid>/stat` with a `ps -o ppid=` fallback (askPush.ts:59); `laneAgent` compares against tmpdir and homedir | L |
| `ask --pending --push --watch` | same | `askPushWatch` cli:4519 | `--watch bool=false; --interval num=10 (minutes, >0)` | as --push, every interval (2 min mid-round after a 429) | as --push | **Never exits.** Relay subscriber (relay.ts:125) over WebSocket `/ws` (subprotocol `slack-hub-relay.v1` + `bearer.<b64url>`), falling back to SSE; env `SLACK_RELAY_URL`, `SLACK_RELAY_TOKEN`, `SLACK_RELAY_TRANSPORT`; reconnect with `phiDelay(attempt,2000,300000)`; 3 s grace after a bell | as --push | L |
| `poll [target] <question> <choices..>` (`vote`) | cli:7447 | cli:7466-7566 → `cmdPoll` cli:5038 | `target str, question str, choices arr`; `--multi bool=false; --until str; --code str; --body str; --allow-url-adjacent bool=false; --channel-id str; --user-id str; --as-bot bool=false` (needs 2..10 choices, cli:7524) | as ask post (no `users.info?include_locale`); `resolveUserId` under --as-bot; `chat.postMessage` plain+metadata; `reactions.add` ×(choices + `ballot_box_with_ballot`); `chat.getPermalink` | W: sent.sqlite (kind `poll`); R/W cache.json | seed gap sleeps | captureAttribution (ps, git) | M |
| `poll --results=<link>` / `--close=<link>` | same | cli:7489-7514 → `cmdPollResults` cli:5218, `pollFetch` cli:5166 | `--results str; --close str; --names bool=false; --no-notify bool=false` (**broken, see the poll notes**); `--as-bot` = poster for the --close write | `conversations.history` inclusive limit=1 or `conversations.replies`; `reactions.get?full=true` GET; `users.info` (names, `Promise.all`); `chat.update` (invalid-ballot notice, or the closed tally); `reactions.add bar_chart`, `reactions.remove ballot_box_with_ballot` (on close) | — | — | — | M |
| `pinlog new <channel> [state] [reason]` | cli:7854 | cli:7864-7886 → `cmdPinlogCreate` cli:1932 | `channel str (req)`, `state str`, `reason str`; `--file str (- = stdin); --code str; --allow-url-adjacent bool=false; --as-bot bool=false` | `pick` (cli:7826): with --as-bot and -w, `auth.test` ×2 to compare urls. Then `resolveChannel`, `auth.test`, gate: `conversations.info`, `conversations.history` limit≤200 paged (pinlogsIn cli:2292); after --code: `chat.postMessage` plain+metadata, `pins.add` POST, `chat.postMessage` (reason in the thread) | R: --file or stdin. W: sent.sqlite | — | — | M |
| `pinlog set <board> [state] [reason]` | cli:7889 | cli:7900-7928 → `cmdPinlogUpdate` cli:2060 | `board str (req)`, `state`, `reason`; `--file; --adopt bool=false; --code; --allow-url-adjacent; --as-bot` | `parsePinlogId` or `resolveChannel`; `conversations.replies?limit=1` (head); `auth.test`; gate (`conversations.info`); `chat.update` plain+metadata; read-back `conversations.replies?limit=1`; `chat.postMessage` (log, thread) | W: `~/.config/slack-cli/locks/pinlog-<C>-<ts>.lock` (O_EXCL; `pid= since= nonce=`; removed on exit, **the empty `locks/` dir stays**) (pinlog.ts:162); sent.sqlite (edit + send rows) | — | `kill(pid,0)` liveness for stale locks (pinlog.ts:94) | L |
| `pinlog note <board> <reason>` | cli:7931 | cli:7938-7948 → `cmdPinlogUpdate` (logOnly) | `--code; --allow-url-adjacent; --as-bot` | head fetch, `auth.test`, gate, `chat.postMessage` (thread) | lock file; sent.sqlite | — | as set | S |
| `pinlog get <board>` (`show`) | cli:7952 | cli:7958 → `cmdPinlogShow` cli:2234 | `--json bool=false; --as-bot` | `conversations.replies?limit=200` paged by cursor (max 50 pages); `users.info` once per author | — | — | — | S |
| `pinlog ls <channel>` (`list`) | cli:7964 | cli:7970 → `cmdPinlogList` cli:2314 | `-n/--limit num=500; --as-bot` | `resolveChannel`; `conversations.history` paged (≤200 per page); `conversations.info` (destLabel) | — | — | — | S |
| `pinlog pin <board>` (hidden) | cli:7976 | cli:7983 → `cmdPinlogPin` cli:2341 | `--as-bot` | `pins.add` POST (`already_pinned` counts as success) | — | — | — | S |
| `todo ls` (`list`) | cli:8022 | `runTodoLs` cli:6106 → `cmdTodoLs` cli:708 → `cmdSearch` | `--cache bool=true (--no-cache)`; `--state str{open,untriaged,pending,doing,done,dropped,stuck}="open"; --in str; --from str; -n/--count num=50; --json bool=false; --mine bool=false; --shared bool=false (hidden)` (TODO_LS_OPTIONS cli:6092) | without --json: `auth.test` (authScopes). Then `search.messages` paged (the native search path) inside `withRateLimitRetry` (todo.ts:228); `users.info` | R: `~/.config/slack-cli/todo.json` (todo.ts:110, fail-soft); cache.json R/W (unless --no-cache: `setCacheEnabled(false)`) | Backoff and 3 retries on 429 (sleeps unless in a test env) | — | S |
| `mytodo ls` (`list`) | cli:8116 | `runTodoLs(…, true)` | as todo ls without --mine/--shared | as todo ls (`hasmy:` query) | as todo ls | as todo ls | — | S |
| `todo set <target> <state>` | cli:8034 | cli:8040 → `cmdTodoSet` cli:735 → `todoSet` todo.ts:402 | `target str`, `state {pending,doing,done,dropped}`; `--channel-id str` | `resolveChannelCached` (`auth.test` scope plus `conversations.list`/`search`); `auth.test` (selfUserId); `reactions.get?full=true` GET; `reactions.add` POST, then `reactions.remove` POST one by one | todo.json; cache.json | retry backoff | — | S |
| `todo flag <target> <flag>` | cli:8057 | cli:8068 → `cmdTodoFlag` cli:756 → `todoFlag` todo.ts:447 | `flag {alert,needs-discussion,waiting,blocked}`; `--remove bool=false; --channel-id` | `reactions.add` or `reactions.remove` POST (plus resolve and auth.test) | todo.json; cache.json | — | — | S |
| `todo doctor` | cli:8087 | cli:8095 → `cmdTodoDoctor` cli:766 → `todoDoctor` todo.ts:493 | `--in str (required); --fix bool=false; --limit num=1000; --channel-id` | `auth.test`; `conversations.history` paged by cursor (≤200 per page); with --fix: `reactions.add` (`already_reacted` tolerated), `reactions.remove` | todo.json; cache.json | — | — | M |

#### Notes per command

**ask (all modes)**
- **Write or read.** `isWriteCommand` (botIntent.ts:13-31) counts `ask` as a write; `isReadMode` (:37) exempts only `--ls`, and `--pending` without `--push`. So `--waitFor`/`collect`, `--void`, `--edit` and `--pending --push` all go through the bot-intent and user-session refusals in the global middleware (cli:6154-6200).
- **Confirm gate.** The post, `--edit` and `--void` are gated: `safetyCode` (cli:1167) is the first 4 hex characters of sha256 over newline-joined parts; `requireCode` (cli:1267) prints the preview on stdout and `Rerun with --code=` on stderr, exit 1.
  - Post hash: `channel, threadTs, lastText, message, selfUserId` (+ `"reask", C:ts, reason` with `--reask`) (cli:3830).
  - Edit hash: `"ask-edit", C:ts, next, self`.
  - Void hash: `"ask-void", …targets, reason, supersededBy, self`.
  - The preview ends with the quiet-hours clock line (`quietHoursNotice`, quietHours.ts:35): Intl en-GB, a weekday and minute precision, `SLACK_QUIET_TZ/START/END`, and the recipient's tz from `users.info` for a DM.
- **URL guard.** `guardUrlBoundaries(message)` (urlGuard.ts:121) runs on the built body.
- **Sent log.** A row and Slack `metadata` (`event_type slack_hub_sent`, payload `{kind,pid,host,cwd,agent_pid,git_branch,cli,session_id}`, sentlog.ts:186). Both are skipped when `SLACK_HUB_ATTRIBUTION` is `0|off|false|no`.
- **Language.** `askResolveLang` (ask.ts:109) tries, in order:
  1. `--lang`;
  2. `SLACK_HUB_LANG` (or `SLACK_TERM_LANG`, via `hubEnv`); a bad value is an error;
  3. the readers' `users.info` locale, when all readers agree;
  4. `askDetectLang` on the content (Unicode Script regex);
  5. `LC_ALL`, then `LC_MESSAGES`, then `LANG`;
  6. `en`.

  The copy comes from `askString` (locales.ts:81).
- **`--as-bot`.** Takes `resolveBotToken()`; mentions and the @user target resolve with the bot token too.
- **Agent refusals.** These are specific to ask (`inAgent()`): a DM to yourself (cli:3702), and tagging yourself (cli:3743).
- **Exit codes.** Usage error (yargs `.fail`) = 1. Handler errors = 3 (`ASK_EXIT_ERROR`), not 1. Then: 0 answered, 2 timeout, 4 ambiguous, 5 free text (the reply goes to stdout), 6 void, 7 explain (cli:2790-2811). On success, stdout carries only the resume command (`slack ask --waitFor='<link>'…`), or the bare answer, or one JSON object with `--json`.
- **Clock-dependent output.** The quiet-hours line in every preview. `--ls` prints `age_h` from `Date.now()`. `--pending` prints `formatYmdHm(sent_at)` in local TZ. `askPushTag` uses UTC ISO time plus `now`. The poll loop's timing decides how many requests are made.
- **Testing against the mock.**
  - *The post path is mostly mockable*: GET fixtures for `auth.test` (`__headers` for `x-oauth-scopes`), `conversations.info`, `users.list`, `conversations.members`, `users.info` (include_locale keyed), `conversations.history`, `chat.getPermalink`. `chat.postMessage` has a default.
  - *Missing defaults*: the mock has **no POST default for `reactions.add`/`reactions.remove`/`pins.add`**, so they answer `no_fixture` and the CLI prints "(could not add reaction …)". That is deterministic, but a success case needs inline fixtures.
  - *Environment to set*: `SLACK_REACTION_SEED_GAP_MS=0` (or NODE_ENV=test); `SLACK_HUB_ATTRIBUTION=off`, or the harness must normalise `metadata.event_payload.pid/host/cwd` in POST bodies; it must also turn sent.sqlite from bytes into rows (see "Hard to make byte-identical").
  - *--wait/--waitFor*: an answer on the first look (`__sequence` on `conversations.history`) is deterministic, and so is `--waitFor --timeout 0`. **A timeout case for `--wait` (timeout must be >0) is not**: the number of polls depends on the wall clock. It needs fake time, or a hook both implementations honour.
  - *--pending --push*: needs a seeded sent.sqlite (the harness writes only text files, so it needs a binary or SQL setup step), a fake `ay` via `SLACK_HUB_AY=<script>`, pids that are certainly alive or dead, and `ps` output (start time against `sent_at`). It also spawns `slack` itself (bun ts/cli.ts in TS, the binary in Rust), so the child's requests show up in the mock too.
  - *--watch*: never exits. It needs a relay WebSocket/SSE mock and a kill after N seconds, so it is **not comparable by the current harness**.

**poll / vote**
- A write (`poll`, `vote` in WRITES). `--results`/`--close` are not read modes: `--results` can `chat.update` the invalid-ballot notice.
- The gate hash is `channel, threadTs, lastText, message, self`, and the preview carries the clock line. Sent-log kind `poll`. URL guard on. The mention-warning lines go to stderr as `⚠`.
- Exit codes: handler errors 3 (`POLL_EXIT_ERROR` cli:5007), usage errors 1.
- **Bug, reproduce or note:** `--no-notify` cannot be used. yargs boolean negation turns it into `notify=false`, and `.strict()` then rejects it: `slack poll --results=C00000001:1700000000.000100 --no-notify` prints `Unknown argument: notify` + help, exit 1. Verified in a fresh HOME.
- `--names` resolves voters with `Promise.all(userName)`, which sends concurrent `users.info` requests whose arrival order at the mock is not guaranteed.
- The bar chart (`pollFormatTallies` cli:5208) uses `"█".repeat(Math.round(count/max*20))` and `padStart(3)`.
- Testing: results and close are fully mockable with `reactions.get` fixtures plus `chat.update` (which has a default).

**pinlog**
- Writes: `new`, `set`, `note`, `pin`. Reads: `get`/`show` and `ls`/`list`.
- `pick` (cli:7826) uses one identity for both reads and writes. `--as-bot` with `-w` makes two `auth.test` calls and refuses (exit 2) when their urls differ.
- **Gate hashes.** `new`: `"pinlog-create", channel, state, log, self`, without the clock. `set`: `"pinlog-update", channel, ts, currentText, state, log, self`. `note`: `"pinlog-log", channel, ts, log, self`.
- **Footer.** The HEAD text carries a JST footer with the current minute: `_Pinlog · 最終更新 YYYY-MM-DD HH:MM JST · 更新はスレッドに_` (pinlog.ts:27-45, Intl en-GB with Asia/Tokyo, `24`→`00`). It is in the preview on stdout **and in the `chat.postMessage`/`chat.update` request body**.
- **Quiet hours.** A quiet-hours warning on stderr after confirmed writes (cli:1914).
- **Size limit.** `PINLOG_MAX_TEXT` 40 000 is measured in UTF-16 `length`.
- **`set` details.** `set` reads the HEAD back through `storedAsSent`/`normText`/`emojiMap`/`firstDifference` (readback.ts:33-97) and exits 3 on a mismatch. Exit codes: 2 for argument errors, 1 for Slack failures (`fail` cli:7847), 3 for read-back.
- **Testing `set`.** It needs the mock's `rememberEdits` (exists in mock.ts:81, but the harness's `run()` does not pass it), otherwise the read-back reports a mismatch (exit 3), which is deterministic too. The lock leaves an empty `~/.config/slack-cli/locks/` dir in the snapshot.
- Clock: the footer minute differs between runs that straddle a minute, so this needs clock control, or a request-body/stdout normaliser for `\d{4}-\d{2}-\d{2} \d{2}:\d{2} JST`. `get` prints `tsJst(ts)`, which is fixed by the fixture: deterministic.
- `--file -` reads stdin (`readFileSync(0)`); the harness gives `stdin: "ignore"`, so stdin cases need harness support.

**todo / mytodo**
- `todo set`/`todo flag` are writes. `todo doctor --fix` writes reactions **but is not in WRITES**, so the bot-intent refusals skip it. `todo ls` and `mytodo ls` are reads.
- No confirm gate, no sent-log.
- The `--cache` option sits on the parent command with its own `.middleware` (cli:8020, cli:8114).
- `todo ls` writes `(From: …)` and `(query: …)` to stderr (skipped with --json), then runs exactly the native `search` output. `-n/--count` maps to the search count.
- `todo set` prints `= Already …` or `✓ <state> :<emoji>: (ts: …)[, removed …]`, and on stderr `⚠ … could not be removed`.
- `todo doctor` truncates the text with `.slice(0,60)` (UTF-16 units).
- Exit codes: target without a ts → 2; Slack errors → 1 (friendlySlackError). `todo doctor` has no try/catch, so its errors go through yargs `.fail(err)`, which also exits 1 with the message.
- Testing: deterministic with GET fixtures (`reactions.get`, `conversations.history` keyed by cursor) and inline POST fixtures for `reactions.add/remove`. The retry backoff needs `NODE_ENV=test` (or real sleeps).

#### Shared helpers to become Rust infrastructure

- **Gate and identity**
  - `safetyCode` cli:1167, `requireCode` cli:1267, `quietHoursNotice` quietHours.ts:35.
  - `selfIdentity`/`selfLookup` cli:1457/1468 → `authScopes` slack.ts:236.
  - `senderLabel`/`fromLine` cli:1514/1527, `destLabel` cli:1426, `recipientTzFor` cli:1249 + `userTzCached` todo.ts:332, `imCounterpart` cli:2918.
- **Targets**
  - `splitRefTs` cli:1292, `parseTargetThread(s, permalinkThreads)` cli:1327, `parseSlackPermalink` slack.ts:968.
  - `resolveChannel` slack.ts:1003 / `resolveChannelCached` todo.ts:288, `openDm` slack.ts:742, `resolveUserId` slack.ts:945, `parsePinlogId`/`pinlogId` pinlog.ts:206-215.
- **Text**
  - `unescapeArg`/`escapeArg` escapes.ts:32/54, `stripTerminalControls` cli:1174, `maskSecrets` format.ts:478, `guardUrlBoundaries` urlGuard.ts:121.
  - `encodeMentionsDetailed` format.ts:123 (`users.list` paged, then `conversations.members` paged), `mentionWarnings`, `askEncodeBroadcasts` cli:2904, `friendlySlackError` cli:1210.
- **Writes**
  - `send` + `postWithMetadata` (metadata retry) slack.ts:491/528, `editMessage` slack.ts:594, `reactionAdd/Remove/Get` slack.ts:646-686, `pinsAdd` slack.ts:638, `getPermalink` slack.ts:581.
  - `history` (with `inclusive`)/`replies`/`repliesPage`/`repliesCursor` slack.ts:273-334/622, all with `repairMessages` (newlines repair, already in rs/src/newlines.rs).
- **Ask model** (pure, so unit-testable)
  - ask.ts: `ASK_KEYCAPS` :12, `askBuildText` :360, `askBuildResolvedText` :411, `askResolvedKeep` :427, `askBuildVoidText` :445, `askParseMessage` :562, `askSeedMarker` :726, `askMatchChoice` :796 (NFKC), `askNextPollDelay` :867, `askResolveLang`/`askDetectLang` :109/:138, `applyInvalidNotice`/`readInvalidNotice` :262-276.
  - poll.ts: `pollBuildText` :91, `pollBuildClosedText` :115, `pollParseMessage` :131, `pollTally` :219.
  - Locale packs: locales.ts `askString`/`pack`/`langOfLocale`; locales/*.json embedded, plus the `.slack-hub/locales` override, cached by mtime.
- **Ask runtime**
  - cli.ts: `askPoller` :3136, `askWaitForAnswer` :3461, `askCollectNotes` :3017, `askEmit` :3074, `askFetchByLink/At` :3975/:3997, `askLoadOwnOpen` :4020, `askReadBack` :4932, `askApplyVoid` :4650.
  - `seedReactionsInOrder` reactionSeed.ts:66.
- **Sent log (SQLite)**: sentlog.ts `openSentLog` :260 (schema + ALTERs), `recordSent` :301, `querySent` :348, `uncollectedAsks` :447, `markAsk*` :403-445, `parseSince` :373 (falls back to `Date.parse`), `captureAttribution` :138, `senderAlive`/`pidAlive` :466/:486.
- **Push**: askPush.ts `askPushMessage`/`askPushTag` :35-52, `notifyAgent` :74, `liveAgents` :86, `laneAgent` :101, `parentPid` :59, `acquirePushLock` :112; relay.ts `relaySubscriber` :125 (WS + SSE `parseSse` :55); stream.ts `phiDelay` :239.
- **Pinlog**: pinlog.ts `formatJst` :27, `composeHead` :68, `isPinlogHead`/`stripPinlogFooter`/`headUpdatedAt` :57-79, `acquireLock` :162 (+ `breakStaleLock` :120); readback.ts :33-97.
- **Todo**: todo.ts `loadTodoConfig` :110, `buildTodoQuery` :157, `withRateLimitRetry` :228 (already mirrored as rs/src/api.rs `retry`), `todoSet` :402, `todoFlag` :447, `todoDoctor` :493, `selfUserId`/`cacheScope` :267/:274.

#### Hard to make byte-identical

- **sent.sqlite in the HOME snapshot.**
  - Every confirmed ask/poll/pinlog write creates `~/.config/slack-cli/sent.sqlite`, and so does any `ask --ls` (open = create).
  - The file holds pid, `sent_at`, host, cwd and the git branch, and its bytes depend on the SQLite version (header bytes 96-99 hold the library version; bun's bundled SQLite against rusqlite's).
  - The harness compares files as UTF-8 text, so it needs either `SLACK_HUB_ATTRIBUTION=off` (which still does not stop `--ls` from creating it) or a normaliser that dumps rows and masks the volatile columns.
- **Request bodies carry `metadata.event_payload.pid/host/cwd/agent_pid/git_branch`.** The pid always differs between the two runs. `cwd` is the temp path, which the harness already rewrites to `<tmp>`.
- **Clock.** The quiet-hours `🕐 Wed, 03/12/2026, 10:41 (Asia/Tokyo, …)` line is ICU en-GB formatting (comma placement, weekday) with minute precision. The pinlog footer minute is in posted bodies. `--ls age_h` rounding. `askPushTag`. The `--wait` poll count against the deadline. All need a test clock, or normalisers in tests/parity.test.ts.
- **yargs quirks.**
  - `poll --no-notify` → `Unknown argument: notify`.
  - `ask --explain` has no default, so `--no-explain` gives `false` and leaving it out gives `undefined` (falling back to `SLACK_HUB_ASK_EXPLAIN`).
  - Array positionals plus the `void`/`collect` verbs rewrite argv inside the handler.
  - `--void` is an array option (repeatable, and greedy for following words in yargs).
- **JS string semantics.**
  - `askNormalizeChoice` uses NFKC (ICU against the unicode-normalization crate's Unicode version), JS `\s` (it includes U+FEFF, which Rust's `\s` does not), and `toLowerCase`.
  - `.slice(0,60/80/100)`, `.length > 40000` and `padStart` count UTF-16 code units (an astral emoji is 2).
  - `parseSince` → `Date.parse` (JSC-lenient formats).
  - `Math.round` in the bars and in `age_h`.
- **Concurrency order.** `Promise.all` in poll `--names` (`users.info`) and in `pick` (`authScopes` ×2) sends requests in parallel, so the order in the mock's log is not fixed.
- **Platform and processes.** `ps -o ppid=,comm=` ancestry, `ps -o lstart=` (locale-formatted start time, parsed with `Date.parse(line.slice(0,24))`), `/proc/<pid>/stat`, `kill(pid,0)` (EPERM counts as alive), `git rev-parse`, `ay send/ls`, and the self-spawn through `process.execPath + argv[1]`. A Rust child is the binary, so the child's own hand-back decisions also have to be at parity.
- **Not testable in CI as it stands.** `ask --pending --push --watch` (never exits; relay WebSocket/SSE). Real `ay` delivery. Liveness of an agent pid as of `sent_at`. `--wait` with a long timeout.

### 2.5 auth, login, relay, stream, tail, agent

Global options (-w/--workspace, --as-user, -h, --version) are left out unless a command redefines them. "mock" means tests/mock.ts as it is today.

| Command (aliases) | Registered | Handler | Options | Slack API / network | Local files R/W | Interactive / long-running | Platform-specific | Effort |
|---|---|---|---|---|---|---|---|---|
| `auth` (bare) | cli.ts:8483 | cli.ts:8653 (`y.showHelp(); exit 0`) | none | none | none | no; help goes to **stderr** and it exits **0** (seen) | none | S |
| `auth token` | cli.ts:8487 | inline cli.ts:8493; with `--token`: auth.ts:635 cmdAuthToken → auth.ts:64 saveToken(null) | `--token str; --name str` | no `--token`: none, prints `resolveToken(-w)`. With `--token`: GET `auth.test` | R profiles.json/lockfiles/dotenvs; W `~/.config/slack-cli/profiles.json` (0600) via profiles.ts:186 addProfile | `--token ""` is falsy, so it reads stdin to EOF (auth.ts:640). On a TTY it runs the loginExisting wizard (auth.ts:200) | none | M |
| `auth env` | cli.ts:8504 | inline cli.ts:8508-8522 | none | none | R profiles/lockfiles/dotenvs | no | none | S |
| `auth app` | cli.ts:8524 | auth.ts:657 cmdAuthApp → auth.ts:227 loginNewApp → saveToken(rl) | `--bot bool` (no default: if absent it asks the token type) | GET `auth.test` (after the paste) | W one of `./.env.local`, `./.slack-hub/.env.local`, `~/.slack-hub/.env.local` (uses `homedir()`, not $HOME; profiles.ts:148 saveToEnvFile, 0600), or profiles.json | Always opens readline, even off a TTY. On EOF stdin it prints the manifest and `Paste your token: `, then **exits 0** with the promise still pending (seen) | none | M |
| `auth login` ($0 wizard) | cli.ts:8532 (+ hidden `$0` at 8561) | auth.ts:710 cmdAuthLogin | `--token str; --name str; --yes bool=false; --from-desktop bool=false; --from-chrome bool=false; --from-firefox bool=false; --from-all bool=false` | `auth.test` only on the token paths. Desktop and browser imports call no Slack API | W profiles.json or .env files. R Slack desktop LevelDB (slack-app.ts:20: mac `~/Library/Application Support/Slack/Local Storage/leveldb`; linux `~/.config/Slack/…`, snap, flatpak; win `%APPDATA%\Slack\…`), Chrome and Firefox stores (rows below). Browser DBs are copied to `os.tmpdir()` first | TTY: 5-way menu (auth.ts:799-845), then `[y/N]` for a browser read (auth.ts:57). Off a TTY: `--token`, otherwise stdin is read to EOF (`No token provided on stdin.`, exit 1, seen). `--from-*` without `--yes` off a TTY throws | Linux-only browser scan inside importFromDesktop (auth.ts:126); `extractChromeSessions` is Linux-only (slack-app.ts:459); the desktop xoxd comes from the Slack Cookies DB plus the Keychain item "Slack Safe Storage" on **macOS only** (slack-app.ts:67-100) | XL |
| `login` (hidden) | cli.ts:8891 | auth.ts:710 cmdAuthLogin | same 7 options as `auth login`; not in `--help` | as `auth login` | as `auth login` | as `auth login` | as `auth login` | S (once `auth login` is done) |
| `auth login chrome` | cli.ts:8536 | auth.ts:463 cmdAuthLoginChrome | `-p/--profile str` (help also lists the inherited login options, which are parsed and ignored) | none | R Chrome `Local State` (email, slack-app.ts:231) and each `Default`/`Profile N` `Local Storage/leveldb` (.log plaintext, .ldb Snappy via leveldb.ts:133). macOS also reads the Cookies DB. W profiles.json (setUserCookie profiles.ts:217, addProfile with `identity`) | profile-choice prompt when several have sessions and stdin is a TTY; otherwise exit 1 with a `--profile` hint | `chromeUserDataDir` (slack-app.ts:354) returns `""` on Windows, so it **never finds a session there**. macOS: `security find-generic-password -a Chrome -s "Chrome Safe Storage" -w`, PBKDF2-SHA1 ×1003 | L |
| `auth login firefox` | cli.ts:8545 | auth.ts:551 cmdAuthFirefox | `-w/--workspace str` (redefined: help prints `-w, -w, --workspace`); inherited login options | none | R profiles.json, Firefox `profiles.ini` + `<profile>/cookies.sqlite` (slack-app.ts:492-570). W profiles.json (setCookie profiles.ts:202) | workspace pick, `[y/N]`, profile pick. **`--yes` is not passed through** (cli.ts:8551), so off a TTY it always fails with "requires confirmation" | per-OS Firefox paths (slack-app.ts:492) | M |
| `auth tokens` | cli.ts:8584 | auth.ts:676 cmdAuthTokens | `-w/--workspace str` (redefined) | none | R config | no | none | S |
| `auth save` | cli.ts:8590 | auth.ts:692 cmdAuthSave | `--envfile str (required); -w/--workspace str` (redefined) | none | R profiles/lockfiles. W `<envfile>` (saveToEnvFile: replaces `KEY=`/`KEY =` lines, `trimEnd()+"\n"`, chmod 0600 before and after) | no | chmod skipped on win32 | S |
| `auth ls` (`status`) | cli.ts:8601 | inline; profiles.ts:169 listProfiles | none | none | R profiles.json + both lockfiles | no | none | S |
| `auth use <name>` | cli.ts:8607 | inline; profiles.ts:241 useProfile, :84 writeLockfile, cli.ts:197 ensureSlackCliDir | `name str (req); -g bool=false` | none | W `./.slack-cli/.gitignore` (`*\n`) **before** the profile check (left behind when it fails), then `.slack-cli/workspace` (`name\n`), or `~/.slack-cli/{.gitignore,workspace}` with `-g` | no | none | S |
| `auth logout` (`rm`, `remove`) `<name>` | cli.ts:8619 | profiles.ts:234 removeProfile | `name str (req)` | none | rewrites profiles.json (leaves lockfiles and `users{}`) | no | none | S |
| `auth cookie` (`chrome`) | cli.ts:8628 | auth.ts:320 cmdAuthChrome | `-w/--workspace str` (redefined); `-p/--profile str; --yes bool=false` | none | R profiles.json, Chrome `Network/Cookies` or `Cookies` (+`-wal`) copied to tmp. W profiles.json (setCookie) | workspace pick, `[y/N]`, candidate pick (always prompts when >1 profile) | Linux: v10 key = PBKDF2("peanuts","saltysalt",1,16,SHA1); v11 key from `secret-tool lookup application chrome`; AES-128-CBC with two IV layouts plus a 32-byte sha256(host_key) prefix (slack-app.ts:280-316). macOS: Keychain plus PBKDF2 ×1003. Windows: chromeCookieWin.ts:186, an elevated PowerShell (UAC, a `schtasks` SYSTEM task, VSS copy, SYSTEM+user DPAPI, CNG "Google Chromekey1") writing to `C:\ProgramData\slack-hub-abe`, then AES-256-GCM / ChaCha20-Poly1305 in-process (:142, :172). **Unreachable in practice:** pickChromeCookieWindows (auth.ts:273) calls discoverChromeSessions, which returns `[]` on Windows | L (unix) / XL (win) |
| `auth firefox` | cli.ts:8643 | auth.ts:551 cmdAuthFirefox | `-w/--workspace str` (redefined); `--yes bool=false` | none | as `auth login firefox` | as above (here `--yes` works) | per-OS Firefox paths | M (shared with login firefox) |
| `relay` (bare) | cli.ts:8655 | demandCommand cli.ts:8693 → .fail: msg, blank line, help, exit 1 | none | none | none | no | none | S |
| `relay init [dir]` | cli.ts:8659 | relayInit.ts:139 initRelay, :163 initReport | `dir str="slack-hub-relay"; --name str; --force bool=false; --slack-hub str` | none | W `<dir>/{package.json (dep "^"+pkg.version), wrangler.jsonc, src/index.ts, .gitignore, README.md}`. Refuses existing files without `--force` (exit 2: `slack relay init: …` + `  exists: f`) | no | none | S |
| `relay health` | cli.ts:8681 | relayInit.ts:182 relayHealth | `--url str; --token str` (defaults `$SLACK_RELAY_URL`, `$SLACK_RELAY_TOKEN`) | GET `<url>/health`, `authorization: Bearer`, 10 s timeout (not under /api) | none | no | none | S |
| `stream` | cli.ts:8695 | inline cli.ts:8716-8858 → stream.ts:674 runStream; webClient stream.ts:66; relay.ts:125 relaySubscriber | `-e/--grep str (req); -i/--ignore-case bool=false; --channel array; --replies-to array; --json bool=false; --once bool=false; --since str; --interval str="45s"; --thread-window str="3d"; --thread-scan str="3m"; --calls-per-min num=40; --state str; --as-user bool=false (redefines the global); --relay bool=true; --reconcile str="5m"; --inbox bool=false; --reactions bool=false` | `auth.test` via raw fetch that reads `X-OAuth-Scopes` (slack.ts:236; no rate-limit wait), for the bot as well when streaming as the user; `bots.info` (`--replies-to B…`); `conversations.info` (`--channel` ids) / resolveChannel; `users.conversations` (types=public_channel,private_channel,im,mpim, retried type by type on missing_scope); `conversations.history` (limit 200, oldest, cursor); `conversations.replies`; `users.info`; `reactions.get` (relay `--reactions`). Relay: WS `ws(s)://<relay>/ws?after=&epoch=` with subprotocols `slack-hub-relay.v1`, `slack-term-relay.v1`, `bearer.<b64url(token)>`, ping every 25 s, ack every 32 bells / 100 ms; falls back to SSE `GET <relay>/stream` (relay.ts:230) | W state `${XDG_STATE_HOME:-~/.local/state}/slack-hub/stream/<sha256(JSON)[:16]>.json` (tmp `.<pid>` + rename, stream.ts:310) and `<state>.lock` (pid, `wx`, stale-pid takeover, stream.ts:318). `--inbox`: W into the inbox/ of every registered `.slack-hub/` (inbox.ts:72 deliver, scope.ts:417 registeredScopes) | Long-running poll loop with a token-bucket pacer (stream.ts:624), phi backoff (:239), relay reconnects, SIGINT/SIGTERM through AbortController. `--once` exits 0 (matches), 2 (none) or 3 (failure); a fatal auth.test exits 3 | none (pid liveness check) | XL |
| `tail [target]` | cli.ts:8860 | tail.ts:221 cmdTail; rtm.ts:170 tailRTMImpl | `target str; --since str; --thread str; --watch-thread str; --me bool=false; --interval num=60000; --timeout str; --exit-on-message bool=false; --rtm bool=true` | resolveChannel (names/users through fork A's resolver; `@user` opens a DM); `conversations.info` preflight; `conversations.history` (limit 1 to seed, then each poll); `conversations.replies` (limit 50, `--thread`/`--watch-thread`); `auth.test` (`--me`/`--exit-on-message`); `users.info`. RTM (xoxc + cookie, no since/timeout/exit-on-message): POST form `client.boot` (`token=` in the body + `Cookie: d=`, slack.ts:172), then a WebSocket to the returned url; 3 attempts 2 s apart, then `RTM unavailable — switching to polling.` | none of its own (in-memory caches); resolveChannel may touch cache.json (fork A) | Runs until SIGINT (exit 0), `--timeout`, or `--exit-on-message`. Writes through `process.stdout.write`; RTM prints `Connected via RTM (experimental).` on stderr | none | L |
| `agent` (bare) | cli.ts:6205 | demandCommand agent.ts:147 → "Choose agent status or agent run." exit 1 | none | none | none | no | none | S |
| `agent status <target> <status>` | agent.ts:120 | agent.ts:121-126 | `target str (req); status {processing,active,suspended,closed} (req); --title str; --bot-token-env str` | POST JSON `agents.sessions.setStatus`, then `agents.sessions.rename` (agentPost slack.ts:196: xoxb only, 10 s timeout). resolveChannel for a `#name` target | R `.slack-hub` aliases (parseTargetThread cli.ts:1327 → lookupAlias) | no | none | S |
| `agent run <target> -- cmd…` | agent.ts:128 | agent.ts:131-145 → runAgent agent.ts:40 | `target str (req); --every num=300 (>0, <3600); --close bool=false; --title str; --bot-token-env str`; the command is `process.argv` after the first `--`, taken raw | setStatus `processing` → rename → heartbeat every `--every` s → final `active`/`closed` | as `agent status` | spawns the child (stdio inherit). SIGINT/SIGTERM are forwarded, SIGKILL follows 5 s later. Exit is the child's code, 128+signo, or 127 when the spawn fails | signal numbers from `os.constants.signals` | M |

**Middleware and the login fallback**

- cli.ts:6162 returns early for `auth`, `login`, `agent`, `sent` and `relay`, so no token, bot-intent or user-session check runs for anything in this group except `stream` and `tail`. Those two do run it, and it calls `resolveToken`. Two effects: `slack tail` without a token prints `No Slack token found…` and exits 1 before the handler starts (seen). `stream` fails with `Workspace not selected` when profiles exist and none is selected, even if it would have streamed with SLACK_BOT_TOKEN.
- `No profiles configured` → cmdAuthLogin (cli.ts:6195-6200: prints `No workspace configured. Let's set that up:\n` on stdout, runs the wizard, exits 0) **is dead code**. Nothing in ts/ throws that message any more. profiles.ts lost the throw in commit 3634640 ("env-file token resolution"), and resolveToken now ends with `No Slack token found.…`. The Rust port should not implement this branch; a parity case should show that a missing token exits 1.
- `.fail()`: `auth` and `relay`/`agent` without a subcommand behave differently. Bare `auth` hits `$0`, which calls showHelp and exits 0. The other two hit demandCommand: message, blank line, help, all on stderr, exit 1.

**Testability**

- **Can be tested against the mock as it is now** (stdout, stderr, requests, files): `auth`, `relay` and `agent` bare; `auth token` (with and without a token, `--token xoxp-…` → auth.test → profiles.json); `auth env`, `tokens`, `save`, `ls`, `use` (±`-g`, missing profile), `logout`; `login` and `auth login --token …`; `auth login` with stdin at EOF; `relay init` (after normalising the token); `relay health` (the mock maps `/health` to fixture key `health`; pass `--url {mock}`; `__status: 401` and non-JSON via `__raw`); `agent status` (inline fixtures for `agents.sessions.*`; POST JSON bodies compared); `agent run … -- sh -c 'exit 3'` with the default `--every 300`, so no heartbeat fires; `tail` usage errors and the preflight error paths; `tail #c --exit-on-message --no-rtm` with `__sequence` on `conversations.history` (seed, then a new message from someone else); `stream --once` with fixtures relative to load time, as NEWS_CASES does.
- **Harness extensions needed:**
  1. `stdin?: string`. The runner uses `stdio: "ignore"`, but `auth token`/`login` read a piped token.
  2. File **modes** in the snapshot (profiles.json and .env files are 0600). It compares content only.
  3. Normalisers: the relay-init RELAY_TOKEN (64 hex characters); stream state-file timestamps.
  4. Browser fixtures written under HOME (every path is `$HOME`-relative on unix). Slack desktop `~/.config/Slack/Local Storage/leveldb/000003.log` is plain JSON with `"token":"xoxc-<team>-…"` of at least 40 characters; `.ldb` needs Snappy blocks (literal-only, as tests/leveldb.test.ts builds them). Firefox `~/.mozilla/firefox/{profiles.ini,<p>/cookies.sqlite}`, built with bun:sqlite in the harness. Chrome `~/.config/google-chrome/{Local State,Default/Network/Cookies,Default/Local Storage/leveldb}` with v10 "peanuts" AES-CBC, which is deterministic. No such on-disk fixtures exist today; the unit tests synthesise buffers in memory.
  5. PATH stubs: `secret-tool` (Linux v11) and `security` (macOS Keychain; execSync goes through /bin/sh, so PATH finds the stub; macOS runner only).
  6. A pty that **writes** scripted answers. The PTY helper at tests/parity/runner.ts:344 only reads.
  7. A WebSocket server in the mock: RTM (a `client.boot` fixture returning `ws://<mock>/rtm`) and relay `/ws`, plus SSE on `/stream`. The unit tests use in-process fakes (tests/rtm.test.ts FakeWS, tests/relay-ws.test.ts FakeWs).
  8. Signal delivery after N ms (tail/stream SIGINT, agent run SIGTERM).
  9. A clock. stream/tail derive `oldest` and the cursors from `Date.now()`, so the requests' `oldest` params and the state-file contents differ run to run unless TS gains a fake-now hook (it has `_internals.now` only for in-process tests).
- **Cannot be tested in CI:** the Windows app-bound path (UAC elevation, SYSTEM scheduled task, VSS, DPAPI, CNG; chromeCookieWin.ts:186), the real macOS Keychain consent dialog, a real GNOME keyring, real Slack desktop data, and a deployed relay. Recommendation: **keep `auth cookie` on Windows, and every auth wizard branch that runs when stdin is a TTY, on the TS hand-back permanently** (hand back whenever `stdin.isTTY` for `auth login`/`login`/`auth app`/`auth token`/`auth cookie`/`auth firefox`). Port only the non-interactive, flag-driven paths. `agent run` signal semantics and RTM tail are cheap to hand back as well (RTM only with xoxc plus a cookie).

**Shared helpers seen (to become Rust infra)**

- Profile store writers (config.rs only reads today): profiles.ts:65/71 load and save (`JSON.stringify(store,null,2)+"\n"`, mkdir -p, chmod 0600 before and after the write), :186 addProfile (moves the cookie up to `users[identity]`), :202 setCookie, :217 setUserCookie, :234 removeProfile, :241 useProfile with :84 writeLockfile (`.gitignore` `*\n`), :169 listProfiles (effective cookie, `current`), :148 saveToEnvFile, :347 resolveBotToken; cli.ts:197 ensureSlackCliDir. Key order needs js.rs `key_order`/`stringify_pretty`.
- auth.ts:23 slugify, :52 ask (readline + JS trim), :57 allowBrowserProfileRead, :64 saveToken, :117 importFromDesktop, :157 saveImportedSessions.
- Browser stores: slack-app.ts:103 scanLevelDbSessions (regex over latin1 text, ±2000/±500-character windows, Map ordered by teamId), leveldb.ts:33 snappyUncompress and :133 ldbDecompressedBytes (if that yields nothing, the raw bytes are scanned), slack-app.ts:507 profiles.ini parser, :231 Local State email, :318 chromeProfileName, a SQLite reader on a temp copy plus `-wal` (bun:sqlite → rusqlite bundled), PBKDF2-SHA1 + AES-128-CBC (:280), AES-256-GCM/ChaCha20 (chromeCookieWin.ts:142, :172).
- HTTP: slack.ts:217 authTest; :236 authScopes (raw GET that reads a response header; its own error text); :266 botsInfo; :132-180 callSession/postSession (form body, its own invalid_auth texts); :1330 clientBoot; :196 agentPost (JSON POST, timeout, xoxb guard); plus fork A's resolveChannel, history, repliesPage, userConversations, userName, conversationInfo. A non-`/api` GET with a timeout for relay health.
- Durations and targets: tail.ts:5 parseSince (also stream's parseDuration), tail.ts:209 resolveThreadTs, cli.ts:1327 parseTargetThread.
- Stream state: stream.ts:289 loadState, :310 saveState (atomic), :318 acquireLock (pid file with liveness), :624 paced, :239 phiDelay, :471 humanLine.
- WebSocket client (tungstenite) with subprotocol auth (relay.ts:84 bearerProtocol), an SSE parser (relay.ts:55 parseSse), and the RTM loop (rtm.ts:69).

**Hard to make byte-identical**

- yargs help for redefined options: `-w, -w, --workspace` (auth tokens, save, cookie, firefox, login firefox); the parent's options shown in `auth login chrome`/`firefox` help; stream's redefined `--as-user` (different text, `default: false`).
- readline and EOF: prompts go to stdout with no newline; `auth app` on a closed stdin exits 0 after printing the prompt; `--token ""` reads stdin.
- `auth login firefox --yes` ignores `--yes`; Windows `auth cookie` and `auth login chrome` always print "No Slack session found in Chrome". Parity means copying both bugs; tell the owner.
- Runtime wording inside output: relay health `cannot reach <url>/health: <bun fetch error text>`; stream `state file … is unreadable (<JSC JSON.parse message>)`; `new RegExp(--grep)` errors (`slack stream: Invalid regular expression: …`, JSC wording). `--grep` semantics need a JS-compatible regex engine (`regress` crate), or a hand-back for anything outside a safe subset.
- The stream state key is sha256 over `JSON.stringify([url, userId, re.source, re.flags, sortedChannels, …])`. `RegExp.source` normalisation (`/` → `\/`, empty → `(?:)`) changes the file name.
- `auth tokens` quotes values outside `[A-Za-z0-9._=-]` with JSON.stringify (js.rs `quote`); `auth env` single-quotes and rejects `\r\n\0'`.
- relay init: a random token, and `^<package.json version>` baked into the generated package.json.
- agent run: exit 128+signo from `os.constants.signals`; ordering of the heartbeat against the final status write.
- tail: stdout/stderr interleaving (`process.stdout.write` against console.error) and when the RTM "Connected" line appears.
- LevelDB scanning: latin1 decoding, regex windows, and Map insertion order decide the profile order and the printed lines.

## 3. Shared Rust infrastructure still needed

What rs/src has today: `api.rs` (GET + rate-limit wait + `withRateLimitRetry`),
`config.rs` (dotenv, profiles, lockfiles, token/cookie, hands back on
settings.yml), `cli.rs` (a 3-kind option parser, `fail`), `msgfmt.rs`
(`formatMsgLine`, mentions, dates, attachments), `out.rs` (console semantics),
`cache.rs` (user handles), `newlines.rs`, `js.rs` (number/string/JSON-pretty
semantics), `js_fallback.rs` **v4** (rustify's template is v6, with
`attempt`/`commit` and panic-as-decline). Everything below is missing. Each
item names the TS it must mirror; "owner" = the package in section 4 that
builds it.

| # | Infra | Mirrors (TS file:line) | Notes / decisions | Owner |
|---|---|---|---|---|
| I1 | **Hand-back v6.** Replace js_fallback v4 with rustify's v6 (`attempt`, `commit`, panic → silent hand-back before the first output/request; `RUSTIFY_HANDBACK_TRACE`). Every native command returns its whole answer or `HandBack`; writers call `commit()` before the first POST. | rustify templates/rust/js_fallback.rs; docs/porting.md "Handing back safely" | Prerequisite for every write package: after a POST there is no way back. | P1 |
| I2 | **Command-spec parser.** A table per command (positionals incl. variadic `<file..>`/`[choices..]`, options: name, aliases, type string/number/boolean/array, `choices`, `default`, `demandOption`, `conflicts`, boolean negation `--no-x`, camel-case twins) that accepts exactly the yargs shapes the cases prove (`--x=v`, `-x v`, repeated array options) and returns `None` (hand back) for the rest (`-n10`, `--flag true`, duplicates of scalars, `--`, unknown options, missing positionals). Number options: yargs-parser's `Number()` and NaN rules. Group commands with a `$0` default (`lists`, `todos`, `drafts`, `auth`, `auth login`). The `agent run <target> -- <cmd…>` form needs `--`. Generate the tables from the TS (a bun script that walks every `--help`, as this survey did, or yargs' internal command instance) and check them in CI so they cannot drift. | yargs 18.0.0 / yargs-parser 22.0.0 config in ts/cli.ts:6135-8913, ts/agent.ts:114-148 | Generalises rs/src/cli.rs:37 `parse`. | P1 |
| I3 | **Help and usage-error renderer** (optional; until then, hand back). yargs' layout: usage line, description, `Commands:`/`Positionals:`/`Options:` sections, `[aliases: …]`, `[string] [required] [default: …] [choices: …]`, 80-column wrap off a TTY and terminal width on one (cliui), y18n strings from yargs' 28 locale files picked by `LC_ALL`/`LC_MESSAGES`/`LANG`/`LANGUAGE`; usage errors "Not enough non-option arguments…", "Unknown argument(s): …", "Invalid values:…", "Missing required argument:…", demandCommand messages, `showHelpOnFail(true)` groups printing two empty lines. | node_modules/yargs/build/lib/usage.js, yargs-factory.js:1072 (locale), validation.js; node_modules/yargs/locales/*.json | Low value (not on a hot path), high risk: keep hand-back unless the generator can verify every page in CI. | P16 |
| I4 | **Global middleware.** `@who` split + `applyIdentity`; dotenv **provenance** (`dotenvSource`, `globalDotenvValue`) for the bot-intent check; `resolveBotToken`; `botIntentRefusal`; `listIdentities` + `userSessionRefusal` + `inAgent`; `--as-bot` forced by `@bot`; the exempt-command list. | ts/identity.ts:31-171; ts/botIntent.ts:13-70; ts/cli.ts:166-195, 6124-6204; ts/profiles.ts:347 | config.rs must record which file set each variable. | P1 |
| I5 | **settings.yml / YAML reader.** `Bun.YAML.parse` compatible for the shapes slack-hub reads (`identities`, `prefix` incl. the `[lane]`-is-a-list quirk, `channel`, `as_bot`, `subscriptions` with string-only `thread_ts`, `restrict_to_subscriptions`, `auto_subscribe`, `nudge_after_min`, `owner`), with `readSettingsFile`'s validation and error text `<path>: <bun's message>`. Accept a conservative subset (block maps, plain/quoted scalars, flow/block seqs, comments) and hand back anything else (anchors, tags, multi-docs, odd numbers like `0x`, `1_000`, `.inf`, YAML 1.1 booleans), proven by a differential test against `Bun.YAML` over a corpus + fuzz. **Emitter** matching `Bun.YAML.stringify` byte for byte for the shapes written (settings.local.yml/settings.yml by alias set/unset/import and init; inbox/outbox/sent entries): YAML-1.1-ish keys such as `n` quoted, a trailing space after a nested map's key, numeric-looking strings (`"1700000000.000100"`) and `yes` quoted, multi-line strings double-quoted with escapes; `updateSettings` keeps leading comments. | ts/scope.ts:187-256, 287-392; ts/identity.ts:51-73 | The single largest unlock: today any settings.yml hands search/news/thread back, and configured machines have one. | P2 |
| I6 | **Scope files.** `findScope` (walk to `/` for `.slack-hub`/`.slack-term` dirs), `globalScopeDir` (`SLACK_HUB_HOME`), `lookupAlias`/`listAliases`, `atomicWrite` (`<path>.tmp-<pid>-<Date.now()>` + rename, mode 0600), `withFileLock` (`<path>.lock` O_EXCL, stale after 10 s, wait 5 s, 25 ms naps), scope registry `~/.config/slack-hub/scopes`, `initScope` (README, settings template, .gitignore, subdirs). | ts/scope.ts:28-475; ts/brand.ts | | P2 |
| I7 | **API writes and other transports.** `post` (JSON body = `JSON.stringify` compact, insertion order, JS number text), `postSession`/`callSessionOnce` (form body `token=…&…` in URLSearchParams order, cookie only when given, its own error texts), `authScopes` (raw GET, reads `x-oauth-scopes`, **no** rate-limit wait), raw octet-stream POST to `upload_url`, raw authenticated GET for downloads (status text as bun reports it), `agentPost` (10 s abort). Compact `JSON.stringify` in js.rs (only pretty exists). | ts/slack.ts:74-215, 236-262, 1279-1342; ts/cli.ts:5899-5928 | Transport failures print bun's words: reads hand back (repeat the GET); **writes cannot** — see risk R1. | P3 |
| I8 | **Name and target resolution.** `resolveChannel` (permalink, IDs, `#ID`, bare `U…` → DM, `@me/@you` via auth.test, `@name` via `searchUsers` with the Slack Connect IM scan, `#name` via paged conversations.list), `resolveChannelCached`, `resolveUserId`, `searchUsers`, `userNotFoundError` (3 texts), `findExistingDm`/`dmWithUser`/`openDm`, `normName`/`memberMatches` (Unicode `toLowerCase`/NFKC? — check), `parseSlackPermalink`, `splitRefTs`, `parseInputTs`/`isoToSlackTs`, `parseTargetThread`, `resolveReplyTarget`, `messagePlace`, `destLabel`, `selfIdentity`/`selfLookup`, `imCounterpart`, `isSelfDmChannel`, `userInfoPair` vs `userName` fallbacks, channel entries in cache.json. | ts/slack.ts:742-1108; ts/todo.ts:276-320; ts/cli.ts:268-280, 1292-1456, 2430-2470, 2918-3016 | Unicode case mapping must come from a bun-generated table (porting.md "Unicode follows the toolchain"). | P3 |
| I9 | **Write pipeline.** `safetyCode` (SHA-256, `sha2` crate), `requireCode` (stdout preview, quiet-hours line, stderr code lines, exit 1), `quietHoursNotice` (en-GB `Intl.DateTimeFormat` with weekday — reproduce ICU's exact text, `chrono-tz`), `recipientTzFor`, `guardUrlBoundaries`/`fixUrlBoundaries`/`linkifyRichText`, `unescapeArg`/`escapeArg`/`shQuote`, `isStdinArg`/`stdinText`, `maskSecrets`, `stripTerminalControls` (UTF-16 code-unit regex incl. C1 and bidi), `friendlySlackError` + `SCOPE_FOR_METHOD`, `encodeMentions`/`encodeMentionsDetailed` (users.list, then conversations.members + users.info; CJK longest-prefix)/`findUntaggedMentions`/`mentionWarnings`, `blocks: [{type: "markdown", text}]` on send/edit/schedule (no rich_text building; dropped for ask/poll bodies on edit), `postWithMetadata` (retry once without `metadata` on `/: (invalid_metadata\w*|metadata_\w+)$/`), the send-only warnings (choice hint, self-DM, unreplied guard `SLACK_UNREPLIED_WARN`, duplicate guard: Dice bigram ≥ 0.82, cli.ts:1558-1600), `senderLabel`/`fromLine`. Read-back (`storedAsSent`, `normText`, `emojiMap`, `firstDifference`, ts/readback.ts) is pinlog's only (P11). | ts/cli.ts:1167-1290, 1514-1600, 2471-2818; ts/quietHours.ts; ts/urlGuard.ts; ts/escapes.ts; ts/format.ts:390-480; ts/readback.ts; ts/slack.ts:491-540 | Exact list of the send pipeline's steps: section 2 (send rows) and P4. | P4 |
| I10 | **Sent log.** SQLite (`rusqlite` with `bundled`) at `$SLACK_HUB_SENT_DB` or `~/.config/slack-cli/sent.sqlite`, same `SCHEMA` + `ALTER`s, chmod 600, fail-soft warnings (`SENT_LOG_UNAVAILABLE`), `recordSent`, `querySent` (LIKE escaping), `parseSince`, `markAsk*`, `uncollectedAsks`, `senderAlive`/`pidAlive`. Attribution: `ps -o ppid=,comm= -p` walk (12 levels; keep spawning `ps` rather than reading /proc so both see the same), `git rev-parse --abbrev-ref HEAD`, `hostname()`, env overrides; `attributionMetadata`. | ts/sentlog.ts:83-494 | The file's bytes will differ from bun:sqlite's (SQLite version in the header): the harness must compare rows, not bytes (H2). | P4 |
| I11 | **Output writers.** Compact JSON (jsonl), JSON pretty (exists), tsv escaping (`tsvLine`), `slimMsg`/`slimFiles`, `formatYmdHmsUtc`, `formatYmdHm`, `fmtPostAt`/`parsePostAt` (sv-SE Intl + short zone names), `fmtSize`, UTF-16 `slice`/`padEnd`/`padStart` (js.rs has `pad_end_slice`), `String(x)` of any JSON value, the hand-rolled YAML of `user ls --format yaml`. | ts/cli.ts:241-470, 5344-5384; ts/format.ts:436-480 | | P3 (compact JSON, jsonl), P5 (the rest) |
| I12 | **JS-semantics additions** to js.rs: `toLowerCase`/`toUpperCase` tables generated under bun; an ECMAScript regex engine (`regress` crate) for regexes that come from data (locale `choice_patterns` with flags `iu`, gitleaks rules after `goToJs`); `Intl` subsets used (en-GB, sv-SE, `resolvedOptions().timeZone`); `Array.prototype.sort` stability/NaN comparator behaviour (JSC); `Date.parse` of ISO strings and `new Date("YYYY-MM-DD HH:MM")` (local) vs date-only (UTC); `String.prototype.localeCompare` (ICU root collation, `listAliases`); `Number()`/`parseInt` (exist). | ts/locales.ts:103; ts/redact.ts:35; ts/quietHours.ts | | P1 (tables), P4 (regex engine, first used by choice hints), P8 (gitleaks) |
| I13 | **Profiles and credential files (writers).** `save` profiles.json (`JSON.stringify(store, null, 2)`, mode), `addProfile`/`setCookie`/`setUserCookie`/`removeProfile`/`useProfile`, `writeLockfile`, `saveToEnvFile`, `ensureSlackCliDir` (`.gitignore` = `*`). | ts/profiles.ts:65-250; ts/cli.ts:197-201 | | P13 |
| I14 | **Locale packs.** `locales/<lang>.json` from the package root (the binary must find it: `js_fallback::package_root`), `.slack-hub/locales/` overrides merged key by key, `askString` placeholder fill, `langOfLocale`, `choicePatterns`. | ts/locales.ts:1-110 | Packs are read at run time on purpose (editable): do not `include_str!` them. `send` needs `choice_patterns` for its choice hint, so P4 builds the loader. | P4 (P9 extends) |
| I15 | **Long-running runtime.** A small event loop (threads or tokio) for polling with `setTimeout` semantics, SIGINT/SIGTERM handling as bun does (exit codes 130/143, cleanup), websocket client (`tungstenite` + rustls) for RTM and the relay, `phiDelay` backoff. | ts/stream.ts, ts/tail.ts, ts/rtm.ts, ts/relay.ts, ts/agent.ts | Only P15 needs it. | P15 |
| I16 | **Browser credential readers** (only if they are ported at all): SQLite cookie DBs (Chrome, Firefox), Chrome cookie decryption (macOS Keychain `security` + PBKDF2/AES-CBC, Linux peanuts/libsecret, Windows DPAPI + AES-GCM), Slack desktop LevelDB reader. | ts/auth.ts, ts/chromeCookieWin.ts, ts/leveldb.ts | See P14. | P14 |

### Parity-harness changes (tests/parity/runner.ts, tests/mock.ts)

Needed before the packages that depend on them; each is a change for the
slack-hub owner and must keep `PARITY_SELF=1` green.

| # | Change | Needed by |
|---|---|---|
| H1 | Normalise per-run values in request bodies and files: `pid` in `metadata.event_payload`, `client_msg_id` (randomUUID), `client_last_updated_ts`, `atomicWrite` tmp names, `sent_at`/`*_at` columns. Prefer `SLACK_HUB_ATTRIBUTION=off` in most write cases and a few dedicated cases that normalise attribution. | P4 and every write package |
| H2 | Compare SQLite files by content: dump `sent.sqlite` rows (and schema) with bun:sqlite in the runner instead of comparing bytes. | P4, P9, P10 |
| H3 | Clock control: the quiet-hours line has minute resolution and sits on stdout of every gate. Options: run both implementations under libfaketime (Linux only; affects sleeps), or set `SLACK_QUIET_TZ` to an invalid zone (the TypeScript then prints no clock line at all) in ordinary write cases and add a few normalised cases that keep it (`🕐 …` masked, the `⚠ QUIET HOURS` decision forced with `SLACK_QUIET_START/END` so the hour is unambiguous). Relative fixtures (as NEWS does) for `dump`, todos `OVERDUE`, `ask --stale`, `schedule`. | P4+ |
| H4 | stdin: let a case supply stdin (`stdio: ["pipe", …]`). | send/reply/outbox add `-` |
| H5 | Mock: record `content-type`; substitute `{mock}` inside fixtures (download URLs, permalinks); binary raw bodies (base64); non-`/api/` routes; default answers for `reactions.add/remove`, `pins.add`, `conversations.rename`, `chat.getPermalink`; per-call sequences on POSTs keyed by body (exists: `__whenBodyIncludes`). | P6, P7, P8, P10, P11 |
| H6 | Websocket mock (RTM `client.boot` URL, relay `/stream` WS) and a time budget so long-running commands end (`--timeout`, SIGINT after N ms with the signal compared). tests/rtm.test.ts and tests/relay-ws.test.ts already contain in-process servers to start from. | P15, ask --watch |
| H7 | Process-tree fixture for `ask --pending --push` / `sent` liveness: fake `ps`/`ay` on PATH (the runner already controls PATH). | P10, P9 |
| H8 | pty cases for prompts (python3 pty exists for TERMINAL cases; extend it to feed input). | P14 (wizards), confirmations |
| H9 | Setup gains file mtimes (`inbox nudge`), binary files (seeded sent.sqlite, browser fixtures) and the snapshot records file modes (profiles.json and .env files are 0600). | P8, P10, P13, P14 |
| H10 | Pass `rememberEdits: true` to `startMock` for read-back cases (pinlog set). | P11 |

## 4. Work packages

Sixteen packages. **P1 lands alone first**; after it, each wave's packages can
run in parallel. Each package owns the Rust files listed (new files unless
marked), its own parity-case file, and one line per command in the dispatch
registry; it touches no other package's files. Shared infra is built by the
package named in section 3 and only extended (never rewritten) by later ones.

### Conventions P1 sets up so packages do not collide

- **Dispatch registry.** rs/src/registry.rs: one sorted line per native
  command path (`("channel ls", channel::ls)`), replacing the `match` in
  main.rs. Adding a command is a one-line, conflict-free change.
- **Spec tables.** rs/src/spec/<group>.rs, generated from the TypeScript
  (I2), one file per top-level command, so packages regenerate only their own.
- **Parity cases per package.** Done on the branch in `ea274cb`: the runner
  and shared fixtures live in tests/parity/runner.ts, and each package adds
  its own tests/parity/<group>.test.ts using `parity()`, `handedBack()`,
  `nativeWithRoot()` and `onATerminal()`. runner.ts and tests/mock.ts stay
  shared: each harness change (H1-H10) is made once, by the first package
  that needs it (listed per package), in a separate small commit that keeps
  `PARITY_SELF=1` green, so other packages can rebase onto it.
- **Write rule** (porting.md "Handing back safely"): a command decides
  native-or-hand-back before its first request; a writer calls `commit()`
  before its first POST and from then on reports every failure itself.

### Dependency graph

| Wave | Packages [dependencies] |
|---|---|
| 0 | **P1** core CLI and middleware |
| 1 | **P2** settings, scope, identities [P1] · **P3** transport, resolution, directory reads [P1] · **P4** write pipeline and `send` [P1; P3 for the switch-over] · **P13** auth (flags) and relay setup [P1] · **P16** help text, optional [P1] |
| 2 | **P5** reading [P2, P3] · **P6** channel writes and files [P3, P4] · **P7** send family [P2, P4; `edit`/`tick` also P9's message model] · **P8** local scope and sent log [P2, P4] · **P9** ask and poll [P4] · **P11** pinlog and reaction todos [P3, P4] · **P12** session-token APIs [P3, P4] |
| 3 | **P10** ask bookkeeping [P9] · **P15** realtime and long-running [P3, P8, P10] · **P14** interactive and browser auth, optional [P13] |

P4's pure modules (gate, quiet hours, URL guard, escapes, sent log) start in
wave 1 alongside P3; its `send` switch-over waits for P3's POST and
`resolveChannel`. P9 lands its pure ask/poll model module first, because P7's
`edit` needs its parsers. P2 is the package with the most user-visible effect:
until it lands, any machine with a settings.yml runs everything through bun.

### Package table

| Pkg | Name | Commands made native | Builds infra | Depends on | TS sources | Rust files (owned) | Parity-testing difficulty | Size |
|---|---|---|---|---|---|---|---|---|
| P1 | Core CLI and middleware | none new; `@who` error paths (no settings.yml), `-w`/`--as-user` everywhere, routing | I1 hand-back v6, I2 spec parser + generator, I4 middleware (identity apply, bot intent, user session, dotenv provenance), I12 Unicode case tables, dispatch registry | — | ts/cli.ts:166-210, 5930-6204, 8909-8918; ts/identity.ts; ts/botIntent.ts; ts/profiles.ts:251-385; ts/brand.ts | main.rs, cli.rs (→ spec parser), config.rs (provenance), js_fallback.rs, new middleware.rs, identity.rs, registry.rs, spec/ | Easy: env-only cases; refusals need a write command, so their cases are added by P4 with `send` | L |
| P2 | Settings, scope and identities | search/news/thread **with a settings.yml present**; `slack @who` with YAML identities; alias targets for later packages | I5 YAML subset reader + emitter, I6 scope files (findScope, atomicWrite, withFileLock, registry) | P1 | ts/scope.ts; ts/identity.ts:51-73; ts/brand.ts | yaml.rs, scope.rs | Medium: a differential corpus against `Bun.YAML` (in a bun test, not the parity runner) plus parity cases with settings files; error text `<path>: <bun message>` must be handed back (cannot be reproduced) | L |
| P3 | Transport, resolution, directory reads | `channel ls`, `channel get`, `user ls`, `user get` | I7 POST JSON / form session / raw fetch / `authScopes`, I8 resolvers (`resolveChannel`, `resolveUserId`, `searchUsers`, DMs, permalinks, `splitRefTs`, `parseTargetThread`), compact JSON writer | P1 | ts/slack.ts:74-262, 725-1140; ts/todo.ts:267-335; ts/cli.ts:228-240, 268-280, 583-625, 1292-1456, 6242-6641 | api.rs (extend), resolve.rs, target.rs, channel.rs, user.rs, jsonl.rs | Easy: GET fixtures; `user ls/get` compare against the local zone from `Intl…timeZone` (TZ pinned) | M |
| P4 | Write pipeline and `send` | `send` (incl. `--as-bot`, `--json`, `-` stdin, `--fix-urls`) | I9 gate/quiet hours/URL guard/escapes/stdin/mentions/metadata/send warnings, I10 sent log + attribution, I14 locale packs (choice hints); harness H1-H4 | P1, P3 (for the switch-over) | ts/cli.ts:1167-1290, 1457-1600, 2430-2818, 6008-6083, 6663-6697; ts/quietHours.ts; ts/urlGuard.ts; ts/escapes.ts; ts/sentlog.ts; ts/format.ts:120-480; ts/choiceHint.ts; ts/locales.ts; ts/newlines.ts; ts/slack.ts:491-540 | gate.rs, quiet.rs, urlguard.rs, escapes.rs, mentions.rs, guards.rs (dup/unreplied/self-DM/choice hint), locales.rs, sentlog.rs, attribution.rs, send.rs | Hard: pid/host in metadata bodies (H1), sent.sqlite bytes (H2), minute-resolution clock line (H3), stdin (H4); recipient tz for DMs needs `users.info` fixtures | XL |
| P5 | Reading | `read`/`msgs` (no target, `<target>`, alias, `--unreplied`, jsonl), `thread` (all targets, ISO ts, jsonl, tsv, `--since`), `dump` | I11 writers (slimMsg, tsvLine, formatYmdHm*) | P1, P2 (aliases), P3 | ts/cli.ts:228-540, 796-846, 6206-6240 | read.rs, thread.rs (extend), dump.rs | Easy-medium: fixtures relative to now for `dump`; NaN-sorting fixtures handed back | M |
| P6 | Channel writes and files | `channel invite`, `channel create`, `channel rename`, `files ls`, `download`, `upload` | raw upload/download paths of I7 | P3, P4 (gate only; no sent log) | ts/cli.ts:5534-5655, 5894-5928, 6283-6478, 8127-8186, 8295-8304; ts/slack.ts:353-380, 1279-1328 | channel_write.rs, files.rs | Medium: mock needs `{mock}` substitution in fixtures and binary bodies for `download`, `content-type` recording for `upload` (H5); `conversations.rename` inline fixture | M |
| P7 | Send family | `reply`, `edit`, `tick`, `delete`, `react`, `schedule send/ls/rm`, `doctor` | scope prefix/`keepLanePrefix`/`restrict_to_subscriptions` use, `asBotTarget`, `fmtPostAt` | P2, P4; `edit`/`tick` also need P9's pure ask/poll parsers (`askParseMessage` ts/ask.ts:562, `pollParseMessage` ts/poll.ts:131) — P9 lands its model module first | ts/cli.ts:1600-1840, 2369-2430, 5296-5534, 5957-6006, 6836-6888, 7618-7817, 7990-8013; ts/tick.ts; ts/botdoctor.ts | reply.rs, edit.rs, delete.rs, react.rs, schedule.rs, doctor.rs | Medium-hard: as P4, plus `rememberEdits` for read-back (exists in mock.ts, not passed by the runner), `post_at` clock for schedule | L |
| P8 | Local scope and the sent log | `init`, `alias ls/set/unset/who/import`, `inbox ls/nudge`, `done`, `outbox add/ls/flush`, `sent` | redaction (gitleaks rules on an ECMAScript regex engine), inbox/outbox file formats, YAML emitter use | P2, P4 | ts/scope.ts:49-475; ts/inbox.ts; ts/redact.ts; ts/vendor/gitleaks.toml; ts/cli.ts:1493-1513, 6698-7079, 7568-7617 | init.rs, alias.rs, inbox.rs, outbox.rs, redact.rs, sent.rs | Medium: files under HOME/work are compared already; seeded sent.sqlite needs a binary/SQL setup step (H2, H9); `outbox add` file names carry time and pid, `alias set` writes `added:` ISO times (normalise); mtimes for `nudge` (H9). Milestones: **P8a** init/alias/inbox ls·nudge/done/sent; **P8b** outbox + redaction | XL |
| P9 | Ask and poll | `ask` (post, `--wait`, `--waitFor`/`collect`, `--void`/`void`, `--reask`, `--edit`, `--explain`), `poll`/`vote` (post, `--results`, `--close`) | ask copy through I14 (extends P4's loader), reaction seeding, ask/poll message model (land the pure model first: P7 needs its parsers) | P4 | ts/cli.ts:2818-3681 (ask runtime), 3682-4189, 4650-5295, 7080-7566; ts/ask.ts; ts/poll.ts; ts/choiceHint.ts; ts/reactionSeed.ts; ts/locales.ts; locales/*.json | ask/{mod,model,wait,void,edit}.rs, poll.rs, seed.rs | Hard: polling loop needs answers on the first look (`__sequence`) or a fake clock; `SLACK_REACTION_SEED_GAP_MS=0`; POST defaults for `reactions.add/remove` (H5); exit codes 0-7 | XL |
| P10 | Ask bookkeeping | `ask --ls`, `ask --pending [--undelivered]`, `ask --pending --push` | sent-log queries, `senderAlive`, push lock, `ay` client | P9 | ts/cli.ts:4190-4649; ts/askPush.ts; ts/sentlog.ts:348-494 | ask/{ls,pending,push}.rs | Hard: seeded sent.sqlite, fake `ps`/`ay` on PATH (H7), the TS child is `bun ts/cli.ts` and the Rust child is the binary (the child must be at parity too) | L |
| P11 | Pinlog and reaction todos | `pinlog new/set/note/get/ls/pin`, `todo ls/set/flag/doctor`, `mytodo ls` | pinlog head/footer model, lock files under `~/.config/slack-cli/locks/`, read-back (ts/readback.ts) | P3, P4 | ts/cli.ts:693-795, 1845-2368, 6092-6122, 7817-7989, 8014-8125; ts/pinlog.ts; ts/todo.ts; ts/readback.ts | pinlog.rs, readback.rs, todo.rs | Medium-hard: the JST footer minute is in request bodies (H3); `rememberEdits`; `pins.add`/`reactions.*` defaults (H5); `todo ls` reuses native search | L |
| P12 | Session-token and newer APIs | `todos ls/add/done/edit/rm`, `drafts ls/new/get/edit/delete`, `lists <ref>`, `lists create/add/set/share` | form-POST session calls in use, `linkifyRichText`, Lists schema/cell model | P3, P4 | ts/cli.ts:847-1166, 5656-5893, 8187-8482; ts/slackTodos.ts; ts/lists.ts; ts/slack.ts:381-450, 1149-1278 | todos.rs, drafts.rs, lists.rs | Medium: `randomUUID`/`Date.now` in drafts bodies (H1); `__sequence`/`__whenBodyIncludes` for paged POSTs; `JSON.stringify` inside safety codes | L |
| P13 | Auth (non-interactive) and relay setup | `auth` (bare), `auth token` (`--token`, or a piped token when stdin is not a TTY), `auth env`, `auth tokens`, `auth save`, `auth ls`/`status`, `auth use`, `auth logout`, `login --token`/`auth login --token` (and their stdin forms), `relay init`, `relay health` | I13 profile/lockfile/env-file writers; non-`/api` GET with timeout | P1 | ts/auth.ts:23-116, 635-710; ts/profiles.ts:65-250; ts/relayInit.ts; ts/cli.ts:197-201, 8483-8694 | auth.rs, profiles_write.rs, relay_init.rs | Easy-medium: file modes (0600) not in the snapshot yet; relay token random (normalise); every branch that would prompt (stdin is a TTY) stays handed back | M |
| P14 | Interactive and browser credential import (optional) | `auth app`; flag-driven, non-TTY paths of `auth login --from-*`, `auth login chrome`, `auth login firefox`, `auth cookie` (Linux/macOS), `auth firefox`; everything that prompts stays handed back | I16 SQLite cookie readers, Chrome decryption (peanuts/libsecret/Keychain), LevelDB + Snappy | P13 | ts/auth.ts:117-630, 710-849; ts/slack-app.ts; ts/leveldb.ts; ts/chromeCookieWin.ts | browser/{chrome,firefox,leveldb,desktop}.rs | Very hard: fixture browser profiles under HOME, PATH stubs for `secret-tool`/`security`, writable pty; Windows path untestable — **recommend leaving on the TypeScript permanently** | XL |
| P15 | Realtime and long-running | `stream`, `tail`, `inbox listen`, `ask --pending --push --watch`, `agent status`, `agent run` | I15 event loop, signals, websocket/SSE client, stream state files | P3, P8, P10 | ts/stream.ts; ts/tail.ts; ts/rtm.ts; ts/relay.ts; ts/agent.ts; ts/cli.ts:4519-4580, 6903-6932, 8695-8890 | stream.rs, tail.rs, rtm.rs, relay.rs, agent.rs | Very hard: websocket mock (H6), signals after N ms, clock (cursors from `Date.now()`); only `--once`, `--exit-on-message` and `agent status`/`run -- sh -c 'exit 3'` are comparable today | XL |
| P16 | Help and usage errors (optional) | `--help` on every command, usage errors, bare groups | I3 yargs layout + y18n tables | P1 (spec tables) | node_modules/yargs/build/lib/{usage,validation,yargs-factory}.js; yargs locales | help.rs, y18n/*.json | Medium: deterministic per page, but terminal width on a TTY, 28 locales, `-w, -w, --workspace` duplicates; can be verified exhaustively by diffing every page in CI | M |

### Commands that are hard to test against the HTTP mock

| Command | Why | What the test needs |
|---|---|---|
| every confirm gate (send, reply, edit, tick, delete, ask, poll, pinlog, schedule, upload, lists, channel writes, outbox flush, drafts edit/delete, todos writes) | `🕐 <weekday, dd/mm/yyyy, hh:mm>` line on stdout, minute resolution | H3: a fake clock or a normaliser plus a separate decision check |
| send, reply, ask, poll, edit, tick, pinlog writes | `metadata.event_payload.pid/host/agent_pid/git_branch` in POST bodies; sent.sqlite bytes | H1 normalisers or `SLACK_HUB_ATTRIBUTION=off`; H2 row dump |
| send/reply/outbox add `-`, pinlog `--file -`, auth token/login (piped token) | read stdin | H4: case-supplied stdin |
| ask `--wait`/`--waitFor` (timeouts), poll loops | number of polls depends on wall time | answers on the first poll via `__sequence`; timeouts only with `--timeout 0`; otherwise a fake clock |
| ask `--pending --push` | spawns `ay`, itself (`slack ask --waitFor`), reads `/proc`, `ps -o lstart=` | H7: fake `ay`/`ps` on PATH, seeded sent.sqlite, the child runs the implementation under test |
| pinlog new/set/note | JST minute footer inside request bodies; lock dir | H3 for bodies; `rememberEdits: true` in the runner |
| drafts new/edit/delete | `randomUUID()`, `Date.now()` in bodies | H1 normalisers |
| download | file URL outside `/api/`, binary body, bun's status text | H5: `{mock}` in fixtures, base64 raw bodies |
| upload | raw octet-stream POST; Content-Type not recorded | H5 |
| dump, todos ls (`OVERDUE`), ask `--ls --stale`, schedule ls | relative to now | fixtures built relative to load time (as NEWS does) |
| stream, tail, inbox listen, ask `--watch`, agent run | never exit; websockets/SSE; signals; cursors from `Date.now()` | H6 websocket/SSE mock, signal after N ms, clock; only one-shot modes are comparable |
| auth wizard, auth app, auth cookie/firefox prompts | readline on a TTY | H8 writable pty — or keep handed back whenever stdin is a TTY |
| auth login chrome/firefox/desktop, auth cookie | browser stores, Keychain, libsecret, DPAPI | fixture profiles under HOME, PATH stubs; Windows/macOS Keychain untestable in CI |
| `--help` (all), usage errors | localised by `LANG`; terminal width on a TTY | P16's exhaustive page diff, or keep handed back |

## 5. Risks

### Hard to make byte-identical

| # | Risk | Where | Mitigation |
|---|---|---|---|
| R1 | **Failures after a write.** A transport error or a non-JSON body prints bun's own words (`fetch` errors, `JSON Parse error: …`), which Rust cannot reproduce. A read can hand back and repeat the GET; a write cannot (the JavaScript would post again). Same for handler exceptions whose text comes from the runtime (`RegExp`, `JSON.parse`). | ts/slack.ts:78-130 (`await res.json()`, `fetch`), every write path | Before porting writes (P4 onwards), ask the owner to make the TypeScript wrap transport/parse failures into its own fixed text (e.g. `Slack request failed on <method>: <kind>`), then port that text. Until then a native writer must stop with a message naming `SLACK_HUB_NO_NATIVE=1` and the case is a known difference. |
| R2 | **settings.yml through `Bun.YAML`.** No Rust crate parses exactly like it; configured machines all have the file; today any settings.yml hands search/news/thread back. Error text is bun's. | ts/scope.ts:200, ts/identity.ts:51 | P2: accept a proven subset, hand back the rest (and every parse error), differential corpus + fuzz against `Bun.YAML` in CI. |
| R3 | **Clock, `Intl` and ICU.** The quiet-hours line (`en-GB`, weekday, minute) on stdout of every gate; pinlog's JST footer inside request bodies; `fmtPostAt` (`sv-SE` with short zone names such as `GMT+9`); `resolvedOptions().timeZone`; yargs messages localised by `LANG`. ICU data and bun's ICU version move independently of Rust. | ts/quietHours.ts:35, ts/pinlog.ts:27-45, ts/cli.ts:5357, yargs y18n | Reimplement only the exact patterns used, from tables generated under the CI's bun; hand back unknown zones/locales; harness clock control (H3). |
| R4 | **JavaScript regex and Unicode semantics from data.** gitleaks rules converted by `goToJs`, locale `choice_patterns` (flags `iu`), `stream --grep` (user-supplied; also hashed into the state-file name via `RegExp.source`), `toLowerCase`, NFKC, JS `\s` (includes U+FEFF). | ts/redact.ts:35, ts/locales.ts:103, ts/stream.ts, ts/ask.ts:796 | An ECMAScript regex engine (`regress`), bun-generated case/normalisation tables, hand back code points outside them (porting.md "Unicode follows the toolchain"). |
| R5 | **Sent log and attribution.** SQLite bytes differ between bun:sqlite and rusqlite (header holds the library version); rows hold pid, time, host, git branch; the same pid/host go into every write's `metadata`. Even TS against TS differs. | ts/sentlog.ts | H1/H2: row dumps and normalisers in the runner; most write cases run with `SLACK_HUB_ATTRIBUTION=off`. |
| R6 | **Concurrent requests.** `Promise.all` fan-outs (search attachments, `poll --names`, pinlog `pick`'s two `authScopes`) make request order — and sometimes request count — depend on timing. | ts/cli.ts:5218-5295, 7826 | Reproduce the fan-out structure (count), and let the runner compare those cases' requests as a multiset. |
| R7 | **yargs edge shapes.** `poll --no-notify` is rejected by `.strict()`; `-w, -w, --workspace` in help where a command redefines `-w`; greedy array options (`--void`, `--invite`, `--col`); `agent run … -- cmd`; number coercion; `$0` default commands merging options into group help. | ts/cli.ts throughout | Spec parser accepts only proven shapes (I2); P16 or hand-back for help. |
| R8 | **TypeScript bugs a byte-identical port copies.** See the appendix; each must be copied, and fixed on both sides later by the owner. | — | Track in rustify's parity ledger (parity/slack-hub.toml). |
| R9 | **`slack --version`.** The binary answers it itself with `CARGO_PKG_VERSION` (rs/src/main.rs:41) — `0.2.0` on this branch — where the TypeScript prints package.json's `1.8.0`. No parity case covers bare `--version` (only `search q --version`, handed back). | rs/Cargo.toml, rs/src/main.rs:41 | Stamp the crate version from package.json at release (or read `<package root>/package.json`), and add a parity case. |
| R10 | **Child processes of itself.** `ask --pending --push` spawns `slack ask --waitFor …` via `process.execPath argv[1]`; under Rust the child is the binary, which may itself hand back. Requests from the child land in the same mock log. | ts/cli.ts:4622 | Port P10 only after P9's `--waitFor` is native, so both children answer the same. |

### Cannot be tested in CI

- Windows Chrome cookie extraction (`auth cookie` on win32): UAC elevation, a
  SYSTEM scheduled task, VSS, DPAPI, CNG (ts/chromeCookieWin.ts:186). In
  practice unreachable anyway (`chromeUserDataDir` returns `""` on Windows,
  ts/slack-app.ts:354).
- The real macOS Keychain consent (`security find-generic-password`), a real
  GNOME keyring (`secret-tool`), real Slack desktop data.
- A deployed relay worker; real `ay` delivery to a live agent; liveness of an
  agent pid as of a past `sent_at`.
- `ask --wait` with a real timeout, `stream`/`tail` running until a signal,
  `ask --pending --push --watch` (never exits) — only with H3/H6.
- Interactive prompts on Windows terminals (the pty cases are Linux/macOS only,
  tests/parity/runner.ts:362).
- Help wrapped at a real terminal's width.

Recommendation: keep P14 (browser/desktop credential import) and every
TTY-prompting auth branch on the TypeScript permanently; the binary hands
those back with no measurable cost to users (they run once per machine).

## Appendix: TypeScript behaviour a byte-identical port copies

Found while reading; each is reproduced by the port (parity demands it) and
reported to the owner, to be fixed on both sides in a separate change.
Earlier findings (Retry-After 0 spinning, the bot-token fallback chosen by
error text, `news` and the `-w` cookie, "Yesterday" = now − 24 h, dotenv
precedence) are in docs/slack-hub.md.

| # | Behaviour | Where |
|---|---|---|
| B1 | The "No profiles configured → login wizard" branch is dead: nothing throws that text any more (`resolveToken` ends with "No Slack token found"). Do not port it. | ts/cli.ts:6194-6202 |
| B2 | `poll --no-notify` is unusable: yargs negation yields `notify`, which `.strict()` rejects (`Unknown argument: notify`, help, exit 1). | ts/cli.ts:7447-7514 |
| B3 | `auth login firefox --yes` ignores `--yes` (not passed to `cmdAuthFirefox`), so it always fails off a TTY. | ts/cli.ts:8551 |
| B4 | On Windows `chromeUserDataDir` is `""`, so `auth cookie` and `auth login chrome` never find a session and the elevated DPAPI path is unreachable. | ts/slack-app.ts:354; ts/auth.ts:273 |
| B5 | `auth app` with stdin at EOF prints the manifest and the prompt, then exits 0. | ts/auth.ts:227 |
| B6 | `schedule ls <target>` fails with `Unknown argument` (the positional is declared but not in the command string). | ts/cli.ts:7706-7726 |
| B7 | Bare `channel`, `user`, `files`, `schedule` print `null` before the help (`demandCommand(1, "")` + `showHelpOnFail(true)`). | ts/cli.ts:6482, 6641, 7758, 8184 |
| B8 | `init`, `alias *`, `inbox ls/listen`, `done`, `outbox add/ls` demand a Slack token without calling Slack; `stream`/`tail` are not exempt from the token check either. | ts/cli.ts:6164 |
| B9 | `sent` and `ask --ls` create `sent.sqlite` on a read. | ts/sentlog.ts:260 |
| B10 | `todo doctor --fix` adds/removes reactions but is not in the write set, so the bot-intent and user-session refusals skip it. | ts/botIntent.ts:13 |
| B11 | Errors in `edit`, `delete`, `schedule` reach yargs `.fail` without `friendlySlackError`; `send`, `react`, `outbox flush` map them. | ts/cli.ts:7762-7817, 7639-7760 |
| B12 | `read` without a target, `dump`, `news` and the drafts mention lookups never pass the `-w` profile's cookie. | ts/cli.ts:507, 796, 541, 866 |
| B13 | Help prints `-w, -w, --workspace` where a subcommand redefines `-w` (auth tokens/save/cookie/firefox/login firefox). | ts/cli.ts:8549, 8587, 8595, 8632, 8647 |
| B14 | `drafts new` posts without a confirm gate, unlike every other drafts write. | ts/cli.ts:8399-8416 |
