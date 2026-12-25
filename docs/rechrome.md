# rechrome

State of `snomiao/rechrome` at `d5fa55c` (2026-12-08), with two later changes:
Windows (PR #178) and when bun is started to redact (PR #192), as of `34be790`
(2026-12-25). Other changes since `d5fa55c` are not covered yet.

## Size

About 19,700 lines of TypeScript to replace by the audit's count:
`rechrome.ts` (5,660), `serve.ts` (2,010), eight audio modules (2,500), the
settings and sharing modules added in December (admin, audit, client daemon,
network capture, the settings API, the share page: about 3,300) and the
settings window's web page under `ui/` (about 1,950), with 77 test files.
The browser extension, the hosted functions and the signaling worker stay
TypeScript for now (`keep_ts` in `projects.toml`). `tray/` and
`ui/src-tauri/` are separate Rust crates (the tray icon, the settings
window) and are not part of the CLI. Rust in `rs/`: 6,069 lines in 18
files.

## State

- npm: `rechrome` 1.63.1 on `latest` (2026-12-25), with six platform
  packages. `rech` and `rechrome` are `rechrome-cli.mjs`, which runs
  `rechrome.ts` under bun and answers `--version` and the help under node.
  `bun i -g rechrome` installs the native binary on all six platforms.
- Native since snomiao/rechrome PR #157 (squash-merged as `d5fa55c`,
  2026-12-08) on Linux and macOS, and since PR #178 (`a19811e`, 1.61.0) on
  Windows: `rech --version`, the not-connected message, and browser commands (`open`, `goto`, `click`, `fill`,
  `screenshot`, `eval`, `snapshot`, `tab-*`, `rech pw ...`, `rech -- ...`)
  sent over plain HTTP to an IPv4 daemon that this machine does not run.
  That covers where `RECHROME_URL` comes from, the session identity,
  `--profile`, `--isolate`, the unknown-command hint, the open retry, the
  401 and non-daemon messages, and downloads into `.rechrome/output`.
- Redaction: the binary prints text itself only where no rule can match;
  text that may hold a secret is still redacted by `redact.ts` under bun.
  Since PR #192 (`34be790`, 1.63.1) it runs each rule's expression to decide
  that, not only its keywords, so a page that merely mentions a key or a
  token no longer starts bun. What it cannot decide exactly goes to bun.
- Proof: `rs/parity.json`, written by `rs/parity/cases.mjs` (354 cases
  then, 399 now), each run behind a stub daemon whose request log is
  compared too. The parity job runs them on linux-x64, darwin-arm64 and win32-x64 in three
  passes: TypeScript against Rust, `--handback` (which cases reach the
  JavaScript on each system) and `--tty`. In the release run of 1.63.1 the binary answered 278 cases on Linux, 274 on macOS
  and 253 on Windows; 77, 75 and 57 went back, as the cases say, and 44, 50
  and 89 were skipped. `win32-arm64` has only the release's smoke test.
- Timings (linux-x64, installed from npm, medians of 10): `rech --version`
  96.8 ms → 2.5 ms; `rech snapshot` against a stub daemon 123.1 ms → 6.4 ms.
  From PR #192, medians of 15 on a busy machine, a made-up page full of rule
  keywords and without a secret: 10 KB 51.4 ms → 7.7 ms, 1 MB 422 ms →
  81.6 ms. A page with a key in it still starts bun (56.5 ms → 64.9 ms).
- Owner decision, 2026-12-07: where the daemon's HTTP answer is malformed or
  unusual (bad or duplicate Content-Length, odd chunking or
  Transfer-Encoding, Content-Encoding failures, zstd, redirects,
  204/205/304 bodies, deep nesting, bun's fetch error wording, a User-Agent
  or Accept-Encoding that names bun), the binary may word errors its own
  way. Well-formed answers stay byte for byte identical. The ledger records
  this as a `partial` entry, not as `dropped`.
- What goes back to the JavaScript, each with its own ledger entry:
  - on Windows, a `USERPROFILE` or working directory that is not a plain
    drive path, a variable rech reads spelt in other letters, and a `git.cmd`
    found before `git.exe`;
  - `audio`, `read-cookie`, `read-storage`, `read-secret`, `read-headers`,
    `network`, `fill-secret`, `upload`, `drop`, `record` and `paste`,
    wherever the word appears in the arguments;
  - a daemon this machine runs (`listeners.json`, or a profile registry
    with a `127.0.0.1` link): the usual case on the machine with Chrome;
  - https, host names, IPv6 and WebRTC share links;
  - what bun reads before `rechrome.ts` starts: the `.env` files it
    autoloads, `bunfig.toml`, `BUN_` and `NODE_` variables, `package.json`
    and `tsconfig.json` rules, proxy variables, `FORCE_COLOR`;
  - an unusual stdout or stderr: a terminal, non-blocking, read-only, or a
    device. A person typing `rech` in a terminal therefore still gets the
    JavaScript. The native path serves agents and scripts that read through
    pipes;
  - files that are not regular files where either side would read them;
  - a machine without bun (only `--version` is native there);
  - rech's own commands and the help.
- Ledger: `parity/rechrome.toml`, 381 features: 24 verified, 1 ported,
  11 partial, 345 missing (328, all missing, before the first
  slice). Reconciled at `d5fa55c`: the TypeScript that changed since `c4ef27e` was reread, and
  eight entries for the hand-back situations and those for the new
  modules (client daemon, network capture, audit trail, settings API, admin
  access, settings window, share page) were added. The entries on Windows and
  redaction were checked again at `34be790`; the other TypeScript changed
  since `d5fa55c` still has to be reread. The first pass at
  `c4ef27e` read all of the code and ran nothing. The statuses above
  `missing` rest on the parity job of the merged tree, seen passing.

## What to port next

Done in PR #157 for Linux and macOS and in PR #178 for Windows, for another
machine's daemon over plain HTTP: `rech --version`, where `RECHROME_URL`
comes from and how it is parsed (bun's start-up inputs are handed back, not imitated), the session
identity, the client's argument handling, the `rech1_` bearer of an HTTP
link, and browser commands with their messages and downloads.

Next, in this order. The first two widen who gets the native path today;
the rest need the ones before them.

1. **The terminal.** Every interactive use goes back because bun colours
   `console.error` on a terminal. Matching that colouring makes the native
   path reach people, not only agents.
2. **Read-only local state**: the profile registry, `listeners.json`, the
   extension-token readers, so that a daemon on this machine, the usual case
   where Chrome runs, stays native. They read Chrome's files and must stay
   read-only and lock-free.
3. **Redaction in Rust.** The binary decides when no rule can match, by the
   rules' expressions since PR #192, and hands any other text to `redact.ts`
   under bun. What is left is to replace exactly what the 224 rules replace.
   `rs/gen/corpus.json` and `rs/gen/redact-fuzz.ts` are there to compare with.
   Worth less now: only pages where a rule may match still start bun.
4. **https, host names, IPv6**, then WebRTC links through the local bridge.
5. **`rech status`, then the commands that only edit files** under
   `~/.rechrome` (`listener …`, `share …`, `session ls`). They have to write
   those files exactly as the TypeScript does, because the JavaScript daemon
   keeps reading them.

Setup, the daemon itself and WebRTC sharing come after all of this.

## Candidates to stay JavaScript (the owner decides)

- The vendored playwright CLI and its patched playwright-core.
- The Chrome extension, the invite page, the signaling worker.
- Pages that run in someone's browser: the share page (`share-page-ui.ts`,
  `share-page.ts`, `share-client.ts`, bundled into `public/share/app.js`)
  and the settings page in `ui/src` with `admin-client.ts` (in the Tauri
  window and at rechrome.pages.dev/admin). `ui/` counts as TypeScript to
  replace until `projects.toml` sets it aside (`keep_ts` or `ignore`): the
  owner's decision.
- Code that is sent into the browser page or into playwright as text: the
  in-page audio bridge, the snippets of `fill-secret`, `read-*`, `record`,
  `network` and the upload scripts. A Rust binary would carry them as
  strings.
- Help and usage-error text, which yargs writes and translates by locale.
- The WebRTC transport, until a Rust WebRTC stack is shown to interoperate
  with node-datachannel peers and browsers.
- Possibly the secret scanner, if the comparison corpus shows that the
  JavaScript regex behaviour cannot be matched exactly.

## What a port and its tests must never do

From the repo's `CLAUDE.md` and from the code:

- Never quit, kill, restart or relaunch the user's Chrome, not even to reload
  the extension. Never test against the user's real Chrome or its profile:
  use a throwaway browser with its own data directory, and a stub daemon for
  client tests.
- Never write to Chrome's own data. The token readers stay read-only.
- Never bind port 13775 or one of the user's listener ports, and never
  restart, re-register or delete the user's real daemon. Tests use a
  temporary `HOME` and other ports.
- Never read-modify-write the real `~/.rechrome`, `~/.env.local` or a
  project's `.rechrome/.env.local` from a test. A wrong writer loses extension
  tokens and cuts every saved link.
- Never widen what gets killed or moved: stale-port recovery and `profile rm`
  act only on rechrome's own processes and managed folders.
- Never change the inputs of the session key or the `RECH_IDENTITY` default.
- Never put a secret in argv, a log line, a URL query or test output.
- Never weaken the scoped-listener allow-list, the grants or the share
  credential checks.
- Never fall back silently to a headless browser or to another profile.
- Never change the machine's setup from a test: Tailscale routes, Windows Run
  keys or scheduled tasks, global installs, the owner's Cloudflare account.

## Notes for whoever ports it

- The package is assembled by `prepublishOnly` (vendors the playwright CLI,
  builds `.js` twins, checks that every shipped import is in the tarball). The
  pipeline runs it as `js-build`.
- rechrome finds its own files through `import.meta.dir` and restarts itself
  through `process.execPath` and `Bun.main`. The hand-back keeps all of that
  working because it runs the same `rechrome.ts` from the same directory.
- Several paths are defined relative to the JavaScript install directory (the
  legacy `.rech` folder, the watched `.env.local`), and the Windows scheduled
  task embeds the bun binary and the script path. Each needs a decision once
  `serve` is native.
- `profile rm` on Linux moves the folder into the Trash with a plain rename
  and writes no `.trashinfo`; a standard trash library would behave
  differently.
