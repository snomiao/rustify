# Updates: how hard a package keeps its users current

Each project chooses an **update level** for its program, the way it chooses
a license. A program that talks to other copies of itself, or to a server or
extension it ships, also chooses a **peer level**. The choice follows from
what the program is used for and from what a user on an old version puts at
risk. This page defines the levels, how to choose, and where the projects
stand.

This is a standard. Each project writes its own implementation, or copies one
from another project. Nothing on this page is needed when a project builds,
releases or runs. Levels are cumulative: a level does everything the levels
below it do, unless it says otherwise.

## Update levels

| Level | What the program does | Contacts the registry | Installs | Off switch |
|---|---|---|---|---|
| U0 | Nothing: the package manager decides | never | never | n/a |
| U1 | Checks when it runs, tells the user | at most once a day, never blocking | no | yes |
| U2 | A long-running process checks while it runs, tells the user | on start and periodically | no | yes |
| U3 | Has an `upgrade` command | when the user runs it | when the user runs it | n/a |
| U4 | Updates itself, can be turned off | on start and periodically | yes, in the background | yes |
| U5 | Updates itself, cannot be turned off | as the project decides | yes | no |

U1 to U4 may let the user pick a lower level than the project's default.
Offer one setting with the values `off`, `notify` and `auto`, as the
environment variable `<TOOL>_UPDATES` or a key in the tool's config. Also
honour the conventional off switches listed under U1.

### U0: leave it to the package manager

- The program never asks a registry for versions.
- Users upgrade with their package manager: `bun add -g <pkg>@latest`,
  `npm install -g <pkg>@latest` or `pnpm add -g <pkg>@latest`.
  - Avoid `npm update -g`: it keeps the version range of the first install,
    so it may not reach the newest release (Claude Code's install docs say
    the same).
- Projects that depend on the package pin it with their lockfile, and an
  update bot such as Renovate or Dependabot moves the pin.
  - Renovate's guidance: apps pin every dependency; libraries keep ranges for
    runtime dependencies and pin `devDependencies`.
  - `npx <pkg>` with no version runs the project's own copy. Only a package
    missing from the project goes into npm's cache.
- A bad release can still be flagged without touching the program.
  `npm deprecate <pkg>@"<range>" "<why, and what to install instead>"` makes
  package managers print the message on install. A U1 or higher check can also
  read the installed version's `deprecated` field from the registry and repeat
  it.

### U1: check when it runs, tell the user

Prior art:
- update-notifier, for npm packages;
- `gh`, which checks once every 24 hours and prints the notice on stderr;
- Deno, whose check `DENO_NO_UPDATE_CHECK` turns off;
- update-informer, for Rust: it can query crates.io, GitHub, npm and PyPI,
  with a 24-hour interval and a 5-second timeout.

A U1 check must:

- **Check at most once per interval**, 24 hours by default. Cache
  `{ "checkedAt": <ms>, "latestVersion": "<v>" }` in the platform's cache
  directory, e.g. `~/.cache/<tool>/update-check.json`.
- **Never slow down or break the command.** Run the request in the background
  or with a timeout of a few seconds, and ignore every error.
- **Speak only on stderr, only when stderr is a terminal, and after the
  command's own output.**
  - update-notifier waits until the process exits.
  - Never use stdout: tools whose stdout is data (`globflow`,
    `stdout2webstream`, `my-version`) would corrupt their pipes.
- **Stay silent:**
  - in CI (`CI` is set);
  - in tests (`NODE_ENV=test`, as update-notifier does);
  - when `NO_UPDATE_NOTIFIER` or `<TOOL>_NO_UPDATE_NOTIFIER` is set.
    update-notifier uses the first name; `gh` spells it
    `GH_NO_UPDATE_NOTIFIER`.
- **Stay silent for a copy that is not a global install**, such as a project
  dependency or an npx or bunx cache. There the project's lockfile and its
  update bot decide.
- **Name the exact command** for the package manager that installed this
  copy. [Finding the installer](#finding-the-installer) explains how to tell.
- **Do the check in the native binary.** In a hybrid package the command is
  the native binary after its first run, so a JavaScript-only check would
  almost never run. Either:
  - the Rust side checks (update-informer can query npm), or
  - the Rust side hands back to the JavaScript when a check is due. agent-yes
    does this with its hand-back reasons `update-check-due` and
    `update-install-due`.

### U2: a long-running process checks while it runs

This level is for daemons, servers, watchers and terminal UIs that stay up
for hours or days. U1 alone only fires at start, so a week-old daemon would
never hear of a release.

- Check at start, then once per interval while running, using the same cache
  as U1.
- Tell the user where they already look: the log, the status line, the page
  the server serves, a tray icon. Give the exact upgrade command.
- Once the user has upgraded on disk, notice that the installed version now
  differs from the running one. Say that a restart applies it.
  - Restart on your own only when no work or session is lost.
- Never install anything.

### U3: an `upgrade` command

Prior art: `deno upgrade`, `bun upgrade`, `claude update`.

- **Find the package manager by where this copy is installed**, not by what
  runs it. A launcher started by bun may well belong to an npm install.
  - agent-yes once asked the runtime instead, and sent npm users' updates to
    `bun add -g`. That left a second copy under `~/.bun`, while the npm copy
    first on PATH stayed old.
- **Run `<manager>`'s global install of `<pkg>@<version>`**: `npm install -g`,
  `bun add -g`, `pnpm add -g`.
  - Print the command before running it.
  - Support `--check` (only report) and `--to <version or channel>`.
- **Refuse, and print the command instead,** for a copy it cannot update:
  - an npx, bunx or `pnpm dlx` cache;
  - a project dependency (point at the project's `package.json`);
  - yarn, or any layout not listed below;
  - an install the user cannot write to, such as a root-owned npm prefix.
  Updating any of these with a global install only adds a second copy beside
  the one that runs.
- **Upgrading while the program runs must be safe.** For rustify packages,
  [npm-distribution.md](npm-distribution.md) covers what the launcher and the
  first-run link do then.

#### Finding the installer

| Manager | Where the package is | Where its commands are |
|---|---|---|
| bun | `<BUN_INSTALL>/install/global/node_modules/<pkg>` (or `<BUN_INSTALL_GLOBAL_DIR>/node_modules/<pkg>`) | bun's bin directory |
| npm | `<prefix>/lib/node_modules/<pkg>`; on Windows `<prefix>\node_modules\<pkg>` | `<prefix>/bin`; on Windows `<prefix>`, with a `.cmd` per command |
| pnpm 10 | `<PNPM_HOME>/global/5/.pnpm/<pkg>@<version>…/node_modules/<pkg>` | a shim in `<PNPM_HOME>` |
| pnpm 11 | `<PNPM_HOME>/store/v11/links/…/node_modules/<pkg>` | a shim in `<PNPM_HOME>/bin` |

- pnpm 11's `dlx` uses the same store, but with no shim. So for pnpm, require
  a shim that leads to this copy.
- These layouts were measured with bun 1.4, npm 9 and pnpm 10.34 and 11.7 on
  Linux. The reference implementation is agent-yes `ts/globalInstaller.ts`.

### U4: updates itself, can be turned off

Prior art:
- Claude Code's native installs check on start and periodically, install in
  the background, and take effect on the next start.
- agent-yes checks with a 1-hour cache, installs with the package manager that
  installed it, then starts again.
- codehost updates its global install just before it starts its daemon.

- **Do U3's install yourself** when the check finds a newer version.
  - The new version runs from the next start.
  - Restart at once only when the new files are already in place and no work
    is lost. npm and bun replace a package in place; pnpm puts the new version
    beside the old one, so the old one keeps running until the next start.
- **Only for a global install the user can write to.** Anywhere else, behave
  like U1 and give the command once per check.
- **Guard against loops.**
  - Pass an environment variable across the restart, as agent-yes does with
    `AGENT_YES_UPDATED=<version>`.
  - Never update a development checkout.
- **Offer the user these choices:**
  - turn it off: `<TOOL>_UPDATES=off`, or the tool's own switch (agent-yes
    `AGENT_YES_NO_UPDATE`, codehost `CODEHOST_NO_SELF_UPDATE`, Claude Code
    `DISABLE_AUTOUPDATER`);
  - only notify;
  - a channel: Claude Code offers `latest`, and `stable`, which is about a
    week old and skips releases with major regressions;
  - a minimum version that updates never go below.
- **Tell "stop background updates" from "block every update".** Claude Code
  has `DISABLE_AUTOUPDATER` for the first and `DISABLE_UPDATES` for the
  second. The second is for people who ship the tool through their own
  channel.
- **A daemon also needs U2.** An update made only at launch leaves a running
  daemon on its old version until something launches it again. That is
  codehost today.

### U5: updates itself, cannot be turned off

The user cannot opt out. Two things set how strong it is:

- **How often:**
  - at every start, blocking until the update is done;
  - on an interval;
  - continuously while running;
  - when a server tells it to.
- **Through which channel:**
  - The package manager that installed it, from the registry. The package
    manager's record stays true.
  - The project's own channel: its own domain and installer, e.g. a versions
    directory the program switches between, as Claude Code's native installer
    keeps one at `~/.local/share/claude/versions/`. This works for any install
    method, but bypasses the package manager, whose record then goes stale. So
    a copy installed by a package manager must not move itself to its own
    channel on its own initiative.

Before choosing U5, a project needs all of these:
- artifacts that can be verified. Claude Code, for example, signs a manifest
  of SHA-256 checksums.
- a way to roll back.
- a reason an old version must not run at all: a security hole, or a server
  that can no longer serve it.

Prefer U4 with peer level P3 where it gives the same protection. Refusing
unsafe peers protects the network without taking the machine away from its
owner. Even Claude Code, which updates by default, gives administrators
`DISABLE_UPDATES`.

## Peer levels

Machines update at different times. A program that talks to other copies of
itself, or to a hub, relay or extension it ships, must know the other side's
version, whatever its update level.

| Level | What the program does |
|---|---|
| P0 | Has no peers, or ignores their versions |
| P1 | Exchanges versions when it connects |
| P2 | Shows each peer's version wherever peers are listed, and alerts on risky ones |
| P3 | Refuses or drops peers outside the supported range or on an unsafe version |

**P1:**
- The first message carries a **protocol version** and the **program
  version**, the latter for display.
  - The protocol version is a single integer, raised whenever behaviour on
    the wire changes.
  - Tailscale's capability version works this way: one increasing number,
    raised whenever the client gains a capability or changes semantics with
    the control server, its peers or its frontend.
- WebRTC does not do this for you. A data channel's `protocol` is a string
  the app defines; the browser doesn't negotiate versions. So put the versions
  in the signalling hello.
- When the other side is too old or too new, say which side to upgrade, e.g.
  "host is running an old agent-yes — ask it to upgrade".

**P2:**
- Wherever peers are listed (an `ls`, a roster, a share page), show each
  peer's version.
- Mark a peer that is any of these:
  - older than this program;
  - deprecated on npm;
  - below the minimum version the hub announces.
- Alert actively when such a peer joins: on stderr, in the UI or with a
  webhook.

**P3:**
- **State the supported range, and the upgrade order.**
  - Kubernetes, for example: kubelet must not be newer than the API server
    and may be up to three minor versions older; kubectl may differ by one
    minor version either way; the API server is upgraded first.
  - For a hub or relay: upgrade the hub first, and serve clients up to N
    protocol versions older.
- **Refuse the handshake, or drop the connection,** of a peer outside the
  range or on a version marked unsafe. The message names the version and the
  command to upgrade.
- **Let the hub or signalling server enforce a minimum version.** It sees
  every hello, it is the one piece the project deploys itself, and raising its
  minimum takes effect within minutes. Waiting until every client has
  installed a release can take weeks.
- **Each peer should still check the other** in its own authenticated
  channel, since a direct connection can skip the server.
- **A version check guards against honest peers that are out of date, not
  against attackers.** A peer can lie about its version, so the check never
  replaces authentication.

## Choosing levels

Answer two questions, and take the higher level either answer gives.

1. **Change:** how fast does the program have to change to keep working?
   - A program that operates an external service, such as Slack or GitHub,
     follows that service. Its features and fixes come often, and an old
     version can stop working when the service changes.
   - A local tool can stay on one version for years.
2. **Risk:** what does a user on an old version with a known hole put at
   risk, and for whom?

| Kind of program | Change / who is at risk | Update level | Peer level |
|---|---|---|---|
| Libraries; build, template and CI tools; anything whose output is data | Rare / the project, through its own lockfile | U0 | P0 |
| Command-line tools people run by hand | Occasional / the user, mildly | U1 | P0 |
| Clients of a service the project does not run | Occasional / the user; the service may stop accepting old clients | U1 | P1 if the service allows it |
| Tools that operate a fast-changing external service (Slack, GitHub), often with a hub of their own | Frequent: new features and fixes follow the service / the user | U4, or at least U1 + U3 | P1 between hub and client; upgrade the hub first |
| Daemons and servers, or anything listening on the network | The machine, and whoever connects to it | U2 + U4 | P1 |
| **Cluster tools**: programs that let machines drive each other (agents, editors, browsers) over a hub or peer-to-peer | **Every member.** One member on a vulnerable version can be the way into the others | U4 | P3, with the minimum enforced by the hub |
| Any of the above with an emergency | Same | U5, only with the U5 conditions above | P3 |

For cluster tools the response to a vulnerability has three steps:
1. Publish the fix.
2. `npm deprecate` the affected range.
3. Raise the hub's minimum version, so members on that range are refused
   until they update.

U4 then brings most members across without anyone acting.

## Reference implementation

[`templates/updates/`](../templates/updates/) holds one implementation of U1,
U2, U3 and U4 that a project copies (template v9). Like every template here,
the copy is the project's own: nothing refers back to rustify.

| File | Copy to | What it does |
|---|---|---|
| `updates.mjs` | the package, next to `package.json`, and listed in its `files` | The registry check, the notice, `upgrade` and the background install. Plain JavaScript with no dependencies: node 18+ and bun run it. |
| `updates.d.mts` | beside it, when TypeScript imports it | Its types. |
| `update_check.rs` | the crate, as `src/update_check.rs` | Reads what the check found, prints the notice, and starts the check in the background when one is due. It never talks to the network itself. |

**Wiring it in:**
- **JavaScript entry:** call `onStart({ pkg, tool, from: import.meta.url, level: "notify" })`
  first. The `upgrade` command calls `upgrade({ pkg, tool, current, root, args })`.
- **Both sides:** skip the automatic check for the `upgrade` command itself
  (`isUpgrade(args)` / `update_check::is_upgrade(&args)`, which read a leading
  `--` as bun does). `upgrade` checks on its own, and its install must not
  run beside one a background check would start.
- **Rust `main`:** call `let updates = update_check::start(&config)` first.
  `upgrade` goes to `update_check::upgrade(&config, args)`. Call
  `updates.finish()` once the command's output is done.
  - A command handed back to the JavaScript never reaches `finish`; its
    `onStart` prints the notice instead.
- **A server that ends by a signal** (which skips exit hooks, so a notice left
  for the end never shows): call `finish()` right after its startup line. In
  Rust that is `updates.finish()`; in JavaScript, the `finish` that `onStart`
  returns (template v5). The notice is shown then, once, and not again at
  exit.
- **Long-running processes (U2):** call `watch({ …, onNotice })` in JavaScript,
  or `poll(&config)` in Rust about once an hour, and log each new notice.
  - Both follow the same schedule as every other run of the tool, and start
    the check detached: the process never waits on the network or an install,
    even at level `auto`.
  - Both speak for the version the process runs, so once the package on disk
    is newer they say it runs from the next start.

**How it behaves:**
- **Checks:**
  - At most one check per interval, a day by default. A failed check waits
    for the next interval too.
  - The check asks the registry `npm_config_registry` names for `latest`, and
    whether this version is deprecated.
  - The native binary starts it with node, else bun, from `PATH`. With
    neither on `PATH` there is no check.
  - The check and every install start in the state directory, with only the
    variables they need (`childEnv`): the switches, where the cache and the
    installs are, npm/bun/pnpm settings, proxies, and what a runtime needs to
    start. Keys and tokens do not reach them, with one exception (v7): an
    install gets the variables that the user's own npm configuration names.
  - The native side reaps the background check, so a long-running process
    keeps no zombie of it.
- **Notices:**
  - At most once per check, on stderr, only when stderr is a terminal, after
    the command's output.
  - Worked out when it is printed, from the state at that moment, so a notice
    the run itself made stale (an `upgrade`, a finished background install)
    is not shown.
  - Nothing for a copy that is not a global install: a project's
    dependency, npx, bunx or a checkout.
  - The notice names the exact command for the bun, npm or pnpm install it
    is. This uses agent-yes's tested rules for finding the installer, with
    scoped packages added.
- **`upgrade`:**
  - It leaves a copy that is not a global install alone, and says how to
    update it instead.
  - It waits for a background install of the same copy (the install lock)
    rather than installing beside it, and says so when that install already
    did the work.
  - `--help` prints its usage, and an option it does not know is refused (exit 2).
  - `--check` only reports; `--to` takes a version or a dist-tag and nothing
    else.
- **Level `auto`:**
  - The background check also installs the update, with the manager that
    installed this copy.
  - Only into a global install the user can write to, and under a lock. The
    new version runs from the next start.
- **Off switches:** `<TOOL>_UPDATES=off|notify|auto` picks the level; `auto`
  counts only when it is the user's own and no `.env` file beside the start
  assigns the name (v8, below). Updates
  are off when `<TOOL>_NO_UPDATE_NOTIFIER` or `NO_UPDATE_NOTIFIER` is set, in
  CI, when `NODE_ENV=test`, and under sudo (`SUDO_USER` set), where root would
  write into the user's cache.

**Whose settings count (v6 to v9).** The directory a command runs in may be
anybody's, so it never decides where an update comes from, which program
installs it, or where it is written. The user's own registry, proxy,
certificate and package manager settings, from their shell or `~/.npmrc`, keep
working. That includes a setting in `~/.npmrc` that takes its value from the
shell, such as a registry token written as `${NPM_TOKEN}` (v7, below).

| What a project could hold | What the updater does |
|---|---|
| A `.env` file, which bun loads into `process.env` before the program starts | Does not count a variable that `steers` an update when such a file assigns its name: `HOME`, `XDG_*`, `PATH`, temporary directories, `npm_config_*`, `BUN_CONFIG_*`, `BUN_INSTALL*`, `PNPM_HOME`, version managers' settings, proxies and certificates. See below for how. |
| A `.npmrc`, `bunfig.toml` or version manager's file | Starts the check and the install in the state directory, never in the current one. No state directory, no check. |
| A program named `npm`, `bun`, `pnpm` or `node` | Leaves relative and empty entries, and any `node_modules/.bin`, out of the `PATH` it searches and passes on. |
| A `.npmrc`, when a package manager starts the command there (`npx`, `bunx`, a package script) | Goes on when nothing of that file was handed on that could matter. Otherwise nothing is checked or installed, and `upgrade` ends with exit 1, names the file and the setting, and asks to be run by itself from another directory. See "What a package manager hands on" below. |
| A place for the cache | Passes over a relative `XDG_CACHE_HOME`, `HOME` or `LOCALAPPDATA`. |

How a user's variable is told from a file's (`updateEnv` in `updates.mjs`,
`blocked` in `update_check.rs`), since v8 the same way on every system and in
every function:

- **The `.env` files bun would load** in the directory the process started in
  are read. A variable that steers does not count when one of them assigns its
  name, whatever the environment of the process says about where it came from:
  a bun that started this process hands a file's values on like the user's.
  - It is then either's, so updates fail closed: no background check, no
    install, no notice. `upgrade` ends with exit 1, names the file and the
    variable, and asks to be run from another directory.
  - A user's own registry that differs from the project's does not count there
    either. The updater does not ask another registry in its place.
  - Only an assignment names a variable. A comment does not, nor does a word
    inside a value. A line inside a quoted value of several lines may.
  - A file that cannot be read, or is not a regular file, counts as naming them
    all. Whether bun or node runs the JavaScript makes no difference, though
    node loads no such file by itself.
- **On Linux** the kernel also keeps the environment the process was started
  with (`/proc/self/environ`), without what bun loaded into this process. A
  variable that is not in it is a file's or the program's: it is left out, and
  updates go on. This only ever takes variables away. On macOS and Windows such
  a variable is either's, as above.
- **What the program loads itself** into `process.env` does not count either.
  Import `updates.mjs` before it does, so that the difference shows on every
  system. An `env` passed to these functions with other values is taken as the
  program's own decision.
- **In the native binary**, launcher v3 and later hand on the environment
  without the values that the launcher's own bun loaded, except where they
  cannot read it (see "The launcher's environment" in
  [npm-distribution.md](npm-distribution.md)). The binary reads the `.env`
  files of the directory it starts in as well, by the same rule.
  A binary that loads `.env` files into its own environment, or changes its
  directory, calls
  `update_check::remember_environment()` first thing in `main`, and works out
  the package's `root` before loading them too. Afterwards it sets the
  variable `update_check::mark()` returns, for the processes it starts.

**Variables the user's npm configuration names (v7).** `~/.npmrc` may take a
value from the shell, as in `//registry.example/:_authToken=${NPM_TOKEN}`. An
install gets the variables named that way, and no others:

- The names come from the user's own files only: `~/.npmrc`, or the file the
  user's `npm_config_userconfig` gives, and the one their
  `npm_config_globalconfig` gives. A project's `.npmrc` is never read for
  this, and a name in a comment does not count.
- The values are those the user started the program with, never a file's. When
  a `.env` file beside the start assigns such a name too, it depends on what
  the npm configuration uses it for (v9):
  - **Only to sign in**, in a line that begins with `//` or `_`, or sets
    `username` or `email`: the variable is left out, and the check and the
    install go on without it. Most installs do not need it, such as one from the
    public registry with a token for another one.
  - **For anything else**, such as `registry=${MY_REGISTRY}` or `prefix=${DIR}`:
    it is treated like a variable that steers, and stops the update. Without
    its value, npm would install from or to another place than the user's.
- An install that fails after a variable was left out says which one, and which
  file sets it: `upgrade` on stderr, a background install in the state's
  `failed`. `updateEnv` returns the same as `leftOut`, for a program that
  installs something itself.
- `UPDATES_ENV` covers these variables as well. One that it marks is left out
  in the next process too, wherever that starts; the message then cannot name
  the file.
- Never passed, even when named: what a package manager or a shell sets from
  the project or the directory (`npm_package_*`, `npm_lifecycle_*`,
  `INIT_CWD`, `PWD`), and options that run code (`NODE_OPTIONS`,
  `BUN_OPTIONS`). Case counts, except on Windows: `NPM_TOKEN` is passed.
- A check that installs nothing does not get them, and they are not printed.

**What a package manager hands on (v7).** Measured on Linux with a project
whose `.npmrc` and `bunfig.toml` set a registry and more. The template's tests
repeat it with the npm, bun and pnpm they find, so CI has npm and bun on Linux,
macOS and Windows (`bunx` not on Windows), and no pnpm:

| Started by | What the command gets of the project's settings | What the updater does |
|---|---|---|
| npm 9.2, 10.9, 11.19 (`npx`, `npm run`) | Every setting of the `.npmrc` that differs from npm's default, as `npm_config_*`. Not those of one scope or one registry (names that begin with `@`, `/` or `_`). | Reads the names in that file. A setting that was not handed on does not count. One that says nothing about source, program or place (`engine-strict`, `fund`, `save-exact` and the like; `NPM_INERT`) is left out, and the update goes on. Any other one stops it, and so does a line that is not plainly `name=value`. |
| bun 1.3.14, 1.4.0, 1.4.5 (`bunx`, `bun run`) | Nothing of `.npmrc` or `bunfig.toml` | Goes on: an `npm_config_*` is the user's. |
| pnpm 11.7 (`pnpm run`, `pnpm exec`) | Nothing of `.npmrc` | Goes on when there is no `npm_config_*` but pnpm's own and harmless ones. Older versions were not measured, so any other one stops it, the user's own among them. |
| Anything else (yarn, npm 6) | Not measured | Stops. |

An npm script may start another npm, npx or bun in another directory. That
one names only its own project, but still hands on the settings of the first.
So the updater reads the `.npmrc` of every project that npm leaves a trace of:
its own (`npm_config_local_prefix`), those whose `node_modules/.bin` is in
`PATH`, and the one in `npm_config_prefix`. The rules of the npm row hold for
each. npm also puts the directories above a project in `PATH`, so a `.npmrc`
there can stop an update that it had no part in; the message then says "may
have started".

**Processes a program starts for itself** (a daemon, a supervisor, a worker)
inherit the file's values as ordinary variables, so for them even Linux's
starting environment holds both. The variable `UPDATES_ENV` says which are
not the user's: `-NAME` is left out by the next process; `?NAME` could be
either's, or replaced a value of the user's, and stops its updates (an `auto`
only does not count, and a variable named only to sign in with is left out). `0NAME` and `1NAME` say that a `<TOOL>_UPDATES` replaced
the user's `off` or `notify`, which still holds (v8). It holds names only, the values stay as they are, and it is handed on from process to
process, between the JavaScript and the binary too.

| How the process is started | What to do |
|---|---|
| `node:child_process`, `Bun.$` | Nothing: importing `updates.mjs` marks `process.env`. If `env` is given, build it from `process.env`. |
| `Bun.spawn`, `Bun.spawnSync` | Pass `env: markEnv()`. Without `env`, bun hands on the variables it started with and the file's, and not the mark. |
| After the program loaded a settings file itself | Call `markEnv()` after loading it. |
| From a Rust binary that loads `.env` files | Set `mark()`'s variable right after loading them. |
| By a service manager (systemd, a scheduled task, oxmgr) | Write none of the variables that `steers` into its definition, or write `UPDATES_ENV` with them. |

`upgrade` asks the registry from a second process when its own holds a file's
values, because bun's `fetch` takes proxies and certificates from them.

Not covered:
- A value handed on to a tool that starts in another directory. The updater
  reads the `.env` files of the directory the tool starts in, and no others.
  Two cases follow:
  - A program that the user runs, that had a `.env` file loaded, and that starts
    the tool elsewhere without `UPDATES_ENV`. The value looks like the user's.
  - A tool that starts its own child with `Bun.spawn` or `Bun.spawnSync`
    without `env: markEnv()`, in another directory.
- `bun --env-file`, given by the user, by a script or in `BUN_OPTIONS`, with a
  file that is not among those bun loads by itself. On Linux the values are
  recognised only in the bun process that was given the option; in what it
  starts, and on macOS and Windows, they count as the user's.
- An off switch (`NO_UPDATE_NOTIFIER`, `<TOOL>_NO_UPDATE_NOTIFIER`) that the
  program itself replaces, when it loads a settings file over variables that
  are already set. bun does not replace any. The levels `off` and `notify` hold.
- What a project's own code or tooling does once it runs: variables that a
  project's script sets for the tool it starts, or a `preload` in its
  `bunfig.toml`. This includes a script that takes the entries npm added out
  of `PATH` before it starts another npm.
- A package manager that was not measured (yarn, an older pnpm) and starts npm
  or bun: of its project, only a `.npmrc` is looked at.
- An npm started with `--prefix` for a project it is not in, when a command of
  it starts another npm with another `--prefix`: the first project may leave
  no trace.
- `BUN_OPTIONS`. bun reads options from it when it starts. It never reaches the
  check or an install, but a `.env` file can put it into `process.env`, and a
  bun that the program itself starts would follow it. A program that starts
  bun leaves it out of the `env` it gives.
- bun fetching a missing package by itself. When a program imports a package
  that is not installed, bun may fetch it while the program runs, with the
  settings of the current directory. `updates.mjs` imports nothing but node's
  own modules; a program ships, or lists in its `dependencies`, everything it
  imports.
- Variables that other configuration takes from the shell: a `bunfig.toml`,
  pnpm's own files, and npm's global file when no `npm_config_globalconfig`
  says where it is.
- Settings of the user's shell that are left out on purpose: `NODE_OPTIONS`
  (npm sets it from a project's `.npmrc`) and `NODE_TLS_REJECT_UNAUTHORIZED`
  (an update is not installed with certificate checks off). Certificates go in
  `NODE_EXTRA_CA_CERTS`, `NODE_USE_SYSTEM_CA`, `SSL_CERT_FILE`, `SSL_CERT_DIR`
  or `NIX_SSL_CERT_FILE`, or in npm's `cafile`.

What a tool that adopts the template has to check, because of these:

1. Every `Bun.spawn` and `Bun.spawnSync` that starts the tool itself, its
   daemon or its native binary passes `env: markEnv()`, and every `env` built
   by hand starts from `process.env`.
2. `updates.mjs` is imported, and `remember_environment()` called, before the
   program loads a settings file or changes its directory. `markEnv()` or
   `mark()` follows the loading.
3. No service definition that the program writes holds a variable that `steers`,
   or an `auto`, that may come from a `.env` file, unless `UPDATES_ENV` is
   written with it.
4. No page tells users to put `<TOOL>_UPDATES=auto` in a `.env` file.

**Whether to install unasked is the user's to say (v8).** Up to v7 a `.env`
file with `<TOOL>_UPDATES=auto` in it had the background check install the
newest version globally, though the user never asked for that. Now an `auto`
follows the rule above, in `level`, `onStart`, `watch`, `start` and `poll`
alike: it does not count when a `.env` file beside the start assigns the name,
even when the user has set the same thing in their shell.

- What does not count leaves the level the user has set, or else the tool's
  default. Nothing is blocked: the check and the notice go on. A tool whose
  default is `auto` still installs.
- The user is told once per installed copy, in one line that names the file and
  says to set it in the shell or the service's definition instead. Where that
  cannot be recorded, because the state directory is not writable, nothing is
  said, or it would come in every run (v9). `onStart`
  and `start` print it where the notice goes, when stderr is a terminal;
  `watch` gives it to `onNotice`, and one call of `poll` returns it. Where
  updates stop altogether because of a variable that steers, it is not said.
- The user's own `off` and `notify` hold against any other value, but for a
  lower one, in the process and in those it starts. This matters when a program
  loads a settings file over variables that are already set; bun does not.
- `UPDATES_ENV` names such an `auto` for the processes the program starts.
- A tool with an `updates` key in its own settings passes it as `level`, and
  does not write it into `process.env`.

A `.env` may still turn updates down (`<TOOL>_UPDATES=off` or `notify`, `CI`,
`NODE_ENV`, `NO_UPDATE_NOTIFIER`): none of these has anything installed.

**Moving a copy from v8 to v9:** copy all the files over; both halves must be
the same version. `updateEnv` returns one more key, `leftOut`, and is no longer
`blocked` by a token that a `.env` file sets too. A program that installs
something itself adds `leftOut` to its message when that install fails. A test
that compares the whole result of `updateEnv` needs the new key, and pages that
say a token in a `.env` file stops updates need correcting.

**Moving a copy from v7 to v8:** copy all the files over, as below, and go
through the four checks above. Code that calls `level`, `onStart`, `watch`,
`start` or `poll` stays as it is; the `beside` option of `updateEnv` is gone.
On Linux, commands now stop checking where a `.env` file assigns a variable
that steers and the user has set it too, as they did on macOS and Windows, and
as `watch` did everywhere. Where no `.env` file has such a line, nothing changes.

**Moving a copy from v6 to v7:**

1. Copy all the files the project has over: `updates.mjs`, `updates.d.mts` and
   `update_check.rs`. The two halves must be the same version, and the
   package's own bundle, if it holds a copy, must be built again.
2. A program that installs something itself with `childEnv(updateEnv().env)`
   changes nothing: its installs get the named variables too. For a process
   that installs nothing, pass `childEnv(env, { install: false })`.
3. On Windows, `childEnv` now always spells the variable `PATH`. Code that
   looked for `Path` in its result reads `PATH`.
4. A test or a page that quotes the text of a refusal needs the new one. Pages
   that say updates stop in any project with a `.npmrc` need correcting.
5. `steers` now includes `NODE_USE_SYSTEM_CA` and `NIX_SSL_CERT_FILE`: a
   service definition the program writes leaves them out, or marks them.

Nothing else the functions take or return has changed. A release is needed for
users to get it.

**Moving a copy from v4 or v5:** take v9, and do this as well. Copy the files over. Nothing the
functions take or return has changed, but `stateFile` now throws when there is
no home directory, and `check` returns `{}` where it must not ask. Then go
through every place where the program starts a process of its own (the table
above). A project that has its own guard for `.env` files keeps it until all
of those hand the mark on, with a test that starts the daemon from a directory
with a `.env`.

**State** lives in `<cache>/<tool>/update-check-<copyId>.txt` (`%LOCALAPPDATA%`
on Windows, else `$XDG_CACHE_HOME` or `~/.cache`), one file per copy, so a
project's copy never silences the global copy or shows it the wrong command.
`copyId` is FNV-1a (32 bits, hex) of the copy's real path, the same in both
halves (on Windows the long path, with 8.3 short names expanded). It is `key=value` lines, so the Rust half needs no JSON parser:

| Key | What it records |
|---|---|
| `attempted`, `checked` | When a check last started, and when one last succeeded (ms) |
| `latest` | The registry's `latest` |
| `deprecated`, `deprecatedVersion` | The deprecation message, and the version it is for |
| `command` | How this copy is updated; empty when it is not a global install |
| `installed`, `failed` | What the last background install did; `failed` also names a variable that was left out |
| `notified` | The `checked` whose notice was shown |
| `toldAuto` | Set once the user was told that their `auto` does not count |

The template's own tests are `tests/unit/updates.test.mjs` for the JavaScript,
and the tests inside `update_check.rs`, which `tests/e2e/toy` compiles. Both
halves are held to the same versions, levels and notice texts.

## Where the projects stand (2026-12-14)

The levels chosen above are in place in these projects, each carrying the
updates template v4 or v5 (`templates/updates/`; v5 only adds the `finish`
that `onStart` returns) and its own peer-version code. Each has v7, above, to
take up, and so has a project that moved to v6 since; the copies are the
projects' own, so this page does not do it.

| Project | What it exposes, how fast it changes | Update level | Peer level | PRs |
|---|---|---|---|---|
| agent-yes | Cluster: drives agents on other machines over WebRTC | U4, its own (1-hour check; `AGENT_YES_NO_UPDATE`) | P1: `ver` in every hello.<br>P2: versions in the host roster, the console and `ay ls --hosts`.<br>P3: the protocol is pinned per room; `MIN_AY_VERSION` on the signalling Worker refuses older members, off until set. | snomiao/agent-yes#687 |
| codehost | Cluster: VS Code, so a shell, over WebRTC | U4 + U2: the daemon checks hourly and installs detached, and never restarts itself while serving | P1: `version` and `protocol` in the peer metadata.<br>P2: codehost.dev shows them.<br>P3: `MIN_DAEMON_VERSION` on the room worker, off until set. | snomiao/codehost#14, #15, #16, #17 |
| rechrome | Cluster: drives the owner's signed-in Chrome over WebRTC | U4 + U2: the daemon's `watch` | P1 on every connection: CLI and daemon, client daemon, bridge, and the WebRTC hello and confirm frame.<br>P2: `rech status`, `rech session ls`, `rech share devices`, the settings UI, the invite page.<br>P3: `rech signal serve --min-version` and the Worker's `MIN_VERSION`, off until set. | snomiao/rechrome#170, #174, #175, #176 |
| slack-hub | Operates Slack; a relay the user deploys, and its clients | U4, with U3 | P1: the relay's `/health` and first stream message carry its version and protocol; clients send theirs.<br>P2: `slack relay health`. | snomiao/slack-hub#146, #147, #148, #149 |
| winrpc | A Windows RPC server that runs AHK and PowerShell for other machines | U2 + U3: notices in the server log and the tray tooltip | P1: version headers, to authenticated callers only.<br>P2: the tray. | snomiao/winrpc#8, #9, #10 |
| fbi-proxy | An HTTPS gateway in front of local services | U2 + U3: `[update]` lines in the proxy's log; no automatic install; off under sudo | — | snomiao/fbi-proxy#15, #16 |
| Comfy-AI | A WebSocket bridge between agents and the in-browser panel | U1 + U3 | P1: the daemon answers a tab hello that names its version.<br>P2: `comfy-ai list`.<br>ComfyUI's own panel, in another repo, still has to send its version. | snomiao/Comfy-AI#5, #6, #7 |
| onenote-cli | Operates OneNote | U1 + U3 | — | snomiao/onenote-cli#9, #10 |
| qqdocs | Operates Tencent Docs; also a library | U1 + U3; silent for a project's copy | — | snomiao/qqdocs#7, #8 |
| dotenvdotenc | Keeps `.env` files and their encrypted twins in sync | U1 + U3 | — | snomiao/dotenvdotenc#11, #12 |
| gh-live | Operates GitHub; a hub holding the webhook secret | U1 + U3 | P1: the hub's 101 response, `hello` and `/` carry its version and protocol; the CLI sends `User-Agent: gh-live/<version>` and says which side to update (upgrade the hub first) | snomiao/gh-live#4 |
| comfy-codesearch | Client of cs.comfy.org | U1 + U3 | — | snomiao/comfy-codesearch-cli#3 |
| stdout2webstream | Serves its stdin over HTTP to whoever connects | U1 on stderr: the server shows its notice right after startup via `finish()` (template v5) | — | snomiao/stdout2webstream#2 |
| otoji | A library and a web app whose peers are the same web page | U0 | P1: its signalling blobs carry `v: 1` | as chosen |
| wtx | A PTY WebSocket server used as a library | U0 | — | as chosen |
| cpu-wait, userbuild, intemp, globflow, my-version | Local only; used in scripts, CI and as libraries | U0, pinned by the projects that use them | — | as chosen |

Every minimum-version gate above is off until it is set. After a security
fix, raise it as "Choosing levels" describes: publish the fix, `npm
deprecate` the affected range, then set the minimum on the hub.

These have no level because they have no npm package of their own, or no
more work goes into them:
- rustdesk.skill: no npm package of its own.
- bunto, snocommit: archived.
- genvx: deprecated.
- gchat-cli, chatwork-cli: set aside.

## Sources

- update-notifier readme: https://github.com/sindresorhus/update-notifier
- update-informer readme: https://github.com/mgrachev/update-informer
- GitHub CLI environment variables: https://cli.github.com/manual/gh_help_environment
- Deno environment variables: https://docs.deno.com/runtime/reference/env_variables/
- Claude Code setup and updates: https://code.claude.com/docs/en/setup
- axoupdater, cargo-dist's updater (only for installs made by its own
  installers, which keep an install receipt): https://github.com/axodotdev/axoupdater
- npx: https://docs.npmjs.com/cli/v11/commands/npx
- Renovate, dependency pinning: https://docs.renovatebot.com/dependency-pinning/
- Kubernetes version skew policy: https://kubernetes.io/releases/version-skew-policy/
- Tailscale `tailcfg.CapabilityVersion`: https://github.com/tailscale/tailscale/blob/main/tailcfg/tailcfg.go
- `RTCDataChannel.protocol`: https://developer.mozilla.org/en-US/docs/Web/API/RTCDataChannel/protocol
