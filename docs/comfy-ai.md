# Comfy-AI

snomiao/Comfy-AI 1.5.0 (PR #8), read at `0820c16`.

comfy-ai drives ComfyUI browser tabs from the command line. A daemon
(`comfy-ai serve`) connects browser tabs over WebSockets, and the client
commands pair with a tab and talk to it through the daemon, using wire
protocol v1.

## State

- **Native on Linux, macOS and Windows:** `pair`, `list`, `send`, `eval`,
  `kill`, `logout`, `tail`, `attach` and bare `comfy-ai`; `--help`, the word
  `help`, `--version` and yargs's usage errors. The pairing state file is
  kept as the TypeScript keeps it.
- **Still JavaScript:** the daemon (`serve`), and on Windows every command
  run at a terminal (the proof has no terminal there).
- **`upgrade`:** the binary hands a plain `upgrade` line to `updates.mjs`
  itself, with node or bun, as the TypeScript does.
- **Proof:** 731 parity cases, with the TypeScript daemon as the
  stand-in, a scripted browser tab on its `/spa` side, and the frames each
  side sends compared.
  - Linux and macOS: 606 answered by the binary, 125 handed back.
  - Windows: 551 answered, 121 handed back, 59 skipped with reasons (49
    of them need a terminal).
  - CI's parity job passed on all three in the 1.5.0 release run, and the
    install checks passed on all six platforms.
  - On Linux and macOS the whole file runs again on a terminal.
  - The help texts are recorded from `dist/cli.js` into `rs/src/help.rs`,
    and the proof fails when they drift.
- **Speed:** `comfy-ai --help` takes 2.9 ms natively and 118 ms through
  `bun dist/cli.js` (Linux x64, a directory without project files).
- **Independent verifier (first port):** it added 136 cases and found 12
  differences (deep nesting, number formatting, eval exit codes, message
  size, `pair` after a claim). Each was repaired or handed back.
- **Ledger:** 26 features: 13 verified, 7 partial, 6 missing (before this
  round 23: 7 verified, 6 partial, 10 missing).

## What goes back to the JavaScript

- **The daemon,** `serve`.
- **The built-in daemon address before pairing.** No test may connect where
  a real daemon may run.
- **Connections the port does not make:** https and wss (the crate has no
  TLS), daemons other than localhost or 127.x, and proxy variables.
- **Anything that changes what bun prints:** `.env*` and config files bun
  warns about, `BUN_*` and `NODE_*` variables, `NO_COLOR` together with
  `FORCE_COLOR`, and a terminal on Windows.
- **yargs's less common spellings:** options other than the commands' own,
  `--`, values that start with a dash.
- **Help laid out differently:** a terminal narrower than 80 columns,
  `YARGS_DISABLE_WRAP`, a long or non-ASCII `COMFY_AI_DAEMON` in `list
  --help`, translations beside an installed `dist/cli.js`.
- **After a read-only request, answers no comfy-ai daemon gives.**

## For the owner

- `eval` through a pipe: bun loses output that is unwritten at
  `process.exit` (65,536 to 196,608 of 3,000,000 bytes arrived). The binary
  delivers all of it.
- `tail` and `attach`: an event whose payload is missing or null makes the
  TypeScript print bun's TypeError report and go on. The binary stops there
  with its own message. A closed stdout makes bun print an EPIPE report once;
  the binary carries on silently.
- The binary prints a message of its own (`…; run the command with
  COMFY_AI_NO_NATIVE=1`), reachable only after a request that cannot be taken
  back. Bless it or have it removed.
- Fixed in this round: the binary used to send `upgrade --help`, `upgrade x`
  and `UPGRADE` to `updates.mjs`, which answered with its own usage text.
  They now get yargs's answers, as from the TypeScript.
- `comfy-ai upgrade --check` asks the npm registry even with
  `COMFY_AI_UPDATES=off`, which only switches off the background check.
- With pnpm, on a machine with node and no bun, the first run after an
  install says `comfy-ai needs bun`, whatever the command. pnpm's command
  script sets `NODE_PATH`, and the binary hands back every run with a
  `NODE_*` variable. Later runs start the binary directly and answer.
- The daemon accepts `/spa` connections from any origin, and any `/ctl`
  client, with or without a token, may drive any session. The state file
  holds the token in clear text, with mode 0644 under the default umask.
