# Release log

What each native release through the pipeline showed about the pipeline
itself. A project's own state is on its page; this is for whoever changes
`templates/`, the workflows, or releases the next project.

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
- **rustdesk-skill.** Not on npm yet, so there is no trusted publisher to set
  up; its first version needs a token or a publish by hand. The packed
  release is ready (run 47522076935 in its repository).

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
