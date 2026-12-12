# Release log

What each native release through the pipeline showed about the pipeline
itself. A project's own state is on its page; this is for whoever changes
`templates/`, the workflows, or releases the next project.

## 2026-12-11 to 12: rechrome 1.61.0, otoji 0.2.1, wtx 0.4.0, agent-yes 1.327.1

- **npm's signing service failed mid-publish.** rechrome 1.61.0 and otoji
  0.2.1 each stopped with `TLOG_CREATE_ENTRY_ERROR (500) unexpected result
  from transparency log` after some platform packages were out and before
  the main package. `latest` stayed on the old version, so users saw
  nothing. "Re-run failed jobs" finished both: the publish step skips
  versions already on the registry, and verify ran afterwards. Nothing in
  the pipeline needed to change.
- **Provenance named the wrong commit in agent-yes.** Its own release.yml
  built and packed the tag but published from the push run on main, whose
  commit is the one before semantic-release's release commit. Fixed in
  snomiao/agent-yes#700: publishing runs from a dispatch on the tag and
  refuses when `GITHUB_SHA` is not the packed commit. 1.327.1 and 1.328.0
  attest their tags' commits. rustify's own workflow already checks out one
  `github.sha` for build and pack.
- **A project's verify keeps its own copy of the smoke lines.** wtx 0.3.5
  published correctly but failed verify, because `release.yml` still held
  `wtx --version` to the old failure after `rust-npm-release.yml` was
  updated (fixed in snomiao/wtx#11). Keep the two copies in one change.
- **A parity driver that counts silence on a timer misses answers on a busy
  runner.** wtx 0.4.0's first release failed one case on darwin-x64: node
  ran its expired 500 ms timer before reading the 431 already in its
  socket. Fixed in the driver (snomiao/wtx#12): it reads pending input
  before it counts silence, and waits up to 5 s for a first byte.
- **Windows arm64 builds natively on `windows-11-arm`.** agent-yes 1.325.0
  and otoji 0.2.1 build there rather than cross-compiling, so the build's
  Windows tests run on the platform; otoji's check also confirms each
  binary's machine type. otoji's restored rust-cache had kept an empty
  `target/sherpa-onnx-prebuilt`, which broke every cached build until the
  workflow removed it after the restore.
- **winrpc** now has an MIT LICENSE (snomiao/winrpc#11), so the warning
  above goes once it releases again.

## 2026-12-12: platform packages carried no license notices (fixed in #104)

A review on 2026-12-11 found that the platform packages carried no notices of
the crates compiled into their binaries. Some had no LICENSE of the project
either: otoji 0.2.0 keeps `cli/package.json` and its LICENSE at the root, and
winrpc has no license file. Every platform package now gets the project's
LICENSE and a THIRD-PARTY-NOTICES file, and the main package gets the LICENSE
where npm shipped none (see "Licenses and notices" in
[npm-distribution.md](npm-distribution.md)). A project only needs to release
again. winrpc should add a LICENSE first; until it does, its pack job warns.

## 2026-12-10: published packages had lost the executable bit (fixed in #91)

`rech open` on macOS failed with `EACCES: permission denied, posix_spawn
'…/node_modules/rechrome/vendor/playwright-cli/playwright-cli.js'`. rechrome
runs that file by its path, through its `#!` line. The file is 0755 in
rechrome 1.55.3 and earlier, and 0644 from 1.56.0 (its first release through
the pipeline) to 1.58.1.

- **Cause.** `npm-dist` goes from the pack job to the smoke and publish jobs
  as a GitHub artifact, and artifacts keep no file modes. `actions/publish`
  gave the bit back only to `npm-dist/*/bin/*`, the platform binaries.
  npm and bun make the files `bin` names executable on install, and nothing
  else.
- **Why the smoke test missed it.** It installs from the same stripped
  artifact and runs only the commands, which start through `bin`.
- **What else lost the bit.** Compared with each package's last release
  before the pipeline:
  - rechrome 1.58.1: 14 files. Besides `playwright-cli.js` they include
    playwright-core's `cli.js`, `lib/xdg-open` and its `reinstall_*.sh`
    scripts, and `rechrome.ts`.
  - slack-hub 2.1.3: `dist/cli.js` and `ts/cli.ts`.
  - dotenvdotenc 0.4.1: `dede.ts`.
  - codehost 0.40.1: `src/cli/index.ts`.
  - onenote-cli 0.2.1: `src/index.ts`.
  - comfy-ai 1.2.3: `dist/cli.js`.

  These are each package's former `bin` files. The launchers start them
  through bun or node, not by their path, so only rechrome's vendored files
  broke anything that is known.
- **Fix.** `pack.mjs pack` records each package's executable files in
  `publish.json` (`executables`). `pack.mjs publish` makes them executable
  again before npm packs them, and the smoke tests publish through it too.
  `tests/unit/pack.test.mjs` strips the modes as an artifact does, publishes
  to a local registry and reads the modes in the tarballs. Without the fix
  it fails with 644 where 755 is expected.
- **What a project does.** Nothing but release again: each package is fixed
  in its first release built on `releases/v1` at or after `507571f` (2026-12-10 01:55 UTC).
- **Checked on a release.** rechrome 1.58.2 was built on `507571f`. Its
  npm tarball has all 14 files as 0755 again, as in 1.55.3, including
  `vendor/playwright-cli/playwright-cli.js`.

## 2026-12-08: rechrome 1.57.0

rechrome's first native slice (its PR #157, squash-merged as `d5fa55c`):
`rech --version`, the not-connected message and browser commands sent over
plain HTTP to another machine's daemon, on Linux and macOS. Released as
1.57.0 on `latest` with six platform packages, through `releases/v1` (run
48162604996 in its repository). What is native and what goes back is on
[its page](rechrome.md).

- **The parity job carries a large case file.** 354 cases on linux-x64,
  darwin-arm64 and win32-x64, three passes each (TS against Rust,
  `--handback`, and `--tty` except on Windows). On the release run they
  took 12.5 minutes on Linux, 19 on macOS and 7.5 on Windows (everything
  goes back there); the project sets `parity-timeout-minutes: 60`. The
  release ran them again on the stable build, although the pull request's
  last run had passed on the same tree.
- **Cases may be skipped per system, with a reason.** The cases for answers
  the owner accepted as a deviation (2026-12-07: malformed or unusual HTTP
  answers, worded the binary's own way) are skipped on Linux and macOS and
  still compared on Windows, where they go back. The pull request's run
  reported 43 skips on Linux, 49 on macOS and 53 on Windows.
- **npm took 25 minutes to list the package.** The six platform builds went
  out at 21:54:13 to 21:54:34 UTC; `pack.mjs publish` waited about four and
  a half minutes until all were listed, then published the package at
  21:59:01. verify then waited 1,505 seconds before npm listed
  `rechrome@1.57.0` (npm records its time as 22:24:18). Earlier releases
  waited 2 to 11 minutes. `await-registry.mjs` gives up after 30 minutes
  (`DEFAULT_TIMEOUT_S`), so this one passed with 5 minutes to spare. If
  waits like this repeat, the timeout needs raising.

## 2026-12-05: onenote-cli 0.2.1, dotenvdotenc 0.4.1, qqdocs 1.26.1

Three projects had the pipeline merged since 2026-11-29 and had never
released through it: their ports landed as `build:` and `ci:` commits, which
semantic-release does not release. Each got one `perf:` commit (the README's
install section) and its release run did the rest. slack-hub and winrpc were
native before; that makes five.

Not released yet, on purpose:

- **codehost, Comfy-AI.** Both run daemons. On Windows the launcher keeps the
  native copy inside the installed package, and a running `.exe` there is
  what agent-yes found can make `bun add -g` wait for as long as the old
  process lives (when the file has no other name: bun's cache cleared, or on
  another volume). codehost's installer upgrades it while its daemon runs.
  They wait for the launcher that keeps the Windows copy outside the package.
- **wtx.** Its binary hands every invocation back, so a native release would
  only add a start.
- **rustdesk-skill.** Not published to npm: the owner decided on 2026-12-07
  that it needs no npm package. The packed release (run 47522076935 in its
  repository) stays unused.

### npm serves a version minutes after `npm publish` returned

npm scans a version when it is published ("typically around five minutes",
"up to 15 minutes or more"; GitHub changelog 2026-07-28, "npm publish-time
malware scanning and dual-use metadata"). Two things follow, both seen on
onenote-cli 0.2.1 (run 47516559733):

| Time (UTC) | What happened |
|---|---|
| 12:07:49 to 12:09:32 | verify, first attempt: five tries, all `No matching version found` |
| 12:08:01 to 12:10:11 | npm lists the six platform builds, in no fixed order |
| 12:10:16 | npm lists the package itself |
| 12:11:28 to 12:13:08 | verify, second attempt, Linux: the linux-x64 tarball answers 404. `bun add` fails; `npm install` succeeds without the build and the command says the binary package is not installed |
| by 12:17:05 | every tarball answers 200 |

1. **verify started too early.** It tried five times, 20 seconds apart. Every
   release's first attempt ended red there; slack-hub's had been re-run by
   hand for the same reason.
2. **Listed is not served.** For some minutes a user could install a release
   whose binary could not be downloaded, and under npm the install said
   nothing. Publishing the builds first does not prevent it any more.

Fixed by #72 (`templates/npm/await-registry.mjs`): verify waits until the
registry serves every packed version, and `pack.mjs publish` waits until it
serves every platform build before it sends the package users install.
Served means listed, and the tarball answered. The next two releases ran
through it:

- dotenvdotenc 0.4.1: the builds went out at 13:31:42 to 13:32:03, the last
  tarball (win32-arm64) was served 464 seconds later, and only then was the
  package published. verify waited about 100 seconds and passed first time on
  all six systems.
- qqdocs 1.26.1: verify waited about 450 seconds, most of it on "listed, but
  the tarball is not served: qqdocs@1.26.1".

Still open: the package users install is itself listed before it is served.
At 13:42:37, three minutes after npm listed qqdocs 1.26.1, its own tarball
answered 404 and `bun i -g qqdocs` failed with that. It fails loudly and a
second try works, but `latest` points at something that cannot be installed
for those minutes. Publishing under a holding dist-tag and moving `latest`
once the tarball is served would close it, if trusted publishing may set
dist-tags; not checked.

### Launcher v4 cannot go to projects yet

Before `releases/v1` moved to `main`, the pipeline at `main` (launcher v4,
pnpm) was rehearsed on two real projects, each from a throwaway branch whose
workflow named `main`'s commit:

- slack-hub (run 47515864379): every install test passed under bun, npm and
  pnpm 12.26.0. Its command and its cargo bin share the name `slack`.
- onenote-cli (run 47515809147): all six install tests failed under pnpm.
  "pnpm's onenote still starts the launcher", and `onenote auth setup`,
  marked `[native]`, was handed back.

v4 points pnpm's scripts at the binary only for a command named as its cargo
bin (`retargetPnpm` in `templates/npm/launcher.cjs`). `onenote` is the cargo
bin `onenote-cli`; pnpm's own script, which stays, sets `NODE_PATH`, and that
project's binary hands back when a `NODE_*` variable is set. The toy in this
repository's CI never has such a command under pnpm, so CI was green. `dede`,
`qqdoc`, `ch`, `rds` and agent-yes's `ay` are named differently too.

So `releases/v1` stayed on launcher v3 and the waits of #72 were picked onto
it (#73); `main` then took a merge commit with `releases/v1` as second parent
and its own tree (#74), which keeps the next move a fast-forward. The skill
describes that path now. A rehearsal on a real project with a command named
differently from its binary belongs before every move of `releases/v1`.

### The macOS proofs fail by chance

Three projects, three failures on `darwin-arm64` in one day, none of them in
the product:

| Project | What differed |
|---|---|
| slack-hub | two terminal cases, a carriage return (their PR #136) |
| dotenvdotenc | a terminal scene with one side's output empty, twice, on different sides; and a copy that met a git lock file |
| rustdesk-skill | the text of an error after a child that never stops printing |

Each is the harness reading a terminal or a pipe on a busy runner, or bun's
own output varying. A second run passes. Until the proofs are robust (a
difference has to repeat to count), "Re-run failed jobs" on a release run is
the answer; nothing is tagged before the proofs pass.
