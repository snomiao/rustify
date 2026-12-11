# Argument parsing: a standard for ported command lines

**Status: Adopted by the owner on 2026-12-09**, as proposed below: clap in
Rust, `util.parseArgs` in TypeScript, and one `cli.json` holding the help and
usage-error text of both sides. Two decisions stay open (see "Decisions"):
which projects take the unknown-flag change, and how projects get
`cli-spec.mjs`. A project that already ships keeps parsing as it does today
until it moves to this standard; a port of such a project copies its
TypeScript, as [porting.md](porting.md) says.

The owner asked that ported command lines parse their arguments with a
standard parser on both sides, TypeScript and Rust, instead of loops written
by hand. This page says how, with what was measured to decide it, and
lists the decisions that are the owner's. A template that implements the
standard is in [`templates/cli/`](../templates/cli), with an example that
runs both halves against each other in [`tests/e2e/cli/`](../tests/e2e/cli).

## In short

1. **Parsers.** Rust: clap 4, builder API, with only the `std` and
   `error-context` features (+266 KB stripped, +111 KB gzipped on x86_64
   Linux). TypeScript: `util.parseArgs` from `node:util`, which node and bun
   both carry: no dependency, no text of its own. yargs stays in the 14
   projects that use it. Their TypeScript does not change unless the owner
   approves a change.
2. **Parity.** One file per command line, `cli.json`, holds the grammar, the
   help text and the text of every usage error. Neither parser prints a word.
   Both halves print from `cli.json`, so help and usage errors are the same
   bytes on both sides. The parity cases for them are generated from the same
   file. Comparing exit codes only, with each side keeping its own text, is
   not recommended.
3. **Unknown flags.** Under the standard, a word that starts with `-`, comes
   before `--`, and is no option is a usage error. A project whose
   TypeScript reads such words as file names today changes only with the
   owner's approval, TypeScript and Rust in one change. Until then the port
   copies the TypeScript.
4. **Template.** `templates/cli/`: `args.ts` (parseArgs), `args.rs` (clap),
   and `cli-spec.mjs`, which checks `cli.json`, writes the Rust tables and
   generates the parity cases. On the example, 121 cases (a program with
   commands) and 43 (one without) give the same bytes and exit codes from
   the TypeScript under bun 1.4.5, from the same TypeScript under node
   24.22, and from the Rust with clap 4.6.10.

## Why now

dotenvdotenc 0.4.1: `dede dec --help` prints `dede: --help: not a .env file`
and exits 4, in the TypeScript and in the Rust alike. `dede.ts` reads `help`,
`--help` and `-h` only as the first word. After the command, its loop takes
out `-fk`, `--env-keys-file`, `--key` and five flags, and every other word
goes to `pairs()`. There, `--help` is resolved as a path, its name does not
start with `.env`, and the command dies with exit code 4. The Rust
(`rs/src/cli.rs`) copied that loop byte for byte, as a port must. Commands
that read no files do not look at the word at all: `dede setup --help` runs
`setup`, which writes `.gitignore` and the pre-commit hook, and `dede guard
--help` runs the guard.

A loop like that loses more than help:

- an unknown or misspelt flag is taken for a file (`dede status --quiett`);
- there is no `--`, so a file whose name starts with `-` cannot be named;
- `--key=TAKU` is a file, while `--env-keys-file=path` is an option;
- the loop in one half has to be written again, word for word, in the
  other.

## Where the projects are

Read from the checkouts on 2026-12-09 (`package.json` dependencies, imports,
`Cargo.toml`; genvx and gchat-cli on their port branches):

| | TypeScript | Rust |
|---|---|---|
| agent-yes, slack-hub, fbi-proxy | yargs | clap (derive, default features) |
| codehost, onenote-cli, qqdocs, winrpc, genvx, gchat-cli, rustdesk.skill, Comfy-AI, bunto | yargs | no parser crate |
| rechrome, chatwork-cli | yargs | no Rust in the checkout read |
| otoji | `cli/otoji-node.mjs`: by hand; unknown flags are dropped silently | clap (derive) |
| dotenvdotenc | by hand (`dede.ts`) | by hand (`rs/src/cli.rs`), a copy of the TypeScript |
| snocommit (set aside) | by hand | — |
| wtx | takes no arguments | — |

So 14 of 18 already use a standard parser in TypeScript, and that parser is
yargs. Two hand-written parsers are still in use: dotenvdotenc, the one that
started this, and otoji's pipe bridge.

The Rust gates of the yargs projects are hand-written on purpose. qqdocs's
`rs/src/args.rs` is the model. It accepts the plain spellings whose meaning is
not in doubt and hands everything else back to yargs, unread. yargs reads
many spellings that no other parser reads the same way: `--no-x`, `--dry-run`
equal to `--dryRun`, dotted names, numbers converted, a repeated option
turned into a list, `-n5`. A clap in front of yargs would need the same gate
in front of clap.

## 1. The parsers

### Rust: clap, with its own text switched off

Sizes, x86_64 Linux, rustc 1.97.1, clap 4.6.10, the scaffold's release
profile (`opt-level = 3`, thin LTO, `strip = true`). Each program reads
`-v`, `-n NAME` and files and prints them:

| Program | Stripped | gzip -9 |
|---|---:|---:|
| no parser (a loop) | 349,256 | 170,204 |
| lexopt 0.3 | 358,616 (+9 KB) | 174,097 |
| **clap, builder, `std` + `error-context`** (what `args.rs` needs) | **615,024 (+266 KB)** | **281,293 (+111 KB)** |
| clap, derive, `std` only | 616,304 | 282,253 |
| clap, derive, `std` `derive` `help` `usage` `error-context` | 746,584 | 339,801 |
| clap, builder, default features | 767,400 | 347,598 |
| clap, derive, default features (as agent-yes, slack-hub, otoji, fbi-proxy have it) | 787,160 (+438 KB) | 355,226 (+185 KB) |
| `tests/e2e/cli` (`args.rs`, two specs) | 641,136 | 294,670 |

Against what the projects ship: dotenvdotenc's `0.4.1-linux-x64` package is
1,834,751 bytes unpacked, so +266 KB is about +15%; qqdocs's
(2,968,372) about +9%; winrpc's (602,849) about +44%. The four crates that
link clap already pay nothing more. Start time: clap added about 0.1 ms per
start (median 2.87 ms against 2.77 ms over 200 starts each, on a machine at
load 12 on 8 cores). A release build of the example, clap included, took
8.5 s.

clap's own help, usage and error text is not used (see "Parity"), so the
features that make it (`help`, `usage`, `color`, `suggestions`) stay off.
`error-context` stays on: it carries which word was wrong. clap can be set
to read a line the way `util.parseArgs` tokenizes it. The table under
"TypeScript" below shows every difference found, and how `args.rs` sets clap
to avoid each one.

lexopt is the alternative where 266 KB matters (winrpc). It is a tokenizer,
like `parseArgs` with `tokens: true`, and the checks would be written once
in a template on top of it. The owner asked about clap, and four crates
already have it, so the template uses clap.

### TypeScript: `util.parseArgs`

Start under bun 1.4.5, median of 40 starts each, taken in turn on the same
machine:

| | Median | Fastest |
|---|---:|---:|
| no parser | 21.8 ms | 16.0 ms |
| `node:util` parseArgs | 27.9 ms | 19.7 ms |
| citty 0.2.2 | 33.8 ms | 24.4 ms |
| commander 15.1.0 | 47.7 ms | 32.8 ms |
| yargs 18.2.1 | 82.5 ms | 58.5 ms |

How each reads the spellings where they part (`-v` a flag, `-n` takes a
value; clap as `args.rs` sets it up):

| Line | clap | parseArgs | commander 15 | citty 0.2 | yargs 18, `.strict()` |
|---|---|---|---|---|---|
| `--bogus` | error | error (strict) | error, exit 1 | accepted, nothing said | help, then `Unknown argument: bogus`, exit 1 |
| `-n` with no value | error | error | error | `""` | `""` |
| `-n=foo` | `foo` | `=foo` | `=foo` | `=foo` | `foo` |
| `-nfoo` | `foo` | `foo` | `foo` | `foo` | `Unknown arguments: f, o` |
| `-n --x` | `--x` (`allow_hyphen_values`; an error without it) | `--x` as a token, an error in strict mode | `--x` | — | — |
| `--name a --name b` | the last wins (`args_override_self`; an error without it) | the last wins | the last wins | the last wins | a list |
| `-fk` as an option | cannot be said | cannot be said | refused when defined | — | — |
| text of its own | `Usage: <argv[0]>`, a layout that has changed between releases | none; the error's message differs between node and bun | own, wrapped to the terminal's width | own, coloured | own, localized by `LC_ALL`/`LANG` (measured in Japanese and German), wrapped to the terminal's width |

Why parseArgs:

- **It prints nothing.** Its errors are exceptions. With `strict: false` and
  `tokens: true` it hands back the line as tokens (option, value, typed name,
  position), and `args.ts` checks them in the order of the line. That is the
  order clap reports in. The tokens of node 20.19 and bun 1.4.5 were the
  same for 36 of the 37 spellings tried, and in CI node 24.22 and bun 1.4.5
  gave the same bytes for all 164 generated cases. In the other, `-- -v`, bun had
  dropped the `--` before the program saw it (see "The grammar"). The
  messages were not the same: for `-fk`, node says `Unknown option '-f'` and
  bun says `Unknown option 'f'`. So its messages are never shown.
- **It costs nothing to install** and about 6 ms to load. It is in node
  (tokens from 18.7, stable from 20) and in bun.
- **Its reading is clap's, but for one spelling.** `-n=foo` gives `=foo`,
  where clap gives `foo`. `args.ts` takes the `=` off, which is also what
  yargs does.
- Against it: it belongs to the runtime the user has, not to the lockfile,
  so a later bun could read a spelling differently. The generated cases
  cover every spelling in the table above. A change in bun would show in the
  project's parity job, which runs the bun that CI installs.

Why not the others:

- **commander** is pinned by the lockfile and has subcommands. But it costs
  26 ms per start under bun. Its order of errors is its own: a missing value
  is reported as soon as it is read, unknown options only after the whole
  line, and help before unknown options. clap reports the first problem in
  the line, and imitating commander's order would take a scan in Rust before
  clap. commander 15 also needs node 22.12 or later.
- **citty** accepts unknown options without a word and gives `""` for a
  missing value. Its help is coloured, and its 0.x API still moves.
- **yargs**, for a command line that does not have it yet: its text depends
  on the user's language and terminal width. Under bun it prints `unknown`
  for `--version` when installed globally ([porting.md](porting.md)). It
  costs 60 ms per start. No Rust can copy its text without reimplementing
  it.

## 2. Parity of help and usage errors

Two ways were put to the owner:

**(a) Each side owns its help and error text; compare exit codes only.**
Not recommended:

- It breaks the rule that a native command behaves like the JavaScript it
  replaces ([purpose.md](purpose.md)), so the owner would have to relax that
  rule for usage text.
- A user would see two texts for one command, depending on what ran it.
  That is the binary, or the JavaScript where the binary hands back. The
  JavaScript also runs where there is no build for the platform, where
  optional dependencies were left out, and with `<PROJECT>_NO_NATIVE=1`.
- clap's text takes the program's name from argv[0], and argv[0] is not
  always the command's name. Measured: `Usage: clap-derive-default` for a
  binary built under that name. dotenvdotenc's cargo bin is `dotenvdotenc`,
  while its command is `dede`. clap's and commander's help wrap at the
  terminal's width, and clap's layout changes between its releases.
- The parity runner has no "exit code only" mode. A case would need
  normalize rules that blank out stderr, and every such rule is a hole in
  the proof.

**(b) One spec gives both sides their help and errors.** Recommended, with
one change to how it was first put ("clap overrides + commander
configureOutput"): the help text and the error texts are data, written once
in `cli.json`, and not output of either parser. Neither parser renders
anything:

- clap: `disable_help_flag`, `disable_version_flag`, `--help` declared as an
  ordinary flag, `try_get_matches_from`, and the error's kind and word
  (`ErrorKind::UnknownArgument`, `InvalidValue`, `TooManyValues` with
  `ContextKind::InvalidArg`) mapped to `cli.json`'s messages;
- parseArgs: `strict: false, tokens: true`; the errors are found in the
  tokens.

Letting each parser render from a shared spec (clap's `help_template`,
commander's `configureHelp` and `configureOutput`) would keep two layouts
the same by hand: clap still lays out `{options}` itself, with its own
alignment and wrapping. A literal text does not move when either parser is
updated. dotenvdotenc already works this way: its `USAGE` is one string on
each side.

What keeps the two halves together:

- `cli-spec.mjs check`: the help mentions every command and every option,
  each placeholder is one of `{program}`, `{command}`, `{arg}` and `{help}`,
  and no spelling means two things;
- `cli-spec.mjs rust --check` in CI: `rs/src/cli_spec.rs` is what `cli.json`
  gives;
- `cli-spec.mjs cases`: the parity cases, run TypeScript against TypeScript,
  then against the binary, then with `--handback`, as any cases file.

## 3. Unknown flags taken for file names today

Under the standard, a word that starts with `-` (other than `-` alone),
before `--`, that is no option of the command, is a usage error:
`unknownOption`, exit `usageExit`. A file whose name starts with `-` is named
as `./-name` or after `--`. Negative numbers are words that start with `-`
too, as in clap and parseArgs.

For an existing command line this is a change of behaviour, so:

- The owner approves it per project. It is made in the TypeScript and the
  Rust in one change, together with the cases. The pull request lists every
  existing case whose result changes. To find them, run the project's
  committed cases with the old TypeScript as `--ts` and the new one as
  `--rs`.
- The change is safe where such a word already fails today. In
  dotenvdotenc, a file to sync must be named `.env…`, so `--frob` after a
  command already ends in `not a .env file`, exit 4. The change only gives
  it a clearer message. Where such a word works today (a command that takes
  any file name), a script that passes `-name` would break. There, keep the
  current reading or ask for `--`.
- Until the owner approves, the port copies the TypeScript, as now. Name
  its case so that a reader sees a known fault. For example: `usage:
  --frob after a command is taken for a file (as dede.ts does)`.

## The grammar both halves follow

This is fixed by the template (v1), not set per project:

1. **Words.** A first `--` is dropped. bun drops one `--` that comes right
   after the program (`dede -- x` gives the program `["x"]`, and `dede --
   -- x` gives `["--", "x"]`). node keeps it, so `args.ts` drops it under
   node and the Rust drops it always. Measured with bun 1.4.5, through the
   `#!` line as well.
2. **The command** is the first word. No word at all, `help`, `-h` and
   `--help` print the help on stdout and exit 0. `help <command>` prints
   that command's own help, if it has one. What follows `help` is not read.
   A word in `aliases` stands for its command (`--version` → `version`).
   Anything else is `unknownCommand`. A program without commands has none
   of this. Its words are read as in 3.
3. **After the command**, options and arguments mix freely until `--`. After
   `--`, every word is an argument, even a second `--`. Options are `--name
   value`, `--name=value`, `-n value`, `-nvalue` and `-n=value` (the value
   is `value`), and groups `-vq` and `-vn value`. A value option takes the
   next word whatever it is, even `--help` or `--`. The last of a repeated
   option wins. A flag given a value (`--verbose=1`) is `flagValue`. A word
   of `legacy` (`-fk`) is read as the spelling it stands for, as a whole word
   only and only before `--`.
4. **Which problem is told.** First, the first option error in the order of
   the line: an unknown option, a value option with nothing after it, a flag
   with a value. Then `--help`, which prints the command's help (or the main
   help) on stdout and exits 0. Then a missing or extra argument. So
   `--help` wins over a missing argument, and an unknown option wins over
   `--help`.
5. **Text.** Help goes to stdout and a usage error to stderr, each followed
   by one newline, exactly as `cli.json` has it. The placeholders are filled
   in one pass, so a word a user typed that looks like one (`--{help}`)
   stays as typed. A closed stdout is not an error. In TypeScript that is
   `console.log`, never `console.error`, which bun colours red on a
   terminal.

Not in v1: nested commands (dotenvdotenc's `keys link`, which stays an
argument the command reads), options before the command, `--no-x`, an option
given several times collected into a list, an option whose value may be
left out, and checks of a value (a number, one of a list). A command checks
its values itself, after parsing, in its own words, on both sides.

## The template

| File | What it is |
|---|---|
| [`templates/cli/cli-spec.mjs`](../templates/cli/cli-spec.mjs) | `cli.json`'s format (at its top), `check`, `rust` (writes `rs/src/cli_spec.rs`), `cases` (writes a `parity.json`). No dependencies; node or bun. |
| [`templates/cli/args.ts`](../templates/cli/args.ts) | The TypeScript half: `parse(spec, process.argv.slice(2))` gives a command to run or something to print. Only TypeScript that node can strip. |
| [`templates/cli/args.rs`](../templates/cli/args.rs) | The Rust half: `parse(&SPEC, &words)`, the same with clap. `None` for a clap error it does not map, which a port hands back. |
| [`tests/e2e/cli/`](../tests/e2e/cli) | Two examples (`cli.json` with commands, `single.json` without) and `run.sh`, which runs their cases TypeScript against TypeScript, TypeScript against Rust, and bun against node where node runs TypeScript (22.18 on). CI runs it in the `tool` job. |
| [`tests/unit/cli-spec.test.mjs`](../tests/unit/cli-spec.test.mjs) | The checks, the Rust tables, the cases, and `args.ts` line by line under bun. |

The generated cases cover what the owner asked for: `<cmd> --help`, `-h`,
an unknown flag, an option without its value, and `--`. They also cover
the order of errors, groups, `=`, repeated options, `legacy`, `aliases`,
missing and extra arguments, names that every JavaScript object has
(`toString`, `--constructor`), and the dropped first `--`. With `--no-run`
only the cases that print help or a usage error are kept; none of them
reaches a command. Without it, cases such as `-c=x` run the command, which
should then show what it got.

`rust --check` reads CR LF as LF: a Windows checkout may have given the file
CR LF line ends (the unit test found this on GitHub's Windows runner).

The second example found one fault while this was written: `args.ts`
dropped a first `--` under bun as well, after bun had already dropped one,
so `solo -- -- -x` read `-x` as an option. It now drops one only under
node, and the case stays.

Using it in a project, once the owner has approved:

1. Write `cli.json`. Its help is today's help text and its messages are
   today's errors, wherever the grammar keeps them.
2. TypeScript: copy `args.ts`, and replace the loop with `parse` and a
   `switch` on the command. That is the change of behaviour (section 3),
   released on its own.
3. Rust: copy `args.rs`, run `node cli-spec.mjs rust cli.json --out
   rs/src/cli_spec.rs`, and add `clap = { version = "4", default-features =
   false, features = ["std", "error-context"] }`.
4. Cases: `node cli-spec.mjs cases cli.json > rs/parity.args.json`. Run them
   like the project's other cases, and add `cli-spec.mjs rust --check` to
   the pipeline's `parity:` command.

## What would change for dotenvdotenc

From reading `dede.ts` at `ee71ab0`, adopting the template would change:

- `dede <command> --help` and `-h` print the usage on stdout and exit 0.
  Today `enc`, `dec`, `status`, `diff`, `health` and `keys` end in `not a
  .env file`, `get` in its usage line, `keys link` in `no such keys file`
  (each exit 4), and `setup` and `guard` run;
- an unknown option after a command is `unknownOption`, still exit 4
  (`usageExit: 4`), instead of `not a .env file`;
- `--` ends the options (today it is a file name, and fails);
- `--key=TAKU` works, as `--env-keys-file=path` already does;
- the message for `-fk` without its path names `--env-keys-file`, the long
  spelling;
- `help -fk` and `--help --key taku` print the help (exit 0) instead of an
  option error (exit 4), since nothing after `help` is read;
- the five flags (`--force`, `--all`, `--quiet`, `-y`, `--yes`) are
  accepted by every command today. `cli.json` can keep them on every
  command, or give each command only its own, which would be one more
  change.

What stays: `usageExit: 4`; `unknownCommand: "{help}"` (the usage on stderr,
exit 4, as now); `-fk` through `legacy`; `--key`'s check of the name, done
by the command after parsing.

## Decisions

Adopted by the owner on 2026-12-09:

1. There is a standard: no more argument loops written by hand on either
   side.
2. TypeScript: `util.parseArgs`.
3. Rust: clap with two features (+266 KB).
4. Parity: one `cli.json` with the text as data.

Still open, for the owner:

5. Unknown flags (section 3): approved per project. Approved so far:
   dotenvdotenc (2026-12-10). Its move to `cli.json` with `args.ts` and
   `args.rs` makes unknown flags usage errors (text from `cli.json`,
   exit 4).
6. The yargs projects: no change now. When one of them goes native (its
   JavaScript deleted), its help and errors must be answered natively. That
   means either recording yargs's text for every language and terminal
   width, or moving the project to `cli.json` as a deliberate change.
7. Whether the pipeline should provide `cli-spec.mjs` the way it provides
   `parity.mjs` (`$RUSTIFY_PARITY`), or projects copy it, as they copy
   `js_fallback.rs`.

## How it was measured

On one Linux x86_64 machine, 2026-12-09: node 20.19.2, bun 1.4.5, rustc
1.97.1, clap 4.6.10, lexopt 0.3, commander 15.1.0, citty 0.2.2, yargs 18.2.1,
each installed into a temporary directory. The spellings were run against a clap
program set up as `args.rs` is, and against parseArgs's tokens under node
and under bun. Start times are the median of many starts taken in turn with
`spawnSync`, on a machine that was busy at the time (load 12 on 8 cores).
So read them as relative, not absolute. The language of yargs's messages was
checked with `LC_ALL=ja_JP.UTF-8` (`未知の引数です: bogus`) and
`LC_ALL=de_DE.UTF-8` (`Unbekanntes Argument: bogus`).
