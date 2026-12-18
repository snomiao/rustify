# Delivering Rust through npm

The usual install is `bun i -g <package>`. The goal is that this one command,
on any machine, gives the user the native Rust binary — started directly, with
no JavaScript runtime in between — without anyone having to know which
platform they are on.

Status: implemented, and proven by this repo's `ci` workflow on a toy binary
on all six platforms, with bun, npm and pnpm. slack-hub is the first project
wired to it (snomiao/slack-hub PR #117: build and install test only). No
project has released through it yet; the publish step has never run against
the real npm registry.

## How mature projects do it

Read from the packages published on npm on 2026-11-26.

| Project | Command file in the package | Platform binaries | Install script | A start costs |
|---|---|---|---|---|
| codex 0.172.0 (TS, later Rust) | `bin/codex.js`, a JS launcher | Same package name, suffixed versions (`0.172.0-linux-x64`), pulled in through npm aliases | None | Node start on every run |
| claude-code 2.1.332 | `bin/claude.exe`, a placeholder | 8 separate packages | Required: hard-links the binary over the placeholder | Nothing after install |
| bun 1.4.5, opencode 1.19.6 | `bin/<name>.exe`, a placeholder | 12 separate packages each | Required, same idea | Nothing after install |
| esbuild 0.28.2 | `bin/esbuild`, a JS launcher | 26 separate packages | Optional: replaces the launcher with the binary on Unix | Nothing if the script ran, Node start otherwise |
| biome 2.6.9 | `bin/biome`, a JS launcher | 10 separate packages | None | Node start on every run |

What this shows:

1. Everyone ships one package per platform as an `optionalDependencies` entry
   with `os` and `cpu` set, so the package manager picks the right one.
2. Native start speed needs the command file to *be* the binary. Every project
   that gets there does it in an install script.
3. bun does not run a dependency's install script on a global install. Checked
   here with bun 1.4.0: the script was silently skipped, while npm ran it.
   So under `bun i -g`, the claude-code/bun/opencode layout leaves a
   placeholder that only prints an error, and esbuild's stays on the slow path.
   (bun has a built-in exception list for exactly two packages, esbuild and
   claude-code.)
4. codex's launcher uses `#!/usr/bin/env node`. On a machine with bun but no
   node that fails (`env: 'node': No such file or directory`, checked here).
5. codex publishes every platform build under its one package name. That needs
   one npm trusted-publisher setup instead of one per platform package — the
   pain otoji's `bootstrap-npm-packages.sh` exists to work around.

## What rustify does

Packaging follows codex; the speed comes from a step none of them have.

- **One package name.** `slack-hub@1.2.3` holds only launchers. Each platform
  build is `slack-hub@1.2.3-linux-x64` and so on, referenced as
  `"slack-hub-linux-x64": "npm:slack-hub@1.2.3-linux-x64"`.
- **No install script.** Nothing for bun to skip.
- **Launchers live in the package's `rustify/` directory**, one per command,
  so they cannot collide with a `bin/` the project already ships.
- **The launcher runs once, then gets out of the way.**
  - Linux, macOS: the first run hard-links the native binary over the launcher
    (and over every other command of the package). From the second run on, the
    command *is* the binary. It does so only where the command is a symbolic
    link to the launcher, which the system starts by its `#!` line: in bun's
    global bin directory (or `BUN_INSTALL_BIN`), npm's (`<prefix>/bin`), or the
    `node_modules/.bin` of the install.
  - Windows: package managers write a command shim at install time that is
    bound to the launcher, so the launcher file cannot be swapped. The first
    run instead copies the binary to a
    [commands directory](#the-commands-directory) outside the package
    manager's tree (launcher v5; v4 kept the copy beside the launcher) and
    repoints the shim at the copy: bun's `<command>.bunx`, or npm's
    `.cmd`/`.ps1`/sh trio. From the second run on the chain is shim → binary,
    the same chain every native tool installed by that package manager has,
    and the installed package holds no file that runs: Windows cannot delete
    a running file, and one inside the package is in the way of an upgrade.
  - pnpm, on every system (launcher v4, and v5 for a command named otherwise
    than its binary): see [Under pnpm](#under-pnpm). The package is in pnpm's
    store, which other installs share, so nothing there is written; the first
    run gives every command a file of its own name in the commands directory
    and puts a short cut to it into pnpm's own command scripts.
- **Where there is no native binary, the JavaScript still runs** (launcher
  v5). A package that still ships its JavaScript has no build for some
  platform, or the platform package was not installed: the launcher then
  starts the file the command was before the native release, instead of
  ending with an error. See
  [While a project still has TypeScript](#while-a-project-still-has-typescript).
- **Launchers use bun, and node where there is no bun** (launcher v6; the
  standard for every rustify package, owner's choice 2026-12-10):
  `#!/usr/bin/env bun`, which a postinstall of the package's
  (`rustify/postinstall.cjs`) makes `#!/usr/bin/env node` at install time
  where no bun is found. `rustify.runtime: "node"` writes node launchers
  and no script. The launcher code itself runs on either. See
  [Without bun, without node](#without-bun-without-node) for what each kind
  of machine gets.
- **Static Linux binaries** (musl), one per CPU, so glibc and musl
  distributions share a build.
- **Six platforms**, listed once in `templates/npm/platforms.json`: Linux,
  macOS and Windows, each on x64 and arm64.

### Without bun, without node

Up to launcher v5 every launcher started with `#!/usr/bin/env bun`, and on a
machine with node and no bun every command of every rustify package ended
with `/usr/bin/env: 'bun': No such file or directory` (seen on 2026-12-08 in
a `node:22.12.0-bookworm` container, `npm i -g` of each package), including
those whose binary needs no JavaScript at all. The rule since then: **bun
where there is bun, node where there is not**, for the launcher and for the
command's own JavaScript.

The launcher's `#!` line is read in two places: by the kernel on Linux and
macOS every time the command starts, and by the package managers' shim
writers on Windows (npm's cmd-shim, pnpm's, bun's `.bunx`) at install time.
No one line works in both for a machine with bun alone and one with node
alone:

- `#!/usr/bin/env node` fails on Linux and macOS with bun alone: env cannot
  find node, before any launcher code runs. (bun's Windows shim does start
  bun for a line that names node where node is missing:
  `bun_shim_impl.rs`, bun 1.4.5.) A standard install of bun puts no `node`
  in PATH: bun's script (`curl -fsSL https://bun.sh/install | bash`) leaves
  `bun` and `bunx` in `~/.bun/bin`, and Homebrew's formula
  (`oven-sh/bun/bun`) installs `bun` alone. Only bun's Docker images have a
  `node` that is bun (`/usr/local/bun-node-fallback-bin/node` in
  `oven/bun:1-debian`), and `bun run` and `bunx` put one in PATH for what
  they start, which a command typed in a shell does not get. Seen with bun
  1.4.5 on 2026-12-10: after `bun i -g rechrome@1.57.0`, whose launchers
  name node, on Debian with bun's script, `rech --version` ended with
  `/usr/bin/env: 'node': No such file or directory`, exit 127, and ran
  once the user had added `ln -s "$(command -v bun)" ~/.bun/bin/node`.
  Launcher v6 shipped with this line first (#80), and the owner's review of
  rechrome#158 refused it: bun alone worked with v5.
- `#!/usr/bin/env bun` fails everywhere without bun.
- `#!/bin/sh` with a script that looks for bun, then node, breaks every
  Windows shim: they start the program the line names, and there is no
  `/bin/sh`.
- `#!/usr/bin/env -S …`: busybox's env (Alpine, where the musl builds run)
  has no `-S`, bun's Windows shim takes the word after `-S` as the program
  and treats `NAME=value` as one, and npm's `.cmd` turns `NAME=value` into
  a `SET` that cmd.exe reads.

So the line is chosen at install time. The packer writes
`#!/usr/bin/env bun` and gives the package one install script,
`"postinstall": "node rustify/postinstall.cjs || exit 0"`
(`templates/npm/postinstall.cjs`):

- **bun found** (in PATH, or the script runs under bun): it changes nothing.
  The installed files are byte for byte as packed, and bun runs the
  launcher, as with v5.
- **no bun, node found:** the launchers' first line becomes
  `#!/usr/bin/env node`, the rest as packed; on Windows also npm's three
  shims of those launchers, which npm wrote from the bun line just before
  (`"%dp0%\bun.exe"`, `"_prog=bun"`, `"$basedir/bun$exe"`, `exec bun`).
  pnpm writes its scripts after the script has run (pnpm 9, 10 and 11, seen
  in node:24): they start node.
- **anything goes wrong:** one line on stderr (`rustify postinstall: …; the
  commands keep their #! line`), exit 0. `|| exit 0` keeps the install
  going where `node` itself cannot be started.

What each package manager does with it:

| Installed with | bun alone | node alone | both |
|---|---|---|---|
| `bun i -g` | runs nothing; prints `Blocked 1 postinstall. Run \`bun pm -g untrusted\` for details.`; the line stays bun | — | the same; bun runs it |
| `npm i -g` | — | runs it after linking; node | runs it; nothing changes; bun |
| `pnpm add -g`, pnpm 9 | — | runs it; node | nothing changes; bun |
| `pnpm add -g`, pnpm 10 and later | — | **does not start**: pnpm runs no install script unless told (`Ignored build scripts: … Run "pnpm approve-builds -g"`); after approving it (or `pnpm add -g <package> --allow-build=<package>`, which approves that package's script alone), node | bun |
| `pnpm add` in a project, pnpm 10 | — | **does not start**, as above, until approved (`pnpm approve-builds`) | bun |
| `pnpm add` in a project, pnpm 11 and later | **the install fails**: `ERR_PNPM_IGNORED_BUILDS`, `Ignored build scripts: <package>`, exit 1, until the script is approved (`pnpm approve-builds`, or `pnpm add <package> --allow-build=<package>`); then bun | the same; then node | the same; then bun |
| `bun add` in a project | runs nothing; prints `Blocked 1 postinstall`; bun | — | the same; bun |
| `bunx <package>` | bun | — | bun |
| `npm i` in a project | — | runs it; node | nothing changes; bun |
| `npx <package>` | — | runs it; node | nothing changes; bun |
| `pnpm dlx <package>` (`pnpx`), pnpm 10 and 12 | — | runs it; node | bun |
| `yarn global add`, yarn 1 | — | runs it; node | nothing changes; bun |
| any, `--ignore-scripts`, or `ignore-scripts=true` in npm's config | — | **does not start** (the line names bun) | bun |

The rows from `bun add` to `yarn global add` were run by hand, on Linux (see
[Which line](#which-line-the-owners-choice-2026-12-10)); CI installs
globally with bun, npm and pnpm.

The gaps are the price of bun staying first everywhere: a node-only machine
that installs with pnpm 10 or later, or without install scripts, where the
command ends with the shell's or env's `bun: not found`; and a project of
pnpm 11 or later, whatever runtimes the machine has, where adding the package
fails until its postinstall is approved. pnpm asks that once per project and
keeps the answer in `pnpm-workspace.yaml` (`allowBuilds`), as it does for
every package with an install script.

Approving is a step of whoever installs, on their own machine, and it covers
the named package's script alone:

- a global install: `pnpm approve-builds -g`, or
  `pnpm add -g <package> --allow-build=<package>` when installing;
- a project: `pnpm approve-builds`, or
  `pnpm add <package> --allow-build=<package>`; pnpm keeps the answer in the
  project and does not ask again there;
- `pnpm dlx` needs none: it ran the script of the package it starts
  (pnpm 10.34.9 and 12.28.0).

`--config.dangerously-allow-all-builds=true` approves every dependency's
script, not only this one. The pipeline's node-only pnpm install uses it, and
where a dependency's own script fails on the platform (codehost's oxmgr on
win32-arm64) approves the package's script alone instead (#85).

#### Which line: the owner's choice, 2026-12-10

Both lines were run side by side, as a user installs them, with one package:
rechrome 1.57.0 from npm (launchers that name node and no install script,
#80) and rechrome 1.57.1 as `releases/v1` packed it at 14d82cb (launchers
that name bun and the postinstall, #81 with #86). The machines were Linux
arm64 containers: `node:22.12.0-bookworm` for node alone,
`debian:bookworm-slim` with bun's script for bun alone, and the first with
bun's script added for both; bun 1.4.5, pnpm 10.34.9 and 12.28.0, yarn 1.
Each command ran twice under `strace -f`. Every run that started reached the
binary, and from the second run on the binary answered `rech --version`
itself. The first run through pnpm's script went back to the JavaScript once,
because pnpm sets `NODE_PATH` and rechrome's binary hands back on it.

| | node line, no script | bun line and postinstall |
|---|---|---|
| node alone: `npm i -g`, `npm i`, `npx`, `pnpm dlx`, `yarn global add` | starts | starts |
| node alone: `pnpm add -g` (pnpm 10, 12), `pnpm add` in a project (pnpm 12) | starts | **does not start** until approved; adding to a project exits 1 |
| node alone: `npm i -g --ignore-scripts` | starts | **does not start**: `env: 'bun': No such file or directory` |
| bun alone: `bun i -g` | **does not start**: `env: 'node': No such file or directory` | starts; prints `Blocked 1 postinstall` |
| bun alone: `bunx`, `bun add` in a project | starts | starts |
| both | starts | starts, on bun; adding to a pnpm 12 project exits 1 until approved |

The owner chose the bun line and the postinstall, and made it the standard
for every rustify package. Bun runs where there is bun, node where there is
not, and a machine with bun alone needs no `node` of its own. The packer
writes it unless the package says `"rustify": { "runtime": "node" }`, which
gives the node line and no install script, with the gap in the first column.

The command's own JavaScript, wherever it runs (the launcher where there is
no binary, the binary's hand-back for a command it has not ported), keeps
the runtime its own `#!` line names. Where that line is `#!/usr/bin/env bun`
or `#!/usr/bin/env node` and that runtime is missing, the other may take its
place (launcher v6, hand-back helper v8, `js_fallback.rs`):

| The JavaScript's line | node only | bun only |
|---|---|---|
| `#!/usr/bin/env node` | node | bun |
| `#!/usr/bin/env bun`, a `.js`, `.mjs` or `.cjs` file, in a package whose `engines` names node | node | bun |
| `#!/usr/bin/env bun`, any other file | `<command> needs bun for <subcommand>: https://bun.sh`, exit 127 | bun |

bun runs what node runs, so a node line always has bun to fall back on, as
bun's own shim does on Windows. The other way needs the package's word:

- node does not run TypeScript from inside `node_modules`, where every
  installed package is (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`, node
  24.23; its type stripping, on by default since 22.18 and 23.6, is for
  files outside it). A TypeScript entry is never given to node.
- A JavaScript file whose line names bun may need bun. wtx's `wtx.mjs`
  imports `./src/server`, which node cannot resolve: launcher v5 and helper
  v6 stopped giving such a file to node after it failed there with
  `ERR_MODULE_NOT_FOUND` and a stack trace (see [porting.md](porting.md)).
  wtx says `"engines": { "bun": ">=1.0.0" }`. A package that says
  `"engines": { "node": … }` (agent-yes: `>=22.0.0`) declares that its
  JavaScript runs on node, and only then is such a file given to node
  where bun is missing. bun stays first wherever it is installed, so
  nothing changes for those who have it.

A project whose JavaScript runs on node names node in `engines`; a file
whose line names node goes to node first even where bun is installed, so
bun stays first only for a file whose line names bun. Where none of the runtimes is found, one line
says which one the command needs, instead of env's `No such file or
directory`, with exit code 127 on every system. The first argument is named
when it looks like a subcommand or an option, and nothing else of the
command line is repeated.

The packer names the commands whose JavaScript does not run without bun
(`note: without bun, what the binary hands back to … does not run`), and
the pipeline installs
every release once more as a machine with node and no bun has it and once as
one with bun and no node (`smoke-node-only`, `smoke-bun-only` in
`rust-npm-build.yml`; `smoke.mjs --runtime`).

### Why the Windows shim can be rewritten safely

From bun's source (`src/install/bin.rs`, `src/install/windows-shim/`, 1.4.5):
each command is `<command>.exe`, one small native shim shared by every
command, plus `<command>.bunx`, which names the target and whether to start
bun or node first. bun rewrites the `.bunx` on every install; it skips the
`.exe` when that file is in use.

- Rewriting the `.bunx` therefore cannot leave stale state: the next install
  or upgrade puts bun's own version back, and the launcher runs once more.
- Replacing the `.exe` with the binary is *not* safe and is not done: an
  upgrade while the tool is running would leave the old binary there for good.

The launcher only rewrites a `.bunx` whose format version it knows and whose
target is this very launcher; anything else is left alone and the command
keeps working through the launcher. The `.bunx` layout is bun-internal, so the
Windows smoke test in CI is what notices if bun changes it.

A `.bunx` names its target by a path from bun's own directory (the parent of
the shim's), and bun's shim joins the two as text, to its own directory as it
was started, and starts the file (read in bun's shim source). Windows takes
`..` off such a path by the letters before it follows a link, so a target
that goes up from bun's directory leads elsewhere once that directory is
reached through a link (a junction for `.bun`, a project worked on through
one, a SUBST drive). The launcher therefore names only a file below bun's
directory: under bun the [commands directory](#the-commands-directory) is
`<shim directory>\.rustify\<package>\bin\<version>\commands-<hash>\`,
beside bun's shims (`<BUN_INSTALL>\bin\.rustify\…`, a project's
`node_modules\.bin\.rustify\…`), never the user's cache. It lives as long as
the shims do, bun does not touch it on an upgrade, and no cleared cache can
take it away from a `.bunx` that names it. Where no such path is, the copy
stays beside the launcher, as in v4.

npm's three shims are not replaced but given a short cut in front, as pnpm's
scripts are (see [Under pnpm](#under-pnpm)): where the copy is there, set the
root variable and start it; otherwise go on with the shim as npm wrote it,
which starts the launcher. npm still reads the file as its own shim for the
package.

### The commands directory

Launcher v5 keeps commands outside every package manager's tree where it has
to:

```
<cache>/<package name>/bin/<package version>/commands-<hash>/
    <command>         one file per command, named as the command is
    <command>.exe     (Windows)
    package-root      the record: the package's directory, as UTF-8 text
```

- `<cache>` is the first of `$RUSTIFY_CACHE_DIR`, `$XDG_CACHE_HOME` and
  `$HOME/.cache` that is set to an absolute path; on Windows the first of
  `%RUSTIFY_CACHE_DIR%`, `%XDG_CACHE_HOME%`, `%USERPROFILE%\.cache`,
  `%LOCALAPPDATA%` and only then `%HOME%\.cache` (Windows sets no `HOME`:
  Git for Windows, MSYS2 and Cygwin set their own, in a domain often a network
  drive, and the shell of the first run must not decide where commands are
  kept). Under bun on Windows the commands directory is beside bun's shims
  instead (see above). That is where agent-yes keeps the Rust
  binaries it downloads, and the layout is the one its own launcher uses
  (agent-yes#627), so the project can move to this launcher and keep its
  layout. (Its `gcOldBinaryDirs` removes whole directories of lower versions
  there, which would also take a commands directory that another install of
  an older version still uses; this launcher removes by use, see below.)
  The variables are read from the environment the command was started with,
  never from a `.env` file of the working directory.
- `<hash>` is the first 12 hex digits of the SHA-256 of the package
  directory's real path (in small letters on Windows). Two installs of one
  version, bun's and npm's or two projects', each have their own.

Who uses it:

| | bun | npm | pnpm |
|---|---|---|---|
| Linux, macOS | no: the hard link inside the package, as before | no: the same | yes: a hard link to the store's binary, under each command's name |
| Windows | yes, beside bun's shims (not in the cache), for a binary that finds its package from there (below); else the copy beside the launcher, as in v4 | yes: a copy | yes: a copy |

On Linux and macOS a running binary is in the way of nothing, so bun and npm
keep the hard link inside the package and no commands directory is made.
pnpm needs one on every system, because an sh script cannot start a program
under another name: a command named otherwise than its cargo bin gets a file
of its own name there, and the binary sees that name as its `argv[0]`.

On Windows the file is a copy, never a hard link to the package's file:
Windows locks a running file, not a name of it. Commands of one binary share
the copy (the second is another name of it, inside the commands directory).

**Who finds the package.** A binary that hands commands back has to know
where its package is. The scripts of npm and pnpm set the root variable
(`rustify.rootEnv`) before they start the binary, so any binary works behind
them. bun's `.bunx` cannot set a variable. Hand-back helper v7
(`templates/rust/js_fallback.rs`) therefore reads the record beside the
executable when the executable lies in a `commands-*` directory. Helpers v5
and v6, which every ported project carries today, cannot. So the packer reads
the helper out of every binary it packs (`templates/npm/helper.mjs`: v7 and
later keep the text `RECORD_MARK` in the binary) and writes the answer into
the packed `package.json`:

```json
"rustify": { "bins": { … }, "launcher": 5, "mode": "hybrid", "helper": { "mycli": 7 }, "js": { "mycli": "dist/cli.js" } }
```

`helper` is, per cargo bin, 7 (reads the record), 5 (v5 or v6), 1 (an older
helper, or a binary that names the root variable itself) or 0 (none); the
oldest among the platform builds counts. Under bun on Windows the launcher
moves a command to the commands directory only when its binary's helper is 7
or more, or 0 in a `"native"` package, which has no JavaScript a binary could
look for. Any other command keeps v4's copy beside the launcher there, and
the packer prints a note that says so. **A project that has not updated its
helper keeps working as it is**; under bun on Windows it also keeps what v4
had, a running file inside the package.

**The scripts keep the package manager's own script.** A rewritten script
starts with the short cut and goes on with what the package manager wrote. So
a commands directory that was deleted with the rest of a cache costs one
start through the launcher, which puts the file back. A `.bunx` has no such
way back, which is why bun's commands are not kept in the cache.

**When a file cannot be put there this once** (on Windows a virus scanner
holds a new `.exe` for a moment), the copy and the rename are tried again for
up to a second and a quarter. Where it still fails, the platform package's
binary runs this time and the shims stay as they are, so that the next run
tries again; the install does not go to v4's layout for good.

**When it is not used.** No `<cache>` to be had, a directory that cannot be
made or written, on Linux and macOS a directory on the way that belongs to
another user or that everyone may write to (and where the cache is not there
yet, a directory to make it in that is neither the user's nor root's: run as
root with another user's `HOME`, the launcher makes no `~/.cache` for them), a
file there that does not start, or `RUSTIFY_NO_LINK=1`: the launcher then
does what v4 did. On Windows a file that is already there is taken for the
command only when it holds the binary's bytes. Where a file does
not start, the shims and scripts that this run rewrote are put back first.

**What is removed.** When the launcher makes its commands directory it looks
at the others of the same package, of every version, and removes each one
that no install uses any more: the directory its record names is gone, or
holds another version now. That is what an upgrade leaves: the record of the
old version's directory names the package's directory, which now holds the
new version. The commands are deleted first and the record last, so a
directory with a command that is still running (which Windows will not
delete) stays, without a word, until the next time. Removing by use and not
by version number is deliberate: a project and a global install can hold two
versions of one package at once, and the older one's shims point into the
cache as well.

### Under pnpm

pnpm (checked with 9.15.9, 10.34.9, 11.7.0 and 12.26.0) writes a command as
scripts (@zkochan/cmd-shim's; pnpm 12 its own), never as a link to the
launcher: an sh script that hands the launcher to the runtime of its `#!`
line (`exec bun "$basedir/<launcher>" "$@"`; pnpm 12:
`exec bun "$basedir_abs"/'<launcher>' "$@"`), and on Windows a `.cmd` and a
`.ps1` beside it. Global commands are in `PNPM_HOME` (pnpm 10 and before) or
`PNPM_HOME/bin` (pnpm 11 on), a project's in its `node_modules/.bin`. The
package is in pnpm's store: `node_modules/.pnpm/<name>@<version>/node_modules/<name>`
of the install (pnpm 10 and before; global installs under
`PNPM_HOME/global/5`), or the global virtual store of pnpm 11 and later,
`<store>/v11/links/@/<name>/<version>/<hash>/node_modules/<name>`, which every
install with the same dependencies shares. Its files are hard links into
pnpm's content-addressable store.

So the launcher writes nothing there: no hard link over itself (the other
installs' scripts would hand the binary to bun), no copy beside it on
Windows. On its first run it does this instead:

1. It looks for pnpm's scripts for the package's commands in `PNPM_HOME/bin`,
   `PNPM_HOME`, every directory in `PATH` (the command was found there;
   `pnpm exec` and package scripts put `node_modules/.bin` in it), and the
   working directory's `node_modules/.bin`. bun hands the launcher its
   resolved path, so the script cannot be found from that.
2. A script is pnpm's script for this launcher when the file it starts is,
   by its real path, the launcher. Each script shows it for itself: the sh
   script by its `# cmd-shim-target=<path>` line (pnpm 11 on; pnpm 12 writes
   it relative to the script in a project) or else by its exec lines, all
   naming the same file; the `.cmd` by the path before `%*`; the `.ps1` by
   the path before `$args`. Only where the package is in pnpm's store: npm's
   sh script on Windows looks like pnpm's older ones. Anything else is left
   alone.
3. It gives every command of the package a file of its own name in the
   [commands directory](#the-commands-directory): on Linux and macOS a hard
   link to the platform package's binary (a copy where the cache is on
   another disk), on Windows a copy. The link is another name of a file in
   pnpm's store; nothing in the store is written.
4. It puts a short cut at the top of each script (on Windows the `.cmd`,
   `.ps1` and sh script; on Linux and macOS the sh script): where the
   command's file is there, set the package's root variable (`rootEnv`,
   `RUSTIFY_PACKAGE_ROOT` by default) and start it; otherwise go on with the
   script as pnpm wrote it, which starts the launcher. On Linux and macOS a
   command named as its binary gets a second way, as launcher v4 wrote it:
   where the file in the commands directory is not there for whoever runs it
   (another user, another `HOME`, an image copied without `~/.cache`), the
   platform package's binary in pnpm's store, which needs no runtime. The
   `.ps1` puts the variable back afterwards, as pnpm's does with what it
   sets. Each file is written under a temporary name and renamed into place.
   A script that was rewritten before is written anew when the file its
   short cut names is gone and this run's commands directory is elsewhere,
   so that a command named otherwise than its binary does not run through
   the launcher for good.
5. It starts the command's file.

pnpm's scripts also set `NODE_PATH`, in a form that changed in every pnpm
since 9. The short cut starts the binary before they do: `NODE_PATH` only
helps JavaScript that requires a package it does not depend on, and the
JavaScript the binary hands back to never had it under bun or npm either.

From the second run on the chain is pnpm's command → the binary.

The rewritten script carries `# rustify-launcher=<launcher>`, and not pnpm's
`# cmd-shim-target=` line. pnpm 11 and 12 read that line to see whether a
script is up to date, and leave one that is alone; without it, pnpm writes
its own script again on every install, reinstall and upgrade (pnpm 9 and 10
always do), and the next run of the launcher rewires it, as with bun and npm.
`pnpm remove -g` removes a package's commands by name, whatever is in them.

**A command named otherwise than its binary** (`"bins": { "x": "y" }`).
Launcher v4 rewrote only a command named as its binary: an sh script cannot
start a program under another name, a binary may tell its commands apart by
the name it was started as (the toy's `toy-alias` does), and so such a
command kept the launcher. That left it on pnpm's own script, which starts a
JavaScript runtime on every run and sets `NODE_PATH` first, and a port that
hands back whatever a runtime would read (`NODE_*`) then answered nothing
itself. A project with a command like that failed the install test under
pnpm: onenote-cli's rehearsal against v4 (its run 47515809147, pnpm 12.26.0)
said in every smoke job `pnpm's onenote still starts the launcher, so every
start pays for a JS runtime` and `` `onenote auth setup` is marked [native],
but the binary handed it back to the JavaScript ``. With v5 the command's file
in the commands directory carries the command's name, so the script starts it
like any other, and the binary sees that name as its `argv[0]`.

**A `.cmd` is rewritten while cmd.exe is in the middle of it.** cmd.exe opens
a batch file anew for every command, at the byte it had reached, and reads on
in whatever the file holds by then. Two things follow.

- pnpm's `.cmd` is still in batch mode when it starts the launcher (npm's has
  left it), so the cmd.exe that started the launcher goes on in the new file
  from the old file's offset. The rewritten `.cmd` therefore holds nothing
  but a jump and empty lines up to the length of the script it replaces and
  512 bytes more (an older version's script was that much longer, by the
  version numbers in its paths), then an end with the exit code of the
  command that just ran (`@EXIT /B %ERRORLEVEL%`: after a bare `EXIT /B`,
  `cmd /c` returned 0 whatever the command's exit code, seen on Windows
  Server 2025), and the short cut after that.
- The short cut leaves the batch file before it starts the binary, as npm's
  own shim does (`GOTO #_undefined_# 2>NUL || TITLE %COMSPEC% & "<binary>" %*`,
  all on one line, which cmd.exe has read before it runs any of it). So the
  cmd.exe that waits for a long-running command never reads the file again:
  by the time the command ends, an upgrade and the new version's first run
  may have written another version's script there, and cmd.exe would have
  gone on in the middle of a line of it and started the command a second
  time. (Launcher v4's two-line `.cmd` stayed in batch mode; its version did
  not show in it.) The root variable has to be set before that, and nothing
  puts it back: in an interactive command prompt it stays set once the
  command has ended. So the `.cmd` sets it only for a binary that needs it,
  one whose helper cannot read the record of its commands directory
  (helper v5 or v6: every ported project today).
- Where the binary is gone (a cleared cache), cmd.exe goes past the short cut
  into pnpm's own script, which starts the launcher from inside an
  `IF ( )` block. That line gets the same way out in front, so this cmd.exe
  does not come back either: it would otherwise wait at the end of the
  rewritten file, about twice the old script's length, far past the padding
  that the next version's script holds. The rest of pnpm's script is as pnpm
  wrote it, and npm's own lines, which leave the batch file already, are
  not touched. A test on Windows runs such a script with cmd.exe itself, and
  the upgrade rehearsal's `pnpm-cleared` clears the cache before the long
  command starts.

A `.cmd` and a `.ps1` are not read as UTF-8 (the console's code page, and the
system's), and Windows takes `..` off a path by the letters before it follows
a link. So they name the binary and the package, in this order: from the
script's own directory where that goes up no further than the package
manager's own script does to reach the launcher (what that script trusts,
this one does); by `%USERPROFILE%` or `%LOCALAPPDATA%`, read when the script
runs, where the cache was found by that variable (the default: no letter
outside ASCII and no `..` in the script, and each user of one install gets
the file from their own cache); and otherwise by the path in full. A `.ps1`
holds every character outside printable ASCII as `[char]0x…`: Windows
PowerShell 5.1 reads a `.ps1` without a byte order mark in the system's code
page, where the second byte of many letters is a typographic quote (ł is
`C5 82` in UTF-8, and `82` is `‚` in code pages 1250 to 1258), and
PowerShell ends a text at such a quote. The `.ps1` uses cmdlets and
variables only, no method of a .NET type, which PowerShell refuses where
scripts are held to its constrained language. Where a path is read wrongly
the script finds no file, and the launcher starts. The Windows unit test runs
below a directory named `王 ünï łт`, and through a junction to npm's prefix.

**Without a commands directory** (no cache to be had, or one that cannot be
used) the launcher does what v4 did: the scripts start the platform
package's binary, for a command named as its binary is, and a command named
otherwise keeps the launcher.

Measured on linux-x64 with the toy (`smoke.mjs --installer pnpm`, best of 7
starts, one run each, bun 1.4.0 on a shared machine):

| pnpm | launcher v3, every run | launcher v4, later runs | binary run directly |
|---|---|---|---|
| 12.26.0 | 32.9 ms | 2.9 ms | 1.9 ms |
| 11.7.0 | 47.2 ms | 3.0 ms | 2.7 ms |
| 10.34.9 | 34.8 ms | 3.5 ms | 3.1 ms |
| 9.15.9 | 32.9 ms | 2.6 ms | 2.6 ms |

With v5 the later runs start the command's file through the same kind of
script, one `if` longer.

Not covered: pnpm's `prefer-symlinked-executables`, which makes it link
commands on Linux and macOS (into the store, so the launcher stays), and
`node-linker=hoisted`, which puts packages outside the store layout (the
launcher stays, as it did before v4; on Windows the copy goes to the commands
directory, as for npm).

### yarn

Not supported: CI does not run yarn. yarn classic's global installs link
commands the way npm does, and by hand (yarn 1, Linux, 2026-12-10)
`yarn global add` ran the postinstall where there was no bun, and the
command answered natively from its first run, with node alone and with both.
yarn berry has no global installs; with Plug'n'Play, its default and also
what `yarn dlx` uses, the launcher leaves every file alone
(`process.versions.pnp`), and since the platform packages do not set
`preferUnplugged`, the binary stays inside a zip archive, where it cannot be
started. A project with `nodeLinker: node-modules` is like an npm install.

### The launcher's environment

The launcher's bun has loaded the working directory's `.env` files (`.env`,
`.env.local`, `.env.<NODE_ENV>`, `.env.<NODE_ENV>.local`, and an
`--env-file` in `BUN_OPTIONS`) into `process.env` before the launcher runs.
Launcher v2 handed `process.env` to the binary, so on a first run, and on
every run that cannot relink (`RUSTIFY_NO_LINK=1`, Yarn PnP, a package
directory the user cannot write), the binary and the JavaScript it hands
back to saw `.env` values as variables of the user's. wtx's terminal
sessions got `.env` secrets that way, and a `NODE_ENV=production` in `.env`
made the next bun read `.env.production`.

bun puts those values into `process.env` only. The environment the system
keeps for the process stays as the shell gave it, and launcher v3 reads that
one: `/proc/self/environ` on Linux, `_NSGetEnviron()` through bun:ffi on
macOS, `GetEnvironmentStringsW()` through bun:ffi on Windows. It reads it
whichever runtime it runs on, and does not ask: a preload can delete
`process.versions.bun`, and a launcher that went by it then took bun for
node and handed the binary `process.env`, `.env` files included.
What it reads is what the binary gets, with `rootEnv` set in it: also an
empty environment (`env -i`; the binary gets `rootEnv` alone), and one that
holds names `process.env` lacks, such as a variable a preload deleted. On
Windows bun 1.4.2 leaves some names with a letter outside ASCII out of
`process.env` (`aß`, `éa`, `aÿ`, not `ß` or `éé`), though the block has
them, so v2 lost them and v3 passes them on. Only where the environment
cannot be read does `process.env` take its place, as in v2, without a word
(see "Where it cannot be read" below). Under node the read is the same
and succeeds on Linux, so what a `--require` preload in `NODE_OPTIONS`
deleted is passed on there too; on macOS and Windows node has no bun:ffi
and it is `process.env`, with what such a preload did. That holds no `.env`
file: node loads none here, and it refuses `--env-file`
and `--env-file-if-exists` in `NODE_OPTIONS` ("is not allowed in
NODE_OPTIONS", exit 9; node 20.19 and 24.8).

The first cut of v3 compared what it read with `process.env`, and used
`process.env` where a name was missing from it or nothing was read. On
Linux and macOS that happened exactly after a preload deleted a variable,
and for an empty environment. On Windows the comparison turned down no read
in any case measured, and an empty block could not be read at all
(bun:ffi's `toBuffer` refuses a length of 0). Both are fixed.

Launcher v5 takes two more things from the environment it read, and neither
from `process.env`:

- **Where the commands directory is** (`RUSTIFY_CACHE_DIR`, `XDG_CACHE_HOME`,
  `HOME`, on Windows `USERPROFILE` and `LOCALAPPDATA`). A `.env` file of the
  working directory must not decide where a command is kept and started
  from. So under bun, where the environment cannot be read and
  `process.env` is all there is, no commands directory is used at all, and
  the launcher does what v4 did. (node loads no `.env` file, so its
  `process.env` will do.)
- **What the package's own JavaScript starts with**, where the launcher
  starts that because there is no native binary (see
  [While a project still has TypeScript](#while-a-project-still-has-typescript)).
  Where it runs in the launcher's own process (its runtime is the
  launcher's): `process.env` as that runtime made it, which is what the
  JavaScript had when it was the command, the `.env` files loaded by the
  same rules, without `RUSTIFY_HANDBACK_TRACE`. Where it gets a process of
  its own: the environment the command was started with, without
  `rootEnv`, which only a binary asks for. The JavaScript's runtime then
  loads the `.env` files itself, as it did when the JavaScript was the
  command; with the launcher's `process.env` it would find `NODE_ENV` from
  `.env` already set and read `.env.production` where it read
  `.env.development` before. The unit tests compare what the JavaScript
  sees through the launcher with what it sees started by itself, variable
  for variable, both ways.

**What a preload did before the launcher.** A `preload` of the working
directory's `bunfig.toml`, or a `--preload` in `BUN_OPTIONS`, runs in the
launcher's bun before the launcher (see the end of this section).

- Linux and macOS: bun writes nothing of what JavaScript does to
  `process.env` into `/proc/self/environ` or the C `environ`: not an
  assignment, not a `delete`, not the `.env` files, not `BUN_OPTIONS`'s
  `--env-file`, not `process.loadEnvFile()`, not `Object.assign`, not `TZ`;
  a long `process.title` leaves them alone too (bun 1.3.14, 1.4.0 and 1.4.5
  on Linux x64, 1.4.4 on macOS arm64; in a preload and in the main script).
  So the binary gets the environment as the command was started: what a
  preload deleted is passed on, and what it set is not. `tests/e2e/run.sh`
  and the unit tests check this byte for byte, for a `bunfig.toml` preload
  and a `BUN_OPTIONS` one that delete a variable of the user's and set
  others, and for `env -i`.
- Windows: bun writes every assignment that changes `process.env` (a new
  name or a new value) into the process's environment block at once, and
  every `delete` (bun 1.4.2): a preload's, the main script's, `Bun.env`'s,
  `TZ`, and `process.loadEnvFile()`'s for names and values the `.env` files
  did not already give. An assignment of the value a name already has
  writes nothing, so `process.loadEnvFile('.env')` adds nothing there. It writes the name as
  `toUpperCase()` makes it: `lc_x` becomes `LC_X`, `lc_été` `LC_ÉTÉ`, and
  `straße_x` becomes `STRASSE_X`, which Windows takes for another variable;
  a variable already there keeps its spelling (`Shared_Mixed`). The `.env`
  files and `--env-file` are not written. Nothing keeps the block as the
  process was started with it: the PEB's `ProcessParameters` point at the
  same block, changed alike, and Windows documents no other. So on Windows
  what a preload set in `process.env` reaches the binary, and what it
  deleted does not; the unit tests assert this, so that a bun that changes
  it is noticed.
- On Windows, the JavaScript the binary hands back to then starts with such
  a variable under the name in capitals: its `process.env` says `LC_X`
  where the JavaScript run directly says `lc_x` (one variable to Windows,
  and to a child it starts). A `NODE_ENV` a preload set is in the
  environment the hand-back's bun starts with, so that bun reads
  `.env.<NODE_ENV>`; the JavaScript run directly loads its `.env` files
  before its preload runs, and reads `.env.development`. A preload setting
  `NODE_ENV=production`, with a `.env` that does not, so brings the values
  of `.env.production` to the hand-back. The launcher cannot tell such a
  variable from one of the user's.

**Where it cannot be read**, the binary gets bun's `process.env`, `.env`
files included, as from v2. On the platforms the pipeline ships:

- Linux x64 and arm64 (the musl builds run on glibc systems too; the read is
  the kernel's, with no bun:ffi, the same in every bun): when
  `/proc/self/environ` cannot be opened. That is a system without `/proc`
  (a chroot or a sandbox without it; not measured), or a process the kernel
  has made non-dumpable and that does not run as root, which gets `EACCES`:
  bun installed so that the user may run it but not read it (mode 711),
  bun given file capabilities or set-user-ID, or a preload that calls
  `prctl(PR_SET_DUMPABLE, 0)` (the first and the last measured with bun
  1.4.5).
- macOS x64 and arm64: when bun:ffi's `dlopen` throws. bun 1.3 and 1.4
  build TinyCC, which it needs, for both (read in their build files); it
  worked on arm64 with 1.4.4.
- Windows x64: when bun:ffi's `dlopen` throws, or `GetEnvironmentStringsW`
  returns nothing (it fails only for want of memory). It worked with 1.4.2.
- Windows arm64: on every run with bun 1.3, which builds no TinyCC there;
  bun 1.4 builds it (read in bun's sources; no Windows arm64 machine was at
  hand).
- Anywhere, when something that ran before the launcher replaced
  `fs.readFileSync` or bun:ffi (the unit test does this to stand for the
  cases above).

The launcher could tell the binary that it got `process.env`, with a
variable it sets only then. It does not: the binary passes its environment
to every program it starts, not only to the JavaScript, so such a variable
would reach them unless every port's `main` took it out before starting
anything (Rust runs nothing of `js_fallback.rs` before `main` that could),
and all a binary could do with it is warn, in the few cases above.

Measured with bun 1.4.0 (Linux x64), 1.4.4 (macOS arm64) and 1.4.2
(Windows 11 x64):

- What the binary gets on a first run, installed with bun or npm and started
  in a directory with `.env` files, compared with what the shell gave the
  command (`toy env`; `tests/e2e/run.sh` checks it): on Linux and macOS the
  same entries in the same order, byte for byte, and `rootEnv` after them;
  v2 added `FROM_DOTENV`, `FROM_LOCAL`, `FROM_DEVELOPMENT` and `NODE_ENV`
  from the files there. On Windows, from cmd.exe, the same entries byte for
  byte, the hidden `=C:=C:\…` entries (the working directory of each drive)
  included, which v2 dropped. bun and node sort the block they hand a child
  (case-insensitively, as CreateProcess wants it), and the hidden entries can
  come in another order among themselves (`=ExitCode` before `=C:` where
  cmd.exe had them the other way round); the other entries keep cmd.exe's
  order. (cmd.exe adds `=ExitCode` once a program it started has ended, so
  a comparison starts one program first.)
- Names that are array indices (`1`, `42`) come first, in numeric order, as
  they always did in `process.env`.
- Two entries with one name (on Windows in other letters): the first is
  kept, which is the one getenv() and GetEnvironmentVariableW() find. bun's
  `process.env` holds the last one (on Windows under the first one's name),
  and v2 passed that on. Windows compares names one UTF-16 unit at a time,
  a unit in capitals only where its capital is one unit whose small letter
  it is: `été` and `ÉTÉ` are one variable, `straße` and `STRASSE` are two,
  and so are `ı` and `I`, `ſ` and `S`, `ς` and `Σ` (Windows 11, measured),
  which `toUpperCase()` makes one. The launcher compares them so, except
  letters that Unicode gave capitals after Windows' table was made
  (Georgian `ა` and `Ა`), which it takes for one name and Windows for two.
- A name that is not UTF-8 (on Windows, one with a lone surrogate) is left
  out; v2 left it out on Linux and passed it with U+FFFD on Windows. A value
  that is not UTF-8 arrives with U+FFFD for the bad bytes, as in v2: bun
  turns the text it is given into UTF-8 (UTF-16 on Windows), so no launcher
  can pass such bytes on. An entry without `=` (Linux and macOS only; Windows
  refuses to start a process with one) is left out; v2 passed it as `NAME=`.
  So is a variable named `__proto__`, which a plain object does not hold as
  a key, as in v2, and a `NODE_CHANNEL_FD` set outside a fork, which bun
  takes out of `process.env` (see below).
- The launcher's own switches come from `process.env`, `.env` files
  included: a `.env` with `RUSTIFY_NO_LINK=1` keeps the command from linking
  (it stays a launcher, about 30 ms per run), and on Windows a
  `BUN_INSTALL_BIN` there changes where it looks for bun's shims. Neither
  reaches the binary's environment.
- Anything thrown while the read is turned into an environment falls back
  to `process.env`; a `process.env` that throws when asked (a preload that
  puts its own object there) does not, and the IPC variables then go.
- An empty value and a `=` inside a value pass unchanged; bun keeps an empty
  variable of the user's even when `.env` names it.
- An empty environment, in a directory with `.env` files: the binary gets
  `rootEnv` alone, on Linux and macOS from `env -i` (with bun named by its
  path), on Windows from a block that CreateProcess was given empty (Rust's
  `env_clear`), where the first cut of v3 passed the `.env` files on. node
  does not start at all from an empty block (its random-number setup
  asserts without `SystemRoot`; node 24.8); bun does.
- A bun started by `child_process.fork` takes its IPC channel's variables
  (`NODE_CHANNEL_FD`, `NODE_CHANNEL_SERIALIZATION_MODE`) out of
  `process.env`; they are left out of the binary's environment too, as in v2.
  bun takes nothing else out (Linux, bun 1.4.0, with `BUN_OPTIONS`,
  `NODE_OPTIONS`, `NODE_DEBUG`, `NODE_ENV`, `NO_COLOR`, `FORCE_COLOR`,
  `BUN_INSTALL` and others set).
- A large environment passes unchanged: 200 variables of 1000 characters
  and one of 30000 on all three (the unit test does this); 1.5 MB on Linux
  (1500 variables of 1000 characters, or 15 of 100,000), 450 KB on macOS,
  whose limit for arguments and environment together is 1 MiB, and 1.9 MB
  on Windows (60 variables of 32,000 characters).
- Reading it costs about a millisecond in the launcher (the first call in
  a fresh bun, bun:ffi's compile of the two functions included, median of
  30: 1.3 ms on Linux, 0.75 ms on macOS, 1.2 ms on Windows). A whole run
  through the launcher with `RUSTIFY_NO_LINK=1`, which is a first run
  without the linking, v2 against v3 taking turns, median of 30: 29.6 and
  31.5 ms on Linux (load average 6), 87 and 90 ms on macOS (load average
  9; another round gave 94 and 88), 37.4 and 38.9 ms on Windows. Only that
  one run pays it.
- bun's builds without `process.execve` (every one before 1.4.0) become the
  binary all the same, on Linux and macOS: the launcher calls libc's
  `execve` through bun:ffi (`libc.so.6`, `/usr/lib/libSystem.B.dylib`), as
  agent-yes's own JavaScript becomes its runner. Same pid, same
  descriptors, same terminal, the same environment; the signals bun
  ignores (SIGPIPE, SIGXFSZ) stay ignored, as with `process.execve`. One
  descriptor bun opened without close-on-exec (`/dev/urandom`, bun 1.4.0
  on Linux) stays open in the binary, which `process.execve` closes. Where
  that cannot be done (no libc of that name, as on musl; a 32-bit system;
  execve refused the file) the binary starts as a child, as before, and
  under node without `process.execve` (before 22.15) too. The unit tests
  take `process.execve` away with a preload and check that the binary has
  the launcher's pid. Reading the environment on Linux needs no bun:ffi.
  bun:ffi's `dlopen` needs TinyCC, which bun 1.3 and 1.4 build for macOS
  (x64, arm64) and Windows x64, as their build files say. bun 1.3 does not
  build it for Windows arm64, where `dlopen` throws and the launcher falls
  back to `process.env`; bun 1.4 builds it everywhere but Android and
  FreeBSD. (Read in bun's sources; no Windows arm64 machine was at hand.)

What v3 cannot undo: a preload has already run in the launcher. A
`preload` in the working directory's `bunfig.toml` runs there, and a
`--preload` in `BUN_OPTIONS` does too unless that `bunfig.toml` has a
preload of its own (then bun 1.4.0 and 1.4.4 skip the `BUN_OPTIONS` one for
the launcher, which has no file extension). The JavaScript the binary hands
back to runs them again, so on a first run, or a run that cannot relink, a
preload's output and side effects happen twice. What a preload sets or
deletes in `process.env` does not reach the binary on Linux and macOS; on
Windows it does (see "What a preload did before the launcher" above).
`BUN_OPTIONS` itself is the user's variable and is passed on.

### Measured

From one run of this repo's CI on GitHub-hosted runners, a trivial binary, best
of 7 starts. Shared runners are noisy: a second run gave the same picture with
numbers a few milliseconds apart. "Later runs" is the installed command; the last column is the same
binary started by its full path.

| Platform | Installed with | First run (launcher) | Later runs | Binary run directly |
|---|---|---|---|---|
| linux-x64 | bun | 14 ms | 1.1 ms | 1.1 ms |
| linux-x64 | npm | 12 ms | 1.2 ms | 1.1 ms |
| linux-arm64 | bun | 12 ms | 1.5 ms | 1.5 ms |
| linux-arm64 | npm | 12 ms | 1.4 ms | 1.5 ms |
| darwin-arm64 | bun | 63 ms | 3.2 ms | 3.7 ms |
| darwin-arm64 | npm | 42 ms | 3.2 ms | 5.4 ms |
| darwin-x64 | bun | 75 ms | 5.7 ms | 5.5 ms |
| darwin-x64 | npm | 40 ms | 5.2 ms | 5.2 ms |
| win32-x64 | bun | 71 ms | 17.5 ms | 11.7 ms |
| win32-x64 | npm | 51 ms | 15.6 ms | 11.5 ms |
| win32-arm64 | bun | 131 ms | 46.8 ms | 28.8 ms |
| win32-arm64 | npm | 103 ms | 36.9 ms | 28.2 ms |

On Linux and macOS the installed command costs the same as the binary. On
Windows the difference that remains is the package manager's own shim: 6 to
9 ms with bun and 4 to 6 ms with npm on x64 across the two runs. (Windows timings include a `cmd.exe`
wrapper in both columns, so the absolute numbers are higher than a bare
process start.)

For comparison, on the development machine a launcher that stays in the path
costs 23 ms per start with bun and 145 ms with node 20.

### When every command is native

`"mode": "native"` packs the launcher and no JavaScript command. A project
that also ships files of its own besides its commands (a library under
`exports`, data its binary reads at run time, `updates.mjs`) keeps a `files`
list in package.json: a native package then ships what that list names, with
`type`, `main`, `module`, `types`, `exports`, `engines`, `dependencies` and
`peerDependencies`, and leaves out the crate and every file `bin` names (that
command is the binary's now; the packer says which it left out). Without a
`files` list a native package holds the launcher, README and license only.

### While a project still has TypeScript

A command can only become native once the Rust binary can answer every
invocation of it. Two ways to get there before the port is complete:

- **`hybrid` mode**: the package keeps shipping its JavaScript. Commands listed
  in `rustify.bins` become native; the others stay as they are.
- **Hand-back**: the Rust binary runs the commands it has ported and passes
  the rest to the package's JavaScript entry point
  (`templates/rust/js_fallback.rs`). Ported commands start at native speed
  from the first release; the rest behave exactly as before.

- **Binaries only**: the commands stay JavaScript and the package merely
  carries native binaries the JavaScript starts (`"bins": {}` with the
  binaries listed in `"extra"`). They arrive in the platform packages instead
  of all being bundled into one package or downloaded on first run, and the
  JavaScript finds its binary with `templates/npm/native-binary.mjs`. For a
  package that already has a native core behind a JavaScript command.
  An extra that only some platforms have (a Windows-only helper) is named in
  `"extraPlatforms"`; it is then required there and not expected elsewhere.

The hand-back starts the JavaScript as it was started before the binary
existed. On Linux and macOS an entry with a `#!` line (`#!/usr/bin/env
node`, `bun`, `npx tsx`) is started as the system starts it, and a missing
runtime is reported by env, exit 127; but since helper v8 a line that is
`#!/usr/bin/env bun` or `#!/usr/bin/env node` where that runtime is missing
gets the other one (see [Without bun, without node](#without-bun-without-node)).
On Windows it is started as the
package managers' shims start it: with the runtime the line names, and bun
where the line names node and node is missing, as bun's shim does; since v8
also node where the line names bun alone and bun is missing, unless the
entry is TypeScript. Nothing to
start is said in the binary's words, with exit code 1, as npm's shim exits
from a command prompt (bun's exits 255); where that is node or bun, in one
line, `<command> needs bun for <subcommand>: https://bun.sh`, exit 127. An entry without a `#!` line goes
to bun, then to node unless it is TypeScript. See
[porting.md](porting.md), step 1.

Only hand a command to Rust when its ledger entry is `ported` or `verified`.
A `partial` Rust command behaves differently from what users have today.

**Where there is no native binary** (launcher v5). A `hybrid` package can
find itself without a binary to start: the project has no build for the
platform (`rustify.platforms`), the platform package was not installed
(optional dependencies left out, a download that failed), or its binary is
gone. Up to v4 the command then ended with `no prebuilt binary for …` or
`the binary package for … is not installed`, although the JavaScript that
was the command before the native release is in the package. A project that
cannot build one platform would have broken that platform by going native.

- The packer writes down, for each command in `rustify.bins` that the
  project's own `bin` also names, the file `bin` gave it: `rustify.js` in
  the packed `package.json` (`"js": { "mycli": "dist/cli.js" }`). The
  launcher takes that command's place in `bin`, and npm ships what `bin`
  names whatever `files` says; so where a `files` list left the file to that
  rule, the packer adds it to the list by name. A file `bin` names and the
  package does not ship (the JavaScript was not built) is not written down,
  and the packer says so.
- Where there is no binary, the launcher starts that file, by the hand-back's
  rules above: on Linux and macOS with the interpreter of its `#!` line as
  the kernel reads it (the file need not be executable: package managers
  make only `bin` files so, which it no longer is), node and bun standing in
  for each other as there (launcher v6); on Windows with the
  runtime the line names, bun after node, and node after bun for a file
  that is not TypeScript. There the runtime
  that runs the launcher is the one the shim chose by that name, so a file
  whose line names it gets the same one; any other is looked up in PATH with
  PATHEXT, and a batch file (`npx.cmd`, `tsx.cmd`, the `bun.cmd` of
  `npm i -g bun`) is started through cmd.exe with every argument quoted as
  Rust's standard library quotes it for the helper.
- Where the runtime its rules give is the one that runs the launcher, the
  very file, with nothing else on the `#!` line (`#!/usr/bin/env bun` under
  a bun launcher, which env finds as the same file; a file without a line,
  which goes to bun first), the launcher runs it **in its own process**: it
  sets `process.argv[1]` to the file's real path (under bun `Bun.main` too,
  so that `import.meta.main` holds) and imports it; under node
  `Module.runMain` starts it, so that `require.main` is its module. One
  runtime starts, as before the native release, and a preload of the
  working directory's `bunfig.toml` or of `BUN_OPTIONS` runs once. Any
  other runtime gets a process of its own: on Linux and macOS in the
  launcher's place, on Windows as a child the launcher waits for.
- While the imported file loads, a timer holds the launcher's process
  (#86). bun 1.4.5 on Windows ended the process while the import was still
  pending: rechrome reads its `.env` with `Bun.file().text()` at the top
  level, and with the platform package taken away `rech --version` printed
  nothing and exited 0: on Windows x64 and arm64 with the bun line (#81,
  rechrome's rehearsal 48234887455), and on Windows arm64 with the node
  line (#80, rechrome#161's CI). The
  toy's `cli.js` reads a file the same way, so `smoke-no-binary` would see
  it again. A file whose top-level `await` never settles is therefore held
  for good, where the runtime alone would end.
- It gets the arguments and the environment the command was started with
  (see [The launcher's environment](#the-launchers-environment)). Nothing is
  rewired and no file is written: the launcher stays in front, so on such a
  platform every start pays for reading the launcher.
- **Windows** (rule 7 in the launcher's header). A command that has such a
  file, in a hybrid package whose binary reads the record of the commands
  directory (hand-back helper v7), never runs from inside the installed
  package or the package manager's tree: a running one there is in the way
  of an upgrade (see "Upgrading while a command runs"). Where the launcher
  would otherwise start a copy beside itself or the platform package's
  binary (no commands directory to be had, the copy could not be put there,
  a `.bunx` that cannot name it, the copy does not start, `RUSTIFY_NO_LINK`),
  it starts the JavaScript instead and rewires nothing; under pnpm such a
  command keeps pnpm's script. Where no runtime the JavaScript can run
  under is found (a `node` launcher and a `#!/usr/bin/env bun` file, no bun
  on `PATH`), the platform package's binary runs after all, as before. A binary with helper v5 or v6, a command
  that never was a file, and a native package keep v4's way, as before.
- Nothing shows, unless `RUSTIFY_HANDBACK_TRACE` is set: then the launcher
  writes why there is no binary and the helper's own line, `rustify: handed
  back to the JavaScript`, and the JavaScript starts without the variable.
- A `native` package keeps the error: it has no JavaScript command. So does a command
  that only the binary ever was (a new command, or a second name for one).
  A project that does not want the JavaScript started for a command takes
  that command out of its `bin`; the launcher is written from
  `rustify.bins` all the same.

The install smoke test is not fooled by this: an install that lacks the
platform package fails there before any command runs, and
`smoke.mjs --no-binary` takes the platform package away on purpose and then
holds the lines to what the JavaScript answers. The pipeline runs that on
every platform for the lines of its `smoke-no-binary` input (in
`rust-npm-build.yml` and in `rust-npm-verify.yml`), and on Windows the first
of them once more with `--no-commands-dir`, where no commands directory can
be had: held to the JavaScript, and to no `.exe` inside the package. On a
platform the project has no build for, the smoke test installs a hybrid
package all the same and holds `smoke` to what the JavaScript answers,
twice, where it used to skip that platform; its `smoke-extra` lines are not
run there. Wherever the JavaScript answers the first command, the test also
checks that the launcher said it started it, and, where the launcher and the
JavaScript name the same runtime, that a preload in `BUN_OPTIONS` or
`NODE_OPTIONS` ran once.

```yaml
    with:
      smoke: mycli --version
      smoke-no-binary: |
        mycli --version => mycli 1.2.3
        [1] mycli-native-only => is not installed
```

### Report the runtime in `--version`

Use `mycli --version` as the standard first check for which runtime is
answering the installed command. Keep the version number first and append,
in parentheses, the runtime that actually produced the output (`rust`, `bun`
or `node`) and where the build came from:

- `release`: the installed npm package. The Rust binary knows it by the
  package root it finds (`package_root()` of the hand-back helper) with no
  `.git` there; the JavaScript by the `rustify.launcher` field the packer
  wrote into its package's package.json.
- `git <commit>`: a checkout, with its short commit where git answers.
- `dev`: anything else, such as a binary built and run on its own.

Only a debug build names its build profile, before the source. A release
build says nothing about its profile, so `release` always means the source.
Leave out what the executable cannot know.

```text
1.2.3 (rust, release)
1.2.3 (rust, debug, git 0123456789ab)
1.2.3 (bun, git 0123456789ab)
```

A launcher can itself start under Node or Bun and then run the Rust binary.
The version output describes the implementation that answered the flag.
For a hybrid CLI, a different subcommand may hand back to JavaScript. Set
`RUSTIFY_HANDBACK_TRACE=1` when checking that subcommand.

List configured fallbacks or native helpers on separate lines prefixed with
`->`. The first line still reports who answered `--version`. An arrow describes
a route used by some commands. It can include a label when the component is
a helper for specific commands.

```text
1.2.3 (rust, release)
-> 1.2.3 (bun, release)
```

```text
1.2.3 (bun, release)
-> 0.4.0 (rust, release; search helper)
```

Use the fallback or helper's own version when it differs from the main CLI.
Report installed components without starting them: read the version from
their package.json, and list a route only where its file is there. slack-hub's
binary finds its package with `package_root()`, prints that package.json's
version, and adds the `-> … (bun, …)` line where the package's JavaScript
entry exists.

`--version` is a ledger feature like any other: Rust has to print what the
JavaScript prints. So a project adopts the banner in its JavaScript and its
Rust in the same release. Its parity cases then compare the version and mask
the runtime part, as slack-hub's `tests/parity/cli.test.ts` does with its
`VERSION_RUNTIME` pattern, and the ledger entry's `note` says so.

The output is then no longer a bare version, and it can be more than one
line. Whatever reads `mycli --version` takes the first word of the first
line. A command that other programs ask for a bare version (as bunto's binary
asks `bun --version`) keeps printing only the version.

Projects own their version output. An install smoke test can check both
the runtime and the expected banner:

```yaml
    with:
      smoke: mycli --version
      smoke-extra: |
        [native] mycli --version => (rust, release)
```

### Release pipeline

Projects do not copy any of this. They call it from their own workflow. The
jobs then run in the project's repository, as part of the project's own
workflow run: that is where the binaries are built, where the artifacts live
and where publishing happens. rustify only supplies the definition.

```yaml
jobs:
  build:
    uses: snomiao/rustify/.github/workflows/rust-npm-build.yml@releases/v1
    with:
      manifest: rs/Cargo.toml
      bins: mycli
      smoke: mycli --version
  publish:
    needs: build
    if: inputs.publish == true
    runs-on: ubuntu-latest
    permissions: { contents: read, id-token: write }
    steps:
      - uses: snomiao/rustify/actions/publish@releases/v1
```

1. **build** (`rust-npm-build.yml`) — six binaries; Linux and macOS are
   cross-compiled on Linux runners with cargo-zigbuild, Windows builds on
   Windows runners.
2. **pack** — `templates/npm/pack.mjs` turns them into npm packages. A
   hybrid package without a `files` list ships its whole directory, except
   what the pipeline put there and the crate's directory (the workflow passes
   its `manifest` input to the packer as `--manifest`). When the crate is the
   package's own directory, nothing is left out; a package with a `files`
   list ships what it lists. If `bin` names a file inside the crate's
   directory, packing stops. The packed `package.json` says what the launcher
   goes by (its `rustify` block): `launcher` 5, the `mode`, per cargo bin the
   hand-back `helper` its builds carry, and per command the JavaScript it was
   (`js`); see [The commands directory](#the-commands-directory) and
   [While a project still has TypeScript](#while-a-project-still-has-typescript).
   The pack log names each of them. The packer also records which files of
   each package are executable (`executables` in `npm-dist/publish.json`),
   and `pack.mjs publish` makes them executable again before npm packs them.
   This matters because `npm-dist` goes from job to job as a GitHub artifact,
   and artifacts keep no file modes. npm and bun make the files `bin` names
   executable on install, and nothing else. Before 2026-12-10 only the platform
   builds' `bin/` got the bit back. So rechrome 1.56.0 to 1.58.1 shipped
   `vendor/playwright-cli/playwright-cli.js` as 0644, where 1.55.0 had 0755.
   `rech` runs that file by its path, so it failed with EACCES on Linux and
   macOS. `tests/unit/pack.test.mjs` strips the modes the way an artifact
   does, publishes to a local registry, and reads the modes in the tarballs.
3. **smoke** — on real Linux, macOS and Windows runners, x64 and arm64: install
   the packed release from a throwaway local registry with bun, npm and pnpm
   (the latest of each), run it, check that the command became native by the
   launcher's rules (on Linux and macOS under bun and npm the command is the
   binary and no commands directory was made; on Windows the copy is in the
   commands directory and the package holds none, or beside the launcher for a
   binary with helper v5 or v6 under bun; under pnpm every command of the
   package starts a file of its own name there, and pnpm's store is
   untouched),
   install the same version again, and time it; under pnpm, then remove it. `smoke-extra` adds more commands to run: the ones that
   are still JavaScript or handed back to it, and ported ones, to see on
   every platform who answers them. The registry answers ordinary
   dependencies from the real one. The commands run with an empty home
   directory of their own, not the runner's, and a line can demand that the
   binary answered it itself (`[native]`) or handed it back (`[handback]`);
   see [porting.md](porting.md), step 6.
4. **publish** (`actions/publish`) — a job in the project's own workflow, so
   the npm credential is requested by the project. Platform builds first, the
   main package last. npm checks the *calling* workflow's filename when a
   release goes through a reusable workflow.
   Between the two it waits until the registry serves every platform build,
   for up to 10 minutes unless the action's `await-platforms` says otherwise
   (`pack.mjs publish --await-platforms`). The order
   alone no longer protects users: npm lists a version minutes after
   `npm publish` returned, and serves its tarball later still. For
   onenote-cli 0.2.1 the package was listed at 12:10:16Z while the linux-x64
   build's tarball, listed since 12:09:36Z, still answered 404 at 12:13:08Z.
   In those minutes `bun add` failed, and `npm install` left the build out
   without a word, so the installed command had no binary.
5. **verify** (`rust-npm-verify.yml`) — the smoke test again, against the real
   registry. It first waits until the registry serves every packed version,
   listed and its tarball answered
   (`templates/npm/await-registry.mjs`, up to 30 minutes): npm scans a version
   when it is published and lists it only afterwards, "typically around five
   minutes" and "up to 15 minutes or more" by its own account (GitHub
   changelog, 2026-07-28). On these projects that took 2 to 11 minutes; the
   100 seconds this job used to wait failed the first run of every release.

A pull request runs steps 1–3 only. Beside them, a project's `parity:`
command runs against the freshly built binaries, on Linux x64 or on each
platform that `parity-platforms` names, and has to pass before anything can
be published; see [porting.md](porting.md), step 6.

#### Releasing with semantic-release

Most of these projects already release with semantic-release, which also
publishes the JavaScript package to npm. When the Rust build is published
instead, the release workflow keeps its file name and its triggers, because
npm's trusted publisher names that file. It becomes five jobs:

1. **plan:** `semantic-release --dry-run` decides the version and writes
   nothing. The job parses the version from semantic-release's own
   "next release version is" line, and gives none off `main` or when there is
   nothing to release. It also runs the checks the old release ran before
   publishing (typecheck, tests).
2. **build:** the project's own `rust-npm-release.yml`, called with
   `workflow_call` at that version. That gives the same parity proof and
   install test a pull request runs, from one file, and uploads `npm-dist`
   into this run.
3. **release:** semantic-release writes the tag and the GitHub release, with
   `npmPublish: false` (or the main package taken out of an exec
   `publishCmd`). Everything else it published or wrote stays. A check then
   confirms that the tag on the built commit, or on its release commit, is
   the planned one.
4. **publish:** `actions/publish` in this file, with `id-token: write`, so
   npm checks this file's name.
5. **verify:** the install test against the registry.

Nothing is tagged unless build passed. A `rehearse` input of
`workflow_dispatch` runs plan and build only. If a job after release fails,
"Re-run failed jobs" finishes the same version, within the artifacts' 7
days. Commit the change as `ci:`, so that merging it releases nothing by
itself. Commits already waiting on `main` are released by the first run.
slack-hub#118 was the first, and wtx#6, onenote-cli#6, qqdocs#4,
codehost#11, dotenvdotenc#7, Comfy-AI#2, bunto#2 and snocommit#5 follow it.

What to check per project before merging:
- The trusted publisher on npmjs.com names the release workflow's file and
  no GitHub environment. A package published with a token until now needs a
  new entry.
- The version semantic-release picks is free on npm: an old version can
  collide with the tag line. snocommit's plan stops before building when npm
  already has it.
- The packed main package ships what `npm publish` shipped, launchers aside.
  Compare `npm pack --dry-run` with the pipeline's `npm-dist`.
- `CHANGELOG.md` in the tarball is the built commit's, so it lacks the
  release's own entry.

A package that is not on npm yet has no trusted publisher to set up: npm
offers one only for a package that exists. Its first version needs a token
or a publish by hand. winrpc#5 and rustdesk.skill#9 prepare the template's
manual path for it: `workflow_dispatch` with `publish` on, which runs only
on `main`. Provenance also needs `repository` in package.json.

A project whose build needs its own runners or steps (large C++ dependencies,
system libraries) keeps its build: its own jobs upload one artifact per
platform, named `native-<platform key>`, and it calls the workflow with
`prebuilt: true`, which then only packs, tests and smoke-tests. Stamping the
release version into the binaries is then that build's job; the workflow
stamps `package.json` only. A project that
cannot build every platform lists the ones it ships in `rustify.platforms`.
On the others a `hybrid` package runs the JavaScript its commands were
(launcher v5), and a `native` one tells users that there is no build for
them. The smoke test skips a platform the project does not ship.

`releases/v1` is a branch that only ever fast-forwards, to a commit of `main`
whose CI was green. The workflows check out the packer and the smoke test at
the very commit they were loaded from, so a project never mixes versions.

### Licenses and notices

Most crates a binary is built from are under MIT, Apache-2.0, BSD or a
similar license, and these ask that their notices go with the binary. Until
2026-12-12 the platform packages carried none of them, and some carried no
LICENSE of the project either (otoji 0.2.0, winrpc).

- **The project's LICENSE** goes into every platform package. It also goes
  into the main package, unless npm ships one there already. The packer
  takes the license files (LICENSE, LICENSE-MIT and LICENSE-APACHE, COPYING,
  a LICENSES/ directory, and a NOTICE beside them) from the first place that
  has a license:
  1. the package's directory;
  2. the crate's directory, or the file its `license-file` names;
  3. each directory above the package's, up to the repository's root.

  otoji keeps `cli/package.json` and its LICENSE at the root, which is why
  0.2.0 shipped none. A project with no license file at all (winrpc) gets a
  warning in the pack job, and its packages go out without one. The packer
  does not make a license up.
- **THIRD-PARTY-NOTICES** goes into every platform package. The build job
  writes it for each target after the build, with
  `templates/npm/notices.mjs`.
  - **The crates.** `cargo metadata --filter-platform <triple>` is run on the
    checkout and Cargo.lock the build used, with the default features. The
    list is every crate the binaries depend on for that target. Build-time
    crates (build scripts, procedural macros) are in it. Dev-dependencies and
    the workspace's own crates are not.
  - **For each crate:** the license its Cargo.toml declares, and the license
    texts found in its source. Those are LICENSE\*, COPYING\*, NOTICE\*, a
    LICENSES/ directory and the file `license-file` names. A text that
    several crates share is printed once. A crate with no text in its source
    is named as such, with its declared license.
  - **Downloads.** Linux and macOS are built in a container, so cargo on the
    runner downloads the crates' sources once more. It uses the toolchain
    `stable`, not one the project pins. Windows has the sources from its
    build.
- **prebuilt:** a THIRD-PARTY-NOTICES file beside the binaries in a
  `native-<key>` artifact is used as it is. Without one, the pack job writes
  it on Linux from the manifest's crate, with the default features. A build
  with other features, or with binaries from other crates, should bring its
  own.
- **Nothing here fails a build.** Where the file cannot be written, the pack
  job warns, and the package goes out without it.
- **Not covered.** The Rust standard library is not listed; the file says
  so. Nor are C libraries linked from outside the crates: musl in the Linux
  builds, or a library a build script downloads.

Measured on agent-yes's crate on 2026-12-12: 389 crates for linux-x64, 740 KB
of notices (66 KB gzipped). 7 of the crates have no license text in their
published source.

## What is and is not verified

Verified by this repo's CI, on GitHub-hosted runners for all six platforms,
with bun, npm and pnpm (the latest; pnpm 9, 10 and 11 as well on Linux x64,
macOS arm64 and Windows x64, in the `pnpm-versions` job):

- cross-compiling for musl Linux and macOS with cargo-zigbuild, and for
  Windows x64 and arm64 on a Windows runner; each machine then ran the build
  for its own CPU
- pack → publish to a local registry → `bun i -g`, `npm i -g` and
  `pnpm add -g`
- first run works through the launcher; afterwards the command is native
  (hard link on Linux and macOS, where no commands directory is made; on
  Windows the copy in the commands directory, with bun's real shim and npm's
  real shims pointed at it, and none in the installed package; under pnpm
  its real scripts, sh and on Windows `.cmd` and `.ps1`, start each
  command's file in the commands directory, and nothing in pnpm's store was
  written)
- installing the same version again leaves a working command
- the same release on a machine with node and no bun (npm; pnpm told to
  run install scripts) and on one with bun and no node anywhere in PATH
  (bun): before the first run the installed launchers are byte for byte as
  packed where bun is found and name node, the rest as packed, where it is
  not (on Windows npm's shim starts node too); the command turns native; a
  command handed back to JavaScript whose line names bun runs on node
  without bun (the toy's `engines` names node), and one handed back to
  TypeScript says `toy needs bun for ts`, exit 127 (`smoke-node-only`,
  `smoke-bun-only`). The usual run, with both, holds the launchers to the
  packed bytes: bun runs them
- `pnpm remove -g` takes a rewritten command away
- a second command name for the same binary works, and under pnpm it is
  native too: the `[native]` line holds for `toy-alias node-path`, which the
  binary hands back wherever `NODE_PATH` is set, as pnpm's own script sets it
- a binary that carries hand-back helper v6, as every ported project does
  today (`toy-v6`), answers and hands back on every system and under every
  package manager, also when it is the command started first (the
  `old-helper` job, on Linux, macOS, Windows x64 and arm64): under bun on
  Windows its copy stays beside the launcher, under npm and pnpm it runs
  from the commands directory behind a script that sets the root variable
- with the platform package taken away, a hybrid package's command runs the
  JavaScript it was, through bun's, npm's and pnpm's real shims, in the
  launcher's own bun (a preload runs once), with the hand-back line where
  the trace is on and the test's home directory; a command that never was a
  file ends with the error; nothing is rewired (the pipeline's
  `smoke-no-binary` lines, on all six platforms)
- on Windows, where no commands directory can be had, a command whose binary
  carries helper v7 runs its JavaScript, and the installed package holds no
  `.exe` (the same, `--no-commands-dir`, on Windows x64 and arm64)
- on the five platforms a project has no build for, a hybrid package's
  command is answered by its JavaScript, twice (`ci-prebuilt`)
- an upgrade made while a command of the package runs, with bun, bun after
  its cache was cleared, npm and pnpm (the `upgrade` job, on Linux x64,
  macOS arm64, Windows x64 and arm64): it ends as fast as with no command
  running and leaves no more of the old version behind; see "Upgrading
  while a command runs" below
- `hybrid` mode: a command that is still JavaScript keeps working, and a
  command the binary hands back to JavaScript works
- the smoke commands see a home directory of their own (HOME and
  USERPROFILE, on Windows also APPDATA and LOCALAPPDATA), and so does the
  JavaScript they hand back to (on Windows x64 and arm64, bun's
  `os.homedir()` follows USERPROFILE)
- the hand-back helper's trace line comes through every package manager's
  shim, so `[native]` and `[handback]` lines hold on every platform, and the
  JavaScript starts without the trace variable
- a ported command that panics before printing, also in a worker thread, is
  handed back without a word
- a package without a `files` list ships without its crate (ci-extras)
- every platform package carries the project's LICENSE and the
  THIRD-PARTY-NOTICES its build job wrote for its target, and npm puts both
  into the tarball (ci's `licenses` job; on Windows the crates' sources come
  from the build, elsewhere cargo fetches them again). For prebuilt binaries
  the pack job writes the file (ci-prebuilt)

The hand-back helper's own unit tests (`attempt` and the panic hook) also run
on macOS and Windows, in ci.yml's `unit` job. The parity job runs on all six
platforms as well (`parity-platforms`), each with its own binaries and the
parity runner, in bash (Git Bash on Windows). ci.yml's `bun-pin` job runs the
parity job's choice of bun on Linux x64, with a `.bun-version`, with a
`.tool-versions` and with no pin.

Verified additionally on Linux x64 by `tests/e2e/run.sh`:

- only the machine's own platform build is installed
- exit codes pass through
- an upgrade runs the new binary, not a stale link
- under pnpm (when it is installed; CI's `tool` job has the latest, and pnpm
  9, 10, 11 and 12 were run by hand with v4, 10, 11 and 12 with v5): a
  global install turns native, an alias too and under its own name, each
  from a hard link in the commands directory beside the record of the
  package; nothing in pnpm's store is written; with the cache cleared the
  command works and its file is back; an upgrade runs the new binary and
  turns native again; a project's `node_modules/.bin` command turns native,
  with its commands in the user's own cache; the commands directory of an
  install that is gone is removed when the next one is made; and
  `pnpm remove -g` takes the rewritten command away
- a hybrid package under pnpm: a command named otherwise than its cargo bin
  is handed back on its first run behind pnpm's own script (where that sets
  `NODE_PATH`) and answered by the binary from then on; the command's file
  started with nothing set finds its package by the record (helper v7), and
  a binary with helper v6 finds it by the root variable the script sets and
  not without
- where there is no native binary, a hybrid package's command runs the
  JavaScript it was: with the platform package removed, with its binary
  removed, installed by `bun i -g --omit optional` and by
  `npm i --omit=optional` in a project, and in a package with no build for
  this platform; on the runtime its first line names, without the root
  variable, with its exit code, and with the trace on the launcher says
  why. A command that never was a file, and a native package, keep the
  error. (For a global install npm 11.19 installs optional dependencies
  whatever `--omit=optional` says, and pnpm 11.7 whatever
  `--config.optional=false` says.)
- publishing the same release twice is harmless
- the hand-back also works while the launcher is still in the path
- a ported command run through `js_fallback::attempt` that declines, or
  panics before printing (also in a worker thread it started), is handed back
  without a word; a panic after `commit()` ends it with exit code 101; built
  with `panic = "abort"`, a panic ends it and nothing is handed back
- with `RUSTIFY_HANDBACK_TRACE` set, a hand-back shows on stderr and the
  JavaScript starts without the variable; the smoke test refuses a
  `[native]` line that was handed back, a `[handback]` line that was not,
  and either one for a binary without helper v5; a trace variable set where
  the smoke test runs does not reach its unmarked lines
- a package without a `files` list ships without its crate, installs, and
  hands back
- a bun or node behind a version manager's shim that needs the real home
  directory still starts under the smoke test's home directory
- on a first run the binary gets the shell's environment byte for byte and
  `rootEnv`: in a directory with `.env` files, after a `bunfig.toml` or
  `BUN_OPTIONS` preload that deletes a variable of the user's and sets
  others, and from `env -i` (also run on macOS)

Two bugs the six-platform run caught that Linux alone could not:

- macOS reports the path a command was started through, which for a global
  install is a symlink, so the hand-back could not find its package. Fixed in
  `templates/rust/js_fallback.rs`.
- slack-hub's Rust had never compiled for Windows (a Unix-only `libc` call).
  Fixed in its PR.

**Upgrading while a command runs.** Windows cannot delete a file that is
running. Launcher v4 kept the native copy inside the installed package
there, and agent-yes recorded two faults from that: npm leaves the old
package directory behind, and bun, when the running file has no other name
(its cache cleared), swaps the files and then spins a CPU core until every
old process has ended. `tests/e2e/upgrade.mjs` installs with bun, with bun
after its cache was cleared, with npm and with pnpm, upgrades while a
long-running command runs, and fails when the upgrade does not end within a
bound, or leaves more of the old version in the package manager's
directories than the same upgrade does with no command running.
`--layout v4` lays the commands out as v4 did, to show on the same machine
whether the faults are real. What CI's `upgrade` job showed (run 47532664372
of 2026-12-05, Windows Server 2025 x64 and Windows 11 arm64, bun 1.4.5, npm
11.19.1, pnpm 12.26.0; the same on both machines):

| Windows | v4's layout: the copy inside the package | v5's layout: the commands directory |
|---|---|---|
| bun | nothing left: the running file has another name in bun's cache | nothing left |
| bun, its cache cleared | the old platform package is left as `node_modules\.old-<hex>`, with its `package.json` and the binary, also after the old command has ended; the upgrade ended as fast as with no command running (60 and 43 ms) | nothing left |
| npm | the old binary is left in the directory npm moved the old package to (`node_modules\.<name>-<random>\node_modules\<name>-<platform>\bin\`), also after the old command has ended | nothing left |
| pnpm 12 | as with no command running: pnpm keeps the old version in its store by itself | the same |

So npm's leftover is real, and bun's too once its cache is gone, and v5's
layout has neither. The wait that agent-yes recorded for bun did not show
with bun 1.4.5: every upgrade ended in the time it takes with no command
running (bun 55 to 76 ms, npm 0.6 to 0.9 s, pnpm 0.13 to 0.19 s in v5's
layout). In v5's layout the old version's commands directory is still in
the cache after the old command has ended; it goes when the next one is
made. A binary with helper v5 or v6 under bun keeps v4's layout (see
[The commands directory](#the-commands-directory)), and a package whose
JavaScript starts the binary in the platform package has the running file
there in either layout: the job shows v4's faults for it under npm and under
bun with its cache cleared, and reports them without failing. On Linux x64
and macOS arm64 no upgrade left more behind with a command running than
without, and none took longer.

After the upgrade the job removes the cache and starts every command that
runs from outside the package manager's tree (run 47534117961). Behind npm's
and pnpm's scripts the command works at once and its file is back, on
Windows and, for pnpm, on Linux and macOS. Under bun on Windows it failed
there until the package was installed again (`error: bin executable does
not exist on disk`, exit code 255), so the launcher now keeps the commands
bun starts beside bun's shims, where no cleared cache reaches them, and the
job fails when a command does not work with the cache cleared. The job's two
versions (1.9.9 and 1.10.10) differ in length, and it keeps the output and
exit code of the long-running command: it fails when that command stopped
during the upgrade, or did not end once and with nothing said afterwards.

Before that, `tests/e2e/upgrade.mjs` was run by hand on real machines, with
v4 and without those checks: on Windows 11 x64 with bun 1.4.2 and npm, on a
Mac (arm64) that has bun and no npm, and on Linux x64. Upgrading while a
command of the package is running:

- the package manager's upgrade succeeds
- the running command keeps running the old version
- the command starts the new version right away, and is native again after
  its first run

On the same Windows machine, a console control event sent to a command that
had been handed back to JavaScript: the binary stayed until the JavaScript
had finished its own shutdown (0.8 s in the test) and then exited with the
JavaScript's exit code. The event was Ctrl+Break, which takes the same handler
as Ctrl+C; Ctrl+C itself cannot be delivered to a hidden console from a remote
session.

The Mac also ran `tests/e2e/run.sh` in full. A machine with bun and no npm is
supported throughout: the launcher's shebang is bun, and the packer falls back
to `bun publish` and `bun pm pack`.

The upgrade test covers the places a running binary can sit: hard-linked into
the main package (a command that is the binary, on Linux and macOS), in the
commands directory (on Windows and under pnpm), and in the platform package
only (a JavaScript command that starts it).

By hand on 2026-12-10, in Linux arm64 containers with node alone, bun alone
and both (see [Which line](#which-line-the-owners-choice-2026-12-10)):
`npm i -g`, `npm i` in a project, `npx`, `pnpm add -g` and `pnpm dlx` with
pnpm 10 and 12, `pnpm add` in a project with pnpm 12, `yarn global add`
with yarn 1, `bun i -g`, `bun add` in a project and `bunx`. Each ran twice,
with the launchers that name bun and the postinstall and with those that
name node, and `strace -f` showed which program answered.

Not verified:

- `npm publish` against the real registry with a suffixed version, a dist-tag
  and trusted publishing (codex does this in production; rustify has only
  published to the local test registry)
- under pnpm 9, 10 or 11 on Windows, upgrading while a command runs (the
  `upgrade` job has the latest pnpm; pnpm 10 and before remove an old
  version's directory on upgrade, which a running `.exe` there could block
  with v4, and with v5 the binary no longer runs from pnpm's store)
- a bun older than 1.4.5 on Windows with a `.bunx` that names a file in the
  commands directory beside its shims
- bun's `.bunx` started through a junction or a SUBST drive: the path it
  names goes down from bun's directory, so it leads to the same file by
  reasoning; not run
- the commands directory on a console code page with two-byte characters
  (the scripts hold ASCII only), and Windows PowerShell 5.1 on a system code
  page other than the runners' (the `.ps1` holds ASCII only); a command
  script reached through a junction is run in the Windows unit test, the
  nvm-windows layout itself is not
- Windows PowerShell in constrained language mode
- on macOS, a commands directory on another volume than pnpm's store (a
  copy in place of a hard link)
- Ctrl+C in a command started through a rewritten `.cmd`: it has left batch
  mode, as npm's own shim does, so cmd.exe should not ask
  `Terminate batch job (Y/N)?` afterwards; not tried by hand
- a real project's JavaScript started by the launcher where there is no
  binary: the toy's is
- pnpm's `prefer-symlinked-executables` and `node-linker=hoisted` (the
  launcher stays; see "Under pnpm")
- `npx`, `pnpm dlx`, `bunx`, `npm i` and `bun add` in a project on macOS and
  Windows: run by hand on Linux only
- yarn, which is not supported (see "yarn"); yarn 4's `dlx` was not run

## Known limits

- Without bun, a package installed by pnpm 10 or later, globally or in a
  project, or installed without scripts (`--ignore-scripts`,
  `ignore-scripts=true`), keeps launchers that name bun. Its commands do not
  start until the postinstall is approved or bun is installed. Adding the
  package to a project of pnpm 11 or later fails until it is approved,
  whatever runtimes the machine has (see "Without bun, without node").
- The first run after every install or upgrade goes through the launcher once.
  A `preload` of the working directory's `bunfig.toml`, or one in
  `BUN_OPTIONS`, runs in it. On Windows what such a preload sets in
  `process.env` reaches the binary, in capitals, and what it deletes does
  not; a `NODE_ENV` it sets makes the hand-back's bun read
  `.env.<NODE_ENV>`. On Linux and macOS the binary gets the shell's
  environment all the same (see "The launcher's environment").
- Where the launcher cannot read the environment it was started with (no
  `/proc`, a bun that may not read its own, bun 1.3 on Windows arm64), the
  binary gets bun's `process.env`, the `.env` files included, as with
  launcher v2, and nothing says so.
- Windows keeps the package manager's shim in the path (a few milliseconds).
- If the package directory is read-only, the launcher cannot link and stays in
  use on every run. Nothing breaks.
- So it does where the command is neither a symbolic link to the launcher nor
  pnpm's script in pnpm's store: every run starts bun first. Under pnpm
  without a commands directory (no cache to be had), a command not named as
  its binary keeps the launcher as well, as in v4 (see "Under pnpm").
- `RUSTIFY_NO_LINK=1` turns all rewiring off, the commands directory included.
- The commands directory is in the user's cache, and a cache gets cleared.
  The scripts of npm and pnpm then start the launcher once more, which puts
  the file back (seen on Windows with npm and pnpm, and with pnpm on Linux
  and macOS, in CI's `upgrade` job). bun's `.bunx` on Windows has no such
  way back, so the commands bun starts there are kept beside bun's shims
  (`<BUN_INSTALL>\bin\.rustify`), not in the cache. Deleting that
  directory by hand leaves such a command failing with `error: bin
  executable does not exist on disk` until the package is installed again.
- On Windows the `.cmd` of a binary with helper v5 or v6 sets the root
  variable before it leaves the batch file, and nothing can put it back: in
  an interactive command prompt the variable stays set to the package's
  directory after the command has ended. The next command of the same
  package sets it again; another install of that package started otherwise
  in that prompt (v4's copy, the platform package's binary run by hand) sees
  it. A binary with helper v7 needs no variable and gets none.
- The path a command runs from (`current_exe()`) is the file in the commands
  directory on Windows and under pnpm: it carries the version, and goes when
  the cache is cleared or the old version's directory is removed after an
  upgrade. A binary must not store its own path for later (a service, an
  autostart entry, a native-messaging host); it stores the command's name.
  On Windows a firewall rule by program path is asked for again after each
  upgrade.
- Under pnpm a commands directory stays as long as pnpm's store keeps the
  version its record names: after an upgrade the old version's directory is
  removed only once the store no longer holds that version (`pnpm store
  prune`) and a later first run makes a new directory. On Windows that is a
  copy of the binary per upgraded version until then. On Linux and macOS a
  command's file is a hard link to the binary in pnpm's store, so `pnpm store
  prune`, which removes files with one link, keeps that file until the
  commands directory is gone.
- Under bun on Windows, a binary with hand-back helper v5 or v6 (every ported
  project today), or with none in a hybrid package, keeps v4's copy inside
  the installed package: bun's shim sets no variable, and such a binary
  cannot find its package from the commands directory. A command of it that
  is running is then inside the package during an upgrade, as with v4: with
  bun's cache in place nothing comes of it, and with the cache cleared bun
  leaves the old platform package behind as `node_modules\.old-<hex>` (see
  "Upgrading while a command runs").
  Copying `templates/rust/js_fallback.rs` v7 into the crate moves it out, to
  the commands directory beside bun's shims.
- A package whose commands stay JavaScript and start a binary themselves
  (`"bins": {}`) runs that binary where the package manager put it, the
  platform package. No launcher is involved, so on Windows a running one is
  inside the package manager's tree during an upgrade, and npm, and bun with
  its cache cleared, leave the old platform package behind (see "Upgrading
  while a command runs"); the JavaScript can copy the binary out before
  starting it, as agent-yes does.
- After a package is uninstalled, its last commands directory stays in the
  cache: nothing of the package runs any more to remove it. An old version's
  directory goes when the next one is made, unless a command in it is still
  running on Windows; then it goes the time after.
- A rewritten script keeps the path it was given until the package manager
  writes the script again, with two exceptions: under pnpm on Linux and
  macOS, a command named as its binary falls back to the binary in pnpm's
  store, and an sh script whose file is gone is written anew for the cache of
  whoever runs it. Otherwise, where the cache is somewhere else by then
  (another `RUSTIFY_CACHE_DIR`) and the old place is gone, the command runs
  through the launcher every time, which starts it from the new place. On
  Windows the default (`%USERPROFILE%`) is read when the script runs, so each
  user gets their own.
- On Windows nothing checks who may write to a cache that
  `RUSTIFY_CACHE_DIR` or `XDG_CACHE_HOME` puts outside the user's profile;
  only a file with the binary's bytes is taken for a command there. Do not
  point them at a directory that others can write to.
- On a platform without a native binary, a hybrid package's command reads
  the launcher on every run before its JavaScript, in the same runtime where
  the JavaScript's `#!` line names the launcher's; one that names another
  (`#!/usr/bin/env node` under a bun launcher, `npx tsx`) starts that
  runtime as well, and a preload then runs in both. Nothing is rewired there.
- On Windows a command of rule 7 (hybrid, JavaScript of its own, helper v7)
  where no commands directory can be had (no cache, `RUSTIFY_NO_LINK=1`)
  runs its JavaScript on every run, not the binary (the binary only where
  none of the JavaScript's runtimes is found).
- Under node 22.15 and later the launcher replaces itself with the binary
  through `process.execve`, and node ends the whole process when that fails
  (seen with node 24.20). The launcher therefore asks only for a file that
  is there and may be run; a file the system then still refuses (one that is
  no program for this machine) ends the command with node's own report
  instead of the launcher's way back to the platform package's binary. bun
  reports the failure, and the launcher goes on.
- `npm view <package> versions` lists seven entries per release.
- The smoke test's home directory cannot hide the system keychain, agents
  the environment points at (SSH_AUTH_SOCK), variables that name credential
  files elsewhere (GOOGLE_APPLICATION_CREDENTIALS, KUBECONFIG, GNUPGHOME, …),
  or the folders a Windows program asks the system for; the working
  directory stays the caller's.
