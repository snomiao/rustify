# Rustify status

| Project | Port | `bun i -g` gives | Next step |
|---|---|---|---|
| agent-yes | 1 verified, 8 ported, 125 partial, 201 missing of 335 | JavaScript | reconcile the parity ledger |
| slack-hub | 6 verified, 0 ported, 14 partial, 132 missing of 152 | JavaScript | port the missing features |
| rechrome | 0 verified, 0 ported, 0 partial, 328 missing of 328 | JavaScript | reconcile the parity ledger |
| otoji | started, not measured | JavaScript | write the parity ledger |
| codehost | 7 verified, 0 ported, 15 partial, 178 missing of 200 | JavaScript | port the missing features |
| fbi-proxy | started, not measured | JavaScript | write the parity ledger |
| onenote-cli | 6 verified, 0 ported, 3 partial, 49 missing of 58 | JavaScript | port the missing features |
| dotenvdotenc | 22 verified, 0 ported, 1 partial, 13 missing of 36 | JavaScript | port the missing features |
| qqdocs | 20 verified, 1 ported, 2 partial, 28 missing of 51 | JavaScript | port the missing features |
| winrpc | 4 verified, 0 ported, 6 partial, 35 missing of 45 | nothing (not on npm) | port the missing features |
| chatwork-cli | not started | nothing (not on npm) | write the parity ledger |
| genvx | 18 verified, 1 ported, 4 partial, 4 missing of 27 | JavaScript | port the missing features |
| rustdesk.skill | 23 verified, 0 ported, 5 partial, 2 missing of 30 | nothing (not on npm) | port the missing features |
| wtx | 0 verified, 0 ported, 0 partial, 29 missing of 29 | JavaScript | port the missing features |
| gchat-cli | 12 verified, 1 ported, 1 partial, 2 missing of 16 | JavaScript | port the missing features |
| Comfy-AI | 7 verified, 0 ported, 6 partial, 10 missing of 23 | JavaScript | port the missing features |
| bunto | 3 verified, 0 ported, 3 partial, 13 missing of 19 | JavaScript | port the missing features |
| snocommit | 10 verified, 1 ported, 0 partial, 10 missing of 21 | JavaScript | port the missing features |

## agent-yes

**Checkout**

- `info` `/code/snomiao/agent-yes/tree/main` on `fix/resume-by-session-id` at `fbbd727`
- `warn` 17 uncommitted change(s) — someone is working here; use a separate worktree

**Code**

- `info` TypeScript/JS to replace: 44,153 lines in 145 files; its tests: 43,746 lines, about 3,218 cases
- `info` Rust: 30,920 lines in 62 files, 519 tests
- `info` by file name, 122 of 145 TypeScript modules have no Rust module of the same name (38,659 lines). A rough signal only: Rust code is often organised differently. Largest: `ts/subcommands.ts` (8,342), `ts/serve.ts` (5,484), `ts/index.ts` (1,601), `ts/todoStore.ts` (896), `ts/todoCli.ts` (856), `ts/notifyDaemon.ts` (773), `ts/terminal/browser.ts` (745), `ts/channels.ts` (740)

**Parity ledger**

- `info` 335 features: 1 verified, 8 ported but unproven, 125 partial, 201 missing, 0 dropped
- `warn` `--stream (Claude stream-json session runner)`: ts path `ts/stream/runner.ts` does not exist
- `warn` `--stream (Claude stream-json session runner)`: ts path `ts/stream/launch.ts` does not exist
- `warn` `stream mode chosen automatically for claude --output-format stream-json`: ts path `ts/stream/launch.ts` does not exist
- `warn` `stream mode chosen automatically for claude --output-format stream-json`: ts path `ts/stream/launch.ts` does not exist
- `warn` `stream mode: Claude event parsing and transcript output`: ts path `ts/stream/claude.ts` does not exist
- `warn` `stream mode: Claude event parsing and transcript output`: ts path `ts/stream/transcript.ts` does not exist
- `warn` `stream mode: Claude event parsing and transcript output`: ts path `ts/stream/output.ts` does not exist
- `warn` `stream mode: stdin forwarding`: ts path `ts/stream/input.ts` does not exist
- `warn` `stream mode: stdin forwarding`: ts path `ts/stream/jsonInput.ts` does not exist
- `warn` `stream mode with --detach`: ts path `ts/stream/detach.ts` does not exist
- `warn` `stream session state, cost and send (read by ay ls / status / send)`: ts path `ts/stream/state.ts` does not exist
- `warn` `stream session state, cost and send (read by ay ls / status / send)`: ts path `ts/stream/cost.ts` does not exist
- `warn` `stream session state, cost and send (read by ay ls / status / send)`: ts path `ts/stream/send.ts` does not exist
- `warn` `ConPTY mode filter (Windows, DECSET 9001)`: ts path `ts/conptyModeFilter.ts` does not exist
- `warn` `ConPTY mode filter (Windows, DECSET 9001)`: rs path `rs/src/conpty_mode_filter.rs` does not exist
- `warn` `state files written only by TypeScript subcommands and daemons`: ts path `ts/schedules.ts` does not exist
- `warn` `variables read only by TS subcommands`: ts path `ts/schedules.ts` does not exist
- `warn` `send --interrupt`: ts path `ts/interruptSend.ts` does not exist
- `warn` `cron <cron> <target> <message> (add a reminder)`: ts path `ts/schedulesCli.ts` does not exist
- `warn` `cron <cron> <target> <message> (add a reminder)`: ts path `ts/schedules.ts` does not exist
- `warn` `cron ls`: ts path `ts/schedulesCli.ts` does not exist
- `warn` `cron ls`: ts path `ts/schedulesCli.ts` does not exist
- `warn` `cron rm`: ts path `ts/schedulesCli.ts` does not exist
- `warn` `schedules ls`: ts path `ts/schedulesCli.ts` does not exist
- `warn` `scheduler daemon loop (schedules daemon run)`: ts path `ts/schedulesCli.ts` does not exist
- `warn` `scheduler daemon loop (schedules daemon run)`: ts path `ts/schedules.ts` does not exist
- `warn` `scheduler daemon loop (schedules daemon run)`: ts path `ts/schedulesCli.ts` does not exist
- `warn` `schedules daemon install`: ts path `ts/schedulesCli.ts` does not exist
- `warn` `schedules daemon install`: ts path `ts/schedules.ts` does not exist
- `warn` `schedules daemon status`: ts path `ts/schedulesCli.ts` does not exist
- `warn` `schedule store, run state and run log files`: ts path `ts/schedules.ts` does not exist
- `warn` `schedule store, run state and run log files`: ts path `ts/schedules.ts` does not exist
- `warn` `schedule store, run state and run log files`: ts path `ts/schedules.ts` does not exist
- `warn` `schedule store, run state and run log files`: ts path `ts/schedules.ts` does not exist
- `todo` 40 file(s) of the TypeScript changed since the ledger was reconciled at `30116f1`: `ts/JsonlStore.ts`, `ts/cli.ts`, `ts/composerGuard.ts`, `ts/conptyModeFilter.ts`, `ts/core/context.ts`, `ts/core/messaging.ts`, `ts/cwdConflictWarn.ts`, `ts/globalPidIndex.ts`, `ts/identity.ts`, `ts/index.ts`
- `todo` 326 feature(s) not fully ported

**Delivery**

- `info` crate `agent-yes` 1.303.1 builds: `agent-yes`, `ayrs`, `ay-spawn-hidden`
- `todo` no workflow uses the shared build pipeline (`snomiao/rustify/.github/workflows/rust-npm-build.yml`)
- `todo` `package.json` has no `rustify.bins` (which npm command runs which cargo bin)
- `info` crate `agent-yes` is not on crates.io (the name is free)
- `info` npm has `agent-yes` 1.308.7
- `warn` the newest release tag in this checkout is `v1.303.1-beta.794.1` — it is behind npm; fetch before trusting the code counts
- `info` Cargo.toml says 1.303.1 and package.json says 1.303.1; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g agent-yes` installs JavaScript, not the Rust binary (`agent-yes` → `dist/agent-yes.js`, `amp-yes` → `dist/amp-yes.js`, `auggie-yes` → `dist/auggie-yes.js`, … (21 commands))

## slack-hub

**Checkout**

- `info` `/code/snomiao/slack-hub/tree/main` on `main` at `e315b19`

**Code**

- `info` TypeScript/JS to replace: 20,388 lines in 41 files; its tests: 22,360 lines, about 1,440 cases
- `info` Rust: 826 lines in 2 files, 0 tests
- `info` `worker` stays TypeScript: Cloudflare Worker; undecided whether it moves to Rust
- `info` by file name, 40 of 41 TypeScript modules have no Rust module of the same name (19,031 lines). A rough signal only: Rust code is often organised differently. Largest: `ts/cli.ts` (8,919), `ts/stream.ts` (1,095), `ts/ask.ts` (870), `ts/auth.ts` (849), `ts/slack-app.ts` (572), `ts/todo.ts` (565), `ts/sentlog.ts` (494), `ts/format.ts` (480)

**Parity ledger**

- `info` 152 features: 6 verified, 0 ported but unproven, 14 partial, 132 missing, 0 dropped
- `warn` `news`: rs path `rs/src/news.rs` does not exist
- `warn` `news`: rs path `rs/src/msgfmt.rs` does not exist
- `warn` `news`: rs path `rs/src/cli.rs` does not exist
- `warn` `search <query>`: rs path `rs/src/search.rs` does not exist
- `warn` `search <query>`: rs path `rs/src/msgfmt.rs` does not exist
- `warn` `search <query>`: rs path `rs/src/config.rs` does not exist
- `warn` `search <query>`: rs path `rs/src/api.rs` does not exist
- `warn` `search --json`: rs path `rs/src/search.rs` does not exist
- `warn` `search --json`: rs path `rs/src/js.rs` does not exist
- `warn` `search: bot token falls back to a user-token profile of the same workspace`: rs path `rs/src/search.rs` does not exist
- `warn` `search: bot token falls back to a user-token profile of the same workspace`: rs path `rs/src/config.rs` does not exist
- `warn` `message line format (timestamps, author, multi-line text)`: rs path `rs/src/msgfmt.rs` does not exist
- `warn` `reactions, files and forwarded messages in read output`: rs path `rs/src/msgfmt.rs` does not exist
- `warn` `<@U…> mentions shown as @name`: rs path `rs/src/msgfmt.rs` does not exist
- `warn` `<!date^…> markup shown as a date`: rs path `rs/src/msgfmt.rs` does not exist
- `warn` `line breaks restored in messages Slack stored flattened`: rs path `rs/src/newlines.rs` does not exist
- `warn` `token resolution order`: rs path `rs/src/config.rs` does not exist
- `warn` `dotenv files`: rs path `rs/src/config.rs` does not exist
- `warn` `-w / --workspace`: rs path `rs/src/search.rs` does not exist
- `warn` `-w / --workspace`: rs path `rs/src/config.rs` does not exist
- `warn` `profiles.json (several workspaces; one cookie shared per identity; mode 0600)`: rs path `rs/src/config.rs` does not exist
- `warn` `desktop session tokens (xoxc-) with the xoxd cookie`: rs path `rs/src/api.rs` does not exist
- `warn` `desktop session tokens (xoxc-) with the xoxd cookie`: rs path `rs/src/config.rs` does not exist
- `warn` `SLACK_API_BASE`: rs path `rs/src/api.rs` does not exist
- `warn` `rate-limit waiting (HTTP 429 / ratelimited; SLACK_RATELIMIT_WAIT_SEC)`: rs path `rs/src/api.rs` does not exist
- `warn` `error messages and exit codes`: rs path `rs/src/api.rs` does not exist
- `warn` `error messages and exit codes`: rs path `rs/src/search.rs` does not exist
- `warn` `complete output on a pipe; exit 141 when the reader goes away`: rs path `rs/src/out.rs` does not exist
- `warn` `lookup cache (~/.config/slack-cli/cache.json; --no-cache on todo / mytodo)`: rs path `rs/src/cache.rs` does not exist
- `warn` `legacy slack-term names still read (SLACK_TERM_* variables, .slack-term/ and slack-term config dirs)`: rs path `rs/src/config.rs` does not exist
- `ok  ` ledger is current (reconciled at `e315b19`, no TypeScript changed since)
- `todo` 146 feature(s) not fully ported

**Delivery**

- `info` crate `slack-cli` 0.2.0 builds: `slack`
- `todo` crate is named `slack-cli`; it should be `slack-hub`
- `warn` `publishConfig.bin` differs from `bin`, and npm does not apply it when publishing: the published command is what `bin` names. The hand-back must go there too
- `todo` no workflow uses the shared build pipeline (`snomiao/rustify/.github/workflows/rust-npm-build.yml`)
- `todo` `package.json` has no `rustify.bins` (which npm command runs which cargo bin)
- `info` crate `slack-hub` is not on crates.io (the name is free)
- `info` npm has `slack-hub` 1.57.1
- `info` Cargo.toml says 0.2.0 and package.json says 1.8.0; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g slack-hub` installs JavaScript, not the Rust binary (`slack` → `ts/cli.ts`)

## rechrome

**Checkout**

- `info` `/code/snomiao/rechrome/tree/main` on `feat/share-allow-eval` at `fbe91bf`

**Code**

- `info` TypeScript/JS to replace: 10,694 lines in 18 files; its tests: 6,233 lines, about 429 cases
- `info` Rust: 0 lines in 0 files, 0 tests
- `info` `extension` stays TypeScript: browser extension; runs in Chrome
- `info` `functions` stays TypeScript: hosted functions; undecided
- `info` `signal` stays TypeScript: signaling worker; undecided

**Parity ledger**

- `info` 328 features: 0 verified, 0 ported but unproven, 0 partial, 328 missing, 0 dropped
- `warn` `rech fill-secret | read-secret | read-storage | read-cookie | read-headers | upload | audio --help / -h (fixed usage texts)`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio: usage text, one JSON result line, or one fixed failure line with exit 1`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio: usage text, one JSON result line, or one fixed failure line with exit 1`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio: usage text, one JSON result line, or one fixed failure line with exit 1`: ts path `audio-bridge-client.ts` does not exist
- `warn` `audio argument grammar and the path-free wire form`: ts path `audio-bridge.ts` does not exist
- `warn` `audio argument grammar and the path-free wire form`: ts path `audio-bridge.ts` does not exist
- `warn` `audio argument grammar and the path-free wire form`: ts path `audio-bridge.ts` does not exist
- `warn` `audio argument grammar and the path-free wire form`: ts path `audio-bridge.ts` does not exist
- `warn` `audio argument grammar and the path-free wire form`: ts path `audio-bridge.ts` does not exist
- `warn` `audio argument grammar and the path-free wire form`: ts path `audio-bridge.ts` does not exist
- `warn` `audio argument grammar and the path-free wire form`: ts path `audio-bridge-client.ts` does not exist
- `warn` `audio argument grammar and the path-free wire form`: ts path `audio-bridge-server.ts` does not exist
- `warn` `rech audio install <url> [--capture] [--max-seconds 1..60]`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio install <url> [--capture] [--max-seconds 1..60]`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio install <url> [--capture] [--max-seconds 1..60]`: ts path `audio-bridge-server.ts` does not exist
- `warn` `rech audio install <url> [--capture] [--max-seconds 1..60]`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `audio install URL rule: https, or http on exact loopback`: ts path `audio-bridge.ts` does not exist
- `warn` `audio install URL rule: https, or http on exact loopback`: ts path `audio-bridge.ts` does not exist
- `warn` `audio install URL rule: https, or http on exact loopback`: ts path `audio-bridge.ts` does not exist
- `warn` `audio install URL rule: https, or http on exact loopback`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio status`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio status`: ts path `audio-bridge-server.ts` does not exist
- `warn` `rech audio status`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio status`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio status`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `audio status fields and the 14 `unsupported` codes`: ts path `audio-bridge.ts` does not exist
- `warn` `audio status fields and the 14 `unsupported` codes`: ts path `audio-bridge.ts` does not exist
- `warn` `audio status fields and the 14 `unsupported` codes`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `audio status fields and the 14 `unsupported` codes`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `audio status fields and the 14 `unsupported` codes`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `rech audio feed <wav-file>`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio feed <wav-file>`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio feed <wav-file>`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio feed <wav-file>`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio feed <wav-file>`: ts path `audio-bridge-server.ts` does not exist
- `warn` `rech audio feed <wav-file>`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `PCM WAV admission (client and daemon)`: ts path `audio-bridge.ts` does not exist
- `warn` `PCM WAV admission (client and daemon)`: ts path `audio-bridge.ts` does not exist
- `warn` `PCM WAV admission (client and daemon)`: ts path `audio-bridge.ts` does not exist
- `warn` `PCM WAV admission (client and daemon)`: ts path `audio-bridge-client.ts` does not exist
- `warn` `PCM WAV admission (client and daemon)`: ts path `audio-bridge-server.ts` does not exist
- `warn` `PCM WAV admission (client and daemon)`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio capture start`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio capture start`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio capture start`: ts path `audio-bridge-server.ts` does not exist
- `warn` `rech audio capture start`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `rech audio drain --dir <client-dir>`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio drain --dir <client-dir>`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio drain --dir <client-dir>`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio drain --dir <client-dir>`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio drain --dir <client-dir>`: ts path `audio-bridge-server.ts` does not exist
- `warn` `rech audio drain --dir <client-dir>`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `rech audio drain --dir <client-dir>`: ts path `audio-bridge-files.ts` does not exist
- `warn` `rech audio stop [--dir <client-dir>]`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio stop [--dir <client-dir>]`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio stop [--dir <client-dir>]`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio stop [--dir <client-dir>]`: ts path `audio-bridge-client.ts` does not exist
- `warn` `rech audio stop [--dir <client-dir>]`: ts path `audio-bridge-server.ts` does not exist
- `warn` `rech audio stop [--dir <client-dir>]`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `rech audio stop [--dir <client-dir>]`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `captured audio files: <dir>/<bridge id>/s-<n>.webm, manifest.json, .write-lock`: ts path `audio-bridge-files.ts` does not exist
- `warn` `captured audio files: <dir>/<bridge id>/s-<n>.webm, manifest.json, .write-lock`: ts path `audio-bridge-files.ts` does not exist
- `warn` `captured audio files: <dir>/<bridge id>/s-<n>.webm, manifest.json, .write-lock`: ts path `audio-bridge-files.ts` does not exist
- `warn` `captured audio files: <dir>/<bridge id>/s-<n>.webm, manifest.json, .write-lock`: ts path `audio-bridge-files.ts` does not exist
- `warn` `captured audio files: <dir>/<bridge id>/s-<n>.webm, manifest.json, .write-lock`: ts path `audio-bridge-files.ts` does not exist
- `warn` `captured audio files: <dir>/<bridge id>/s-<n>.webm, manifest.json, .write-lock`: ts path `audio-bridge-files.ts` does not exist
- `warn` `saving captured audio is retryable: receipt digest, sequence check, partial-write recovery, single writer`: ts path `audio-bridge-files.ts` does not exist
- `warn` `saving captured audio is retryable: receipt digest, sequence check, partial-write recovery, single writer`: ts path `audio-bridge-files.ts` does not exist
- `warn` `saving captured audio is retryable: receipt digest, sequence check, partial-write recovery, single writer`: ts path `audio-bridge-files.ts` does not exist
- `warn` `saving captured audio is retryable: receipt digest, sequence check, partial-write recovery, single writer`: ts path `audio-bridge-files.ts` does not exist
- `warn` `saving captured audio is retryable: receipt digest, sequence check, partial-write recovery, single writer`: ts path `audio-bridge-files.ts` does not exist
- `warn` `saving captured audio is retryable: receipt digest, sequence check, partial-write recovery, single writer`: ts path `audio-bridge-files.ts` does not exist
- `warn` `saving captured audio is retryable: receipt digest, sequence check, partial-write recovery, single writer`: ts path `audio-bridge-files.ts` does not exist
- `warn` `audio privacy rule: no path, URL, audio byte or page text in arguments, logs, stdout or error messages`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio privacy rule: no path, URL, audio byte or page text in arguments, logs, stdout or error messages`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio privacy rule: no path, URL, audio byte or page text in arguments, logs, stdout or error messages`: ts path `audio-bridge-client.ts` does not exist
- `warn` `audio privacy rule: no path, URL, audio byte or page text in arguments, logs, stdout or error messages`: ts path `audio-bridge-client.ts` does not exist
- `warn` `audio privacy rule: no path, URL, audio byte or page text in arguments, logs, stdout or error messages`: ts path `audio-bridge.ts` does not exist
- `warn` `audio privacy rule: no path, URL, audio byte or page text in arguments, logs, stdout or error messages`: ts path `audio-bridge.ts` does not exist
- `warn` `audio on the wire: `upload` in the /run body, `audioOut` in the reply, and the wire-only `audio ack <receipt>``: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the wire: `upload` in the /run body, `audioOut` in the reply, and the wire-only `audio ack <receipt>``: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the wire: `upload` in the /run body, `audioOut` in the reply, and the wire-only `audio ack <receipt>``: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the wire: `upload` in the /run body, `audioOut` in the reply, and the wire-only `audio ack <receipt>``: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the wire: `upload` in the /run body, `audioOut` in the reply, and the wire-only `audio ack <receipt>``: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the wire: `upload` in the /run body, `audioOut` in the reply, and the wire-only `audio ack <receipt>``: ts path `audio-bridge-client.ts` does not exist
- `warn` `audio on the wire: `upload` in the /run body, `audioOut` in the reply, and the wire-only `audio ack <receipt>``: ts path `audio-bridge-client.ts` does not exist
- `warn` `audio on the wire: `upload` in the /run body, `audioOut` in the reply, and the wire-only `audio ack <receipt>``: ts path `audio-bridge-client.ts` does not exist
- `warn` `audio on the daemon: one bridge per session, generation and origin fencing, retirement, 8 sessions, serialized requests`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the daemon: one bridge per session, generation and origin fencing, retirement, 8 sessions, serialized requests`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the daemon: one bridge per session, generation and origin fencing, retirement, 8 sessions, serialized requests`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the daemon: one bridge per session, generation and origin fencing, retirement, 8 sessions, serialized requests`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the daemon: one bridge per session, generation and origin fencing, retirement, 8 sessions, serialized requests`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the daemon: one bridge per session, generation and origin fencing, retirement, 8 sessions, serialized requests`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio on the daemon: one bridge per session, generation and origin fencing, retirement, 8 sessions, serialized requests`: ts path `docs/audio-duplex.md` does not exist
- `warn` `drained audio is kept on the daemon until the client acknowledges its receipt`: ts path `audio-bridge-server.ts` does not exist
- `warn` `drained audio is kept on the daemon until the client acknowledges its receipt`: ts path `audio-bridge-server.ts` does not exist
- `warn` `drained audio is kept on the daemon until the client acknowledges its receipt`: ts path `audio-bridge-server.ts` does not exist
- `warn` `bounded browser results: how the daemon reads what the page returned`: ts path `audio-bridge.ts` does not exist
- `warn` `bounded browser results: how the daemon reads what the page returned`: ts path `audio-bridge.ts` does not exist
- `warn` `bounded browser results: how the daemon reads what the page returned`: ts path `audio-bridge.ts` does not exist
- `warn` `bounded browser results: how the daemon reads what the page returned`: ts path `audio-bridge.ts` does not exist
- `warn` `bounded browser results: how the daemon reads what the page returned`: ts path `audio-bridge.ts` does not exist
- `warn` `bounded browser results: how the daemon reads what the page returned`: ts path `audio-bridge-server.ts` does not exist
- `warn` `bounded browser results: how the daemon reads what the page returned`: ts path `audio-bridge-files.ts` does not exist
- `warn` `the two fixed run-code programs the daemon sends to the browser for audio (install, action)`: ts path `audio-bridge.ts` does not exist
- `warn` `the two fixed run-code programs the daemon sends to the browser for audio (install, action)`: ts path `audio-bridge.ts` does not exist
- `warn` `the two fixed run-code programs the daemon sends to the browser for audio (install, action)`: ts path `audio-bridge.ts` does not exist
- `warn` `the two fixed run-code programs the daemon sends to the browser for audio (install, action)`: ts path `audio-bridge-server.ts` does not exist
- `warn` `the two fixed run-code programs the daemon sends to the browser for audio (install, action)`: ts path `audio-bridge-server.ts` does not exist
- `warn` `rech audio stream --source <id> --destination <id> [--rate 16000|48000] [--channels 1|2] [--max-seconds 1..300]`: ts path `audio-stream-client.ts` does not exist
- `warn` `rech audio stream --source <id> --destination <id> [--rate 16000|48000] [--channels 1|2] [--max-seconds 1..300]`: ts path `audio-stream-client.ts` does not exist
- `warn` `rech audio stream --source <id> --destination <id> [--rate 16000|48000] [--channels 1|2] [--max-seconds 1..300]`: ts path `audio-stream.ts` does not exist
- `warn` `rech audio stream --source <id> --destination <id> [--rate 16000|48000] [--channels 1|2] [--max-seconds 1..300]`: ts path `audio-bridge.ts` does not exist
- `warn` `audio stream stdin/stdout contract (raw s16le frames, one stderr line, exit codes)`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream stdin/stdout contract (raw s16le frames, one stderr line, exit codes)`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream stdin/stdout contract (raw s16le frames, one stderr line, exit codes)`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream stdin/stdout contract (raw s16le frames, one stderr line, exit codes)`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream stdin/stdout contract (raw s16le frames, one stderr line, exit codes)`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream stdin/stdout contract (raw s16le frames, one stderr line, exit codes)`: ts path `docs/audio-duplex.md` does not exist
- `warn` `rech audio stream ticket --source <id> --destination <id> [--client-origin <origin>] --ticket-file <path>`: ts path `audio-stream-client.ts` does not exist
- `warn` `rech audio stream ticket --source <id> --destination <id> [--client-origin <origin>] --ticket-file <path>`: ts path `audio-stream-client.ts` does not exist
- `warn` `rech audio stream ticket --source <id> --destination <id> [--client-origin <origin>] --ticket-file <path>`: ts path `audio-stream-client.ts` does not exist
- `warn` `rech audio stream ticket --source <id> --destination <id> [--client-origin <origin>] --ticket-file <path>`: ts path `audio-stream-client.ts` does not exist
- `warn` `rech audio stream ticket --source <id> --destination <id> [--client-origin <origin>] --ticket-file <path>`: ts path `audio-stream.ts` does not exist
- `warn` `rech audio stream ticket --source <id> --destination <id> [--client-origin <origin>] --ticket-file <path>`: ts path `audio-bridge.ts` does not exist
- `warn` `rech audio stream ticket --source <id> --destination <id> [--client-origin <origin>] --ticket-file <path>`: ts path `docs/audio-duplex.md` does not exist
- `warn` `rech audio stream stop`: ts path `audio-stream-client.ts` does not exist
- `warn` `rech audio stream stop`: ts path `audio-bridge-server.ts` does not exist
- `warn` `rech audio stream stop`: ts path `audio-bridge.ts` does not exist
- `warn` `audio stream options and the `audio stream open` wire command (checked on the client and again on the daemon)`: ts path `audio-stream.ts` does not exist
- `warn` `audio stream options and the `audio stream open` wire command (checked on the client and again on the daemon)`: ts path `audio-stream.ts` does not exist
- `warn` `audio stream options and the `audio stream open` wire command (checked on the client and again on the daemon)`: ts path `audio-stream.ts` does not exist
- `warn` `audio stream options and the `audio stream open` wire command (checked on the client and again on the daemon)`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream options and the `audio stream open` wire command (checked on the client and again on the daemon)`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio stream ticket JSON (version 1) and the `audioStream` field of the /run reply`: ts path `audio-stream.ts` does not exist
- `warn` `audio stream ticket JSON (version 1) and the `audioStream` field of the /run reply`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream ticket JSON (version 1) and the `audioStream` field of the /run reply`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio stream ticket JSON (version 1) and the `audioStream` field of the /run reply`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream ticket JSON (version 1) and the `audioStream` field of the /run reply`: ts path `docs/audio-duplex.md` does not exist
- `warn` `audio stream client on the socket (connectPcmStream): hello, credit, ordered output acknowledgement, end reasons`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream client on the socket (connectPcmStream): hello, credit, ordered output acknowledgement, end reasons`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream client on the socket (connectPcmStream): hello, credit, ordered output acknowledgement, end reasons`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream client on the socket (connectPcmStream): hello, credit, ordered output acknowledgement, end reasons`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream client on the socket (connectPcmStream): hello, credit, ordered output acknowledgement, end reasons`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream client on the socket (connectPcmStream): hello, credit, ordered output acknowledgement, end reasons`: ts path `audio-stream-client.ts` does not exist
- `warn` `audio stream on the daemon: `audio stream open` and `audio stream stop` on /run, admitted against the bridge's state`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio stream on the daemon: `audio stream open` and `audio stream stop` on /run, admitted against the bridge's state`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio stream on the daemon: `audio stream open` and `audio stream stop` on /run, admitted against the bridge's state`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio stream on the daemon: `audio stream open` and `audio stream stop` on /run, admitted against the bridge's state`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio stream on the daemon: `audio stream open` and `audio stream stop` on /run, admitted against the bridge's state`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio stream on the daemon: `audio stream open` and `audio stream stop` on /run, admitted against the bridge's state`: ts path `audio-bridge-server.ts` does not exist
- `warn` `audio stream on the daemon: `audio stream open` and `audio stream stop` on /run, admitted against the bridge's state`: ts path `audio-stream.ts` does not exist
- `warn` `audio stream gateway (a loopback server per stream: one-use capability, time limits, stop reasons)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream gateway (a loopback server per stream: one-use capability, time limits, stop reasons)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream gateway (a loopback server per stream: one-use capability, time limits, stop reasons)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream gateway (a loopback server per stream: one-use capability, time limits, stop reasons)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream gateway (a loopback server per stream: one-use capability, time limits, stop reasons)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream WebSocket endpoint ws://127.0.0.1:<port>/stream (PCM duplex v1, what a client program speaks)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream WebSocket endpoint ws://127.0.0.1:<port>/stream (PCM duplex v1, what a client program speaks)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream WebSocket endpoint ws://127.0.0.1:<port>/stream (PCM duplex v1, what a client program speaks)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream WebSocket endpoint ws://127.0.0.1:<port>/stream (PCM duplex v1, what a client program speaks)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream WebSocket endpoint ws://127.0.0.1:<port>/stream (PCM duplex v1, what a client program speaks)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream WebSocket endpoint ws://127.0.0.1:<port>/stream (PCM duplex v1, what a client program speaks)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream WebSocket endpoint ws://127.0.0.1:<port>/stream (PCM duplex v1, what a client program speaks)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream WebSocket endpoint ws://127.0.0.1:<port>/stream (PCM duplex v1, what a client program speaks)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream WebSocket endpoint ws://127.0.0.1:<port>/stream (PCM duplex v1, what a client program speaks)`: ts path `docs/audio-duplex.md` does not exist
- `warn` `audio stream relay routes on the gateway (/start, /input, /ack, /ended, /output, /close, with the relay key)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream relay routes on the gateway (/start, /input, /ack, /ended, /output, /close, with the relay key)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream relay routes on the gateway (/start, /input, /ack, /ended, /output, /close, with the relay key)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream relay routes on the gateway (/start, /input, /ack, /ended, /output, /close, with the relay key)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream relay routes on the gateway (/start, /input, /ack, /ended, /output, /close, with the relay key)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream relay routes on the gateway (/start, /input, /ack, /ended, /output, /close, with the relay key)`: ts path `audio-stream-server.ts` does not exist
- `warn` `audio stream relay routes on the gateway (/start, /input, /ack, /ended, /output, /close, with the relay key)`: ts path `audio-stream-server.ts` does not exist
- `warn` `page relay for audio stream (generated JavaScript, run in the session through run-code)`: ts path `audio-stream-server.ts` does not exist
- `warn` `page relay for audio stream (generated JavaScript, run in the session through run-code)`: ts path `audio-bridge-server.ts` does not exist
- `warn` `stop confirmation after a stream decides whether the bridge may be installed again`: ts path `audio-stream-server.ts` does not exist
- `warn` `stop confirmation after a stream decides whether the bridge may be installed again`: ts path `audio-bridge-server.ts` does not exist
- `warn` `stop confirmation after a stream decides whether the bridge may be installed again`: ts path `audio-bridge-server.ts` does not exist
- `warn` `in-page audio bridge: `window.__rechAudioBridge`, generation id, origin pin, limits`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `in-page audio bridge: `window.__rechAudioBridge`, generation id, origin pin, limits`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `in-page audio bridge: `window.__rechAudioBridge`, generation id, origin pin, limits`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `in-page audio bridge: `window.__rechAudioBridge`, generation id, origin pin, limits`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `in-page audio bridge: `window.__rechAudioBridge`, generation id, origin pin, limits`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `in-page audio bridge: `window.__rechAudioBridge`, generation id, origin pin, limits`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `in-page audio bridge: `window.__rechAudioBridge`, generation id, origin pin, limits`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `in-page audio bridge: `window.__rechAudioBridge`, generation id, origin pin, limits`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `in-page audio bridge: `window.__rechAudioBridge`, generation id, origin pin, limits`: ts path `audio-bridge.ts` does not exist
- `warn` `virtual microphone: getUserMedia answered with the bridge's own audio track, never the physical microphone`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `virtual microphone: getUserMedia answered with the bridge's own audio track, never the physical microphone`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `virtual microphone: getUserMedia answered with the bridge's own audio track, never the physical microphone`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `virtual microphone: getUserMedia answered with the bridge's own audio track, never the physical microphone`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: Web Audio connections to the speakers are redirected to a capture sink`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: Web Audio connections to the speakers are redirected to a capture sink`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: Web Audio connections to the speakers are redirected to a capture sink`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: audio and video elements are held muted and play() is routed through the capture graph; DRM media refused`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: audio and video elements are held muted and play() is routed through the capture graph; DRM media refused`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: audio and video elements are held muted and play() is routed through the capture graph; DRM media refused`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: audio and video elements are held muted and play() is routed through the capture graph; DRM media refused`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: audio and video elements are held muted and play() is routed through the capture graph; DRM media refused`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: audio and video elements are held muted and play() is routed through the capture graph; DRM media refused`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `silent output: audio and video elements are held muted and play() is routed through the capture graph; DRM media refused`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `capture inside the page: WebM/Opus recorders, 250 ms fragments, a 2 MiB budget, ordered drains, automatic stop`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `capture inside the page: WebM/Opus recorders, 250 ms fragments, a 2 MiB budget, ordered drains, automatic stop`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `capture inside the page: WebM/Opus recorders, 250 ms fragments, a 2 MiB budget, ordered drains, automatic stop`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `capture inside the page: WebM/Opus recorders, 250 ms fragments, a 2 MiB budget, ordered drains, automatic stop`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `input inside the page: WAV decode and gapless queue into the virtual microphone`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `input inside the page: WAV decode and gapless queue into the virtual microphone`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `input inside the page: WAV decode and gapless queue into the virtual microphone`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `stop and failure inside the page: fail closed, final data kept, guards stay`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `stop and failure inside the page: fail closed, final data kept, guards stay`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `stop and failure inside the page: fail closed, final data kept, guards stay`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `PCM hooks of the in-page bridge (used by `rech audio stream`): startPcm, feedPcm, endPcmInput, readPcm`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `PCM hooks of the in-page bridge (used by `rech audio stream`): startPcm, feedPcm, endPcmInput, readPcm`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `PCM hooks of the in-page bridge (used by `rech audio stream`): startPcm, feedPcm, endPcmInput, readPcm`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `PCM hooks of the in-page bridge (used by `rech audio stream`): startPcm, feedPcm, endPcmInput, readPcm`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `PCM hooks of the in-page bridge (used by `rech audio stream`): startPcm, feedPcm, endPcmInput, readPcm`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `PCM hooks of the in-page bridge (used by `rech audio stream`): startPcm, feedPcm, endPcmInput, readPcm`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `PCM hooks of the in-page bridge (used by `rech audio stream`): startPcm, feedPcm, endPcmInput, readPcm`: ts path `audio-bridge-browser.ts` does not exist
- `warn` `PCM hooks of the in-page bridge (used by `rech audio stream`): startPcm, feedPcm, endPcmInput, readPcm`: ts path `audio-stream-server.ts` does not exist
- `warn` `Windows: warning when serve runs outside the user's active desktop session`: ts path `docs/windows-sessions.md` does not exist
- `todo` 16 file(s) of the TypeScript changed since the ledger was reconciled at `c4ef27e`: `audio-bridge-browser.ts`, `audio-bridge-client.ts`, `audio-bridge-files.ts`, `audio-bridge-server.ts`, `audio-bridge.ts`, `audio-stream-client.ts`, `audio-stream-server.ts`, `audio-stream.ts`, `daemon-manager.ts`, `rechrome.ts`
- `todo` 328 feature(s) not fully ported
- `todo` no Rust port exists yet

**Delivery**

- `warn` `rs/Cargo.toml` is missing or unreadable
- `info` npm has `rechrome` 1.51.3
- `warn` the newest release tag in this checkout is `v1.50.0` — it is behind npm; fetch before trusting the code counts
- `todo` `bun i -g rechrome` installs JavaScript, not the Rust binary (`rech` → `rechrome.ts`, `rechrome` → `rechrome.ts`)

## otoji

**Checkout**

- `info` `/code/snomiao/otoji/tree/main` on `main` at `9982c23`

**Code**

- `info` TypeScript/JS to replace: 1,234 lines in 4 files; its tests: 0 lines, about 0 cases
- `info` Rust: 10,590 lines in 28 files, 24 tests
- `info` `web` stays TypeScript: browser app; out of scope until decided
- `info` by file name, 4 of 4 TypeScript modules have no Rust module of the same name (1,234 lines). A rough signal only: Rust code is often organised differently. Largest: `scripts/otoji-listen-qa.ts` (534), `signal/src/index.ts` (333), `cli/otoji-gdoc.mjs` (248), `cli/otoji-node.mjs` (119)

**Parity ledger**

- `todo` no ledger at `parity/otoji.toml`, so progress cannot be measured

**Delivery**

- `info` crate `otoji` 0.1.62 builds: `otoji`, `otoji-tray`
- `todo` no workflow uses the shared build pipeline (`snomiao/rustify/.github/workflows/rust-npm-build.yml`)
- `todo` `package.json` has no `rustify.bins` (which npm command runs which cargo bin)
- `ok  ` crates.io has `otoji` 0.1.62
- `info` npm has `otoji` 0.1.62
- `todo` `bun i -g otoji` installs JavaScript, not the Rust binary (`otoji` → `otoji-node.mjs`)

## codehost

**Checkout**

- `info` `/code/snomiao/codehost/tree/build-rust-port` on `build/rust-port` at `f512a4e`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 7,230 lines in 57 files; its tests: 1,877 lines, about 164 cases
- `info` Rust: 3,863 lines in 15 files, 32 tests
- `info` `src/App.tsx` stays TypeScript: legacy web terminal page; runs in a browser
- `info` `src/components` stays TypeScript: legacy web terminal page (xterm.js); runs in a browser
- `info` `src/main.tsx` stays TypeScript: page entry; runs in a browser
- `info` `src/web` stays TypeScript: the codehost.dev page, its Service Worker and SharedWorker; runs in a browser
- `info` `worker` stays TypeScript: Cloudflare Worker (signaling room, /cdn proxy); the daemon only talks to it
- `info` by file name, 50 of 57 TypeScript modules have no Rust module of the same name (6,369 lines). A rough signal only: Rust code is often organised differently. Largest: `packages/ws-provision/src/index.ts` (567), `src/cli/provision-server.ts` (421), `src/tunnel/host.ts` (312), `src/shared/signaling-client.ts` (301), `src/cli/commands/serve.ts` (288), `src/terminal-ws.ts` (255), `src/tunnel/client.ts` (253), `src/cli/run-server.ts` (240)

**Parity ledger**

- `info` 200 features: 7 verified, 0 ported but unproven, 15 partial, 178 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `cfba919`, no TypeScript changed since)
- `todo` 193 feature(s) not fully ported

**Delivery**

- `info` crate `codehost` 0.0.0 builds: `codehost`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 2 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `codehost` is not on crates.io (the name is free)
- `info` npm has `codehost` 0.40.0
- `info` Cargo.toml says 0.0.0 and package.json says 0.40.0; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g codehost` installs JavaScript, not the Rust binary (`ch` → `src/cli/index.ts`, `codehost` → `src/cli/index.ts`)

## fbi-proxy

**Checkout**

- `info` `/code/snomiao/fbi-proxy/tree/build-rustify-pipeline` on `build/rustify-pipeline` at `60562bd`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 3,318 lines in 17 files; its tests: 640 lines, about 57 cases
- `info` Rust: 3,212 lines in 6 files, 41 tests
- `info` by file name, 16 of 17 TypeScript modules have no Rust module of the same name (3,030 lines). A rough signal only: Rust code is often organised differently. Largest: `ts/serve.ts` (577), `ts/cli.ts` (448), `ts/setup.ts` (374), `ts/auth/setupWizard.ts` (231), `ts/auth/downloadCaddy.ts` (213), `ts/install-port-forward.ts` (175), `ts/rulesCli.ts` (166), `ts/auth/authConfig.ts` (159)

**Parity ledger**

- `todo` no ledger at `parity/fbi-proxy.toml`, so progress cannot be measured

**Delivery**

- `info` crate `fbi-proxy` 0.1.1 builds: `fbi-proxy`, `fbip`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `info` no `parity:` command is passed to the pipeline, so nothing compares Rust with TypeScript in CI
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 0 npm command(s) mapped to cargo bins, mode `hybrid`
- `ok  ` crates.io has `fbi-proxy` 1.18.0
- `info` npm has `fbi-proxy` 1.18.0
- `info` Cargo.toml says 0.1.1 and package.json says 1.18.0; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g fbi-proxy` installs JavaScript, not the Rust binary (`fbi-proxy` → `dist/cli.js`)

## onenote-cli

**Checkout**

- `info` `/code/snomiao/onenote-cli/tree/build-rust-port` on `build/rust-port` at `2d04614`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 6,273 lines in 9 files; its tests: 0 lines, about 0 cases
- `info` Rust: 4,180 lines in 8 files, 33 tests
- `info` by file name, 9 of 9 TypeScript modules have no Rust module of the same name (6,273 lines). A rough signal only: Rust code is often organised differently. Largest: `src/cache.ts` (1,709), `src/graph.ts` (1,480), `src/index.ts` (1,176), `src/read-render.ts` (621), `src/export.ts` (367), `src/auth.ts` (359), `src/sync-ui.tsx` (220), `src/debug-tags.ts` (207)

**Parity ledger**

- `info` 58 features: 6 verified, 0 ported but unproven, 3 partial, 49 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `9af05e1`, no TypeScript changed since)
- `todo` 52 feature(s) not fully ported

**Delivery**

- `info` crate `onenote-cli` 0.0.0 builds: `onenote-cli`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 2 npm command(s) mapped to cargo bins, mode `hybrid`
- `warn` `onenote-cli` on crates.io belongs to another project (https://github.com/rvben/onenote-cli) — pick a different crate name
- `info` npm has `onenote-cli` 0.2.0
- `info` Cargo.toml says 0.0.0 and package.json says 0.2.0; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g onenote-cli` installs JavaScript, not the Rust binary (`onenote` → `src/index.ts`, `onenote-cli` → `src/index.ts`)

## dotenvdotenc

**Checkout**

- `info` `/code/snomiao/dotenvdotenc/tree/build-rust-port` on `build/rust-port` at `01600fa`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 1,084 lines in 1 files; its tests: 1,312 lines, about 97 cases
- `info` Rust: 6,953 lines in 12 files, 32 tests
- `info` by file name, 0 of 1 TypeScript modules have no Rust module of the same name (0 lines). A rough signal only: Rust code is often organised differently.

**Parity ledger**

- `info` 36 features: 22 verified, 0 ported but unproven, 1 partial, 13 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `18f80ca`, no TypeScript changed since)
- `todo` 14 feature(s) not fully ported

**Delivery**

- `info` crate `dotenvdotenc` 0.0.0 builds: `dotenvdotenc`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 1 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `dotenvdotenc` is not on crates.io (the name is free)
- `info` npm has `dotenvdotenc` 0.4.0
- `info` Cargo.toml says 0.0.0 and package.json says 0.2.0; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g dotenvdotenc` installs JavaScript, not the Rust binary (`dede` → `dede.ts`)

## qqdocs

**Checkout**

- `info` `/code/snomiao/qqdocs/tree/build-rust-port` on `build/rust-port` at `688acb7`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 2,191 lines in 4 files; its tests: 372 lines, about 32 cases
- `info` Rust: 4,952 lines in 20 files, 32 tests
- `info` by file name, 3 of 4 TypeScript modules have no Rust module of the same name (2,159 lines). A rough signal only: Rust code is often organised differently. Largest: `src/index.ts` (1,866), `bin/qqdocs.ts` (249), `src/config.ts` (44)

**Parity ledger**

- `info` 51 features: 20 verified, 1 ported but unproven, 2 partial, 28 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `ea064c4`, no TypeScript changed since)
- `todo` 30 feature(s) not fully ported

**Delivery**

- `info` crate `qqdocs` 0.0.0 builds: `qqdocs`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 2 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `qqdocs` is not on crates.io (the name is free)
- `info` npm has `qqdocs` 1.26.0
- `info` Cargo.toml says 0.0.0 and package.json says 1.26.0; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g qqdocs` installs JavaScript, not the Rust binary (`qqdoc` → `bin/qqdocs.ts`, `qqdocs` → `bin/qqdocs.ts`)

## winrpc

**Checkout**

- `info` `/code/snomiao/winrpc/tree/build-rustify-pipeline` on `build/rustify-pipeline` at `37eeecd`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 1,802 lines in 11 files; its tests: 457 lines, about 34 cases
- `info` Rust: 4,032 lines in 13 files, 37 tests
- `info` by file name, 10 of 11 TypeScript modules have no Rust module of the same name (1,726 lines). A rough signal only: Rust code is often organised differently. Largest: `src/server.ts` (361), `src/lease.ts` (268), `src/tray.ts` (223), `src/index.ts` (199), `src/ocr.ts` (161), `src/ui-lock.ts` (161), `src/ahk.ts` (152), `src/auth.ts` (80)

**Parity ledger**

- `info` 45 features: 4 verified, 0 ported but unproven, 6 partial, 35 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `91cda75`, no TypeScript changed since)
- `todo` 41 feature(s) not fully ported

**Delivery**

- `info` crate `winrpc` 0.0.0 builds: `winrpc`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 1 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `winrpc` is not on crates.io (the name is free)
- `todo` `winrpc` is not on npm

## chatwork-cli

**Checkout**

- `info` `/code/snomiao/chatwork-cli/tree/main` on `main` at `5e79a99`

**Code**

- `info` TypeScript/JS to replace: 1,534 lines in 15 files; its tests: 0 lines, about 0 cases
- `info` Rust: 0 lines in 0 files, 0 tests

**Parity ledger**

- `todo` no ledger at `parity/chatwork-cli.toml`, so progress cannot be measured
- `todo` no Rust port exists yet

**Delivery**

- `warn` `rs/Cargo.toml` is missing or unreadable
- `todo` `chatwork-cli` is not on npm

## genvx

**Checkout**

- `info` `/code/snomiao/genvx/tree/feat-rust-port` on `feat/rust-port` at `8aee168`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 1,512 lines in 3 files; its tests: 431 lines, about 12 cases
- `info` Rust: 3,278 lines in 12 files, 30 tests
- `info` by file name, 2 of 3 TypeScript modules have no Rust module of the same name (1,191 lines). A rough signal only: Rust code is often organised differently. Largest: `src/index.ts` (929), `src/cli.ts` (262)

**Parity ledger**

- `info` 27 features: 18 verified, 1 ported but unproven, 4 partial, 4 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `8809766`, no TypeScript changed since)
- `todo` 8 feature(s) not fully ported

**Delivery**

- `info` crate `genvx` 0.0.0 builds: `genvx`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 1 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `genvx` is not on crates.io (the name is free)
- `info` npm has `genvx` 1.1.0
- `info` Cargo.toml says 0.0.0 and package.json says 0.0.0; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g genvx` installs JavaScript, not the Rust binary (`genvx` → `src/cli.ts`)

## rustdesk.skill

**Checkout**

- `info` `/code/snomiao/rustdesk.skill/tree/build-rust-port` on `build/rust-port` at `885fe76`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 1,317 lines in 8 files; its tests: 389 lines, about 45 cases
- `info` Rust: 6,507 lines in 18 files, 48 tests
- `info` by file name, 4 of 8 TypeScript modules have no Rust module of the same name (493 lines). A rough signal only: Rust code is often organised differently. Largest: `bin/rustdesk-skill.ts` (229), `src/screen.ts` (135), `src/passwords.ts` (76), `src/browser.ts` (53)

**Parity ledger**

- `info` 30 features: 23 verified, 0 ported but unproven, 5 partial, 2 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `c759994`, no TypeScript changed since)
- `todo` 7 feature(s) not fully ported

**Delivery**

- `info` crate `rustdesk-skill` 0.0.0 builds: `rustdesk-skill`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 2 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `rustdesk-skill` is not on crates.io (the name is free)
- `todo` `rustdesk-skill` is not on npm

## wtx

**Checkout**

- `info` `/code/snomiao/wtx/tree/build-rustify-pipeline` on `build/rustify-pipeline` at `b791c22`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 987 lines in 5 files; its tests: 103 lines, about 5 cases
- `info` Rust: 3,710 lines in 8 files, 28 tests
- `info` `lib` stays TypeScript: React component library, runs in the browser
- `info` by file name, 3 of 5 TypeScript modules have no Rust module of the same name (13 lines). A rough signal only: Rust code is often organised differently. Largest: `src/index.ts` (7), `src/cli.ts` (3), `wtx.mjs` (3)

**Parity ledger**

- `info` 29 features: 0 verified, 0 ported but unproven, 0 partial, 29 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `2c1b22f`, no TypeScript changed since)
- `todo` 29 feature(s) not fully ported

**Delivery**

- `info` crate `wtx` 0.0.0 builds: `wtx`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 1 npm command(s) mapped to cargo bins, mode `hybrid`
- `warn` `wtx` on crates.io belongs to another project (https://github.com/c410-f3r/wtx) — pick a different crate name
- `info` npm has `@snomiao/wtx` 0.3.4
- `info` Cargo.toml says 0.0.0 and package.json says 0.3.4; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g @snomiao/wtx` installs JavaScript, not the Rust binary (`wtx` → `wtx.mjs`)

## gchat-cli

**Checkout**

- `info` `/code/snomiao/gchat-cli/tree/build-rust-port` on `build/rust-port` at `eb54f95`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 942 lines in 11 files; its tests: 201 lines, about 22 cases
- `info` Rust: 3,008 lines in 16 files, 17 tests
- `info` by file name, 2 of 11 TypeScript modules have no Rust module of the same name (227 lines). A rough signal only: Rust code is often organised differently. Largest: `ts/cli.ts` (144), `ts/space-resolver.ts` (83)

**Parity ledger**

- `info` 16 features: 12 verified, 1 ported but unproven, 1 partial, 2 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `4ced1d2`, no TypeScript changed since)
- `todo` 3 feature(s) not fully ported

**Delivery**

- `info` crate `gchat-cli` 0.0.0 builds: `gchat-cli`
- `warn` `publishConfig.bin` differs from `bin`, and npm does not apply it when publishing: the published command is what `bin` names. The hand-back must go there too
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 1 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `gchat-cli` is not on crates.io (the name is free)
- `info` npm has `gchat-cli` 1.2.0
- `info` Cargo.toml says 0.0.0 and package.json says 0.1.0; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g gchat-cli` installs JavaScript, not the Rust binary (`gchat` → `ts/cli.ts`)

## Comfy-AI

**Checkout**

- `info` `/code/snomiao/Comfy-AI/tree/build-rustify-pipeline` on `build/rustify-pipeline` at `a20ad67`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 1,017 lines in 4 files; its tests: 0 lines, about 0 cases
- `info` Rust: 3,498 lines in 8 files, 21 tests
- `info` `ts/extension` stays TypeScript: browser extension; runs in Chrome
- `info` `ts/mock-spa.ts` stays TypeScript: development stand-in for the browser tab; not in the package
- `info` `ts/ui` stays TypeScript: the xterm.js panel the extension and the userscript share; runs in the browser
- `info` `ts/userscript` stays TypeScript: userscript; runs in the browser
- `info` by file name, 3 of 4 TypeScript modules have no Rust module of the same name (653 lines). A rough signal only: Rust code is often organised differently. Largest: `ts/serve.ts` (411), `ts/protocol.ts` (194), `ts/config.ts` (48)

**Parity ledger**

- `info` 23 features: 7 verified, 0 ported but unproven, 6 partial, 10 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `aa56999`, no TypeScript changed since)
- `todo` 16 feature(s) not fully ported

**Delivery**

- `info` crate `comfy-ai` 0.0.0 builds: `comfy-ai`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 1 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `comfy-ai` is not on crates.io (the name is free)
- `info` npm has `comfy-ai` 1.2.2
- `info` Cargo.toml says 0.0.0 and package.json says 1.2.2; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g comfy-ai` installs JavaScript, not the Rust binary (`comfy-ai` → `dist/cli.js`)

## bunto

**Checkout**

- `info` `/code/snomiao/bunto/tree/build-rustify-pipeline` on `build/rustify-pipeline` at `2155cc0`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 784 lines in 18 files; its tests: 0 lines, about 0 cases
- `info` Rust: 1,971 lines in 4 files, 18 tests
- `info` by file name, 17 of 18 TypeScript modules have no Rust module of the same name (721 lines). A rough signal only: Rust code is often organised differently. Largest: `index.tsx` (454), `globWatch.ts` (65), `createIgnoreFilter.ts` (47), `notneed.ts` (33), `globMapFlow.ts` (31), `bunPMCommand.ts` (22), `mapReads.ts` (18), `arrayDiffs.tsx` (15)

**Parity ledger**

- `info` 19 features: 3 verified, 0 ported but unproven, 3 partial, 13 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `dec02fd`, no TypeScript changed since)
- `todo` 16 feature(s) not fully ported

**Delivery**

- `info` crate `bunto` 0.0.0 builds: `bunto`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 1 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `bunto` is not on crates.io (the name is free)
- `info` npm has `bunto` 1.4.18
- `info` Cargo.toml says 0.0.0 and package.json says 1.4.15; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g bunto` installs JavaScript, not the Rust binary (`bunto` → `bin/cli.js`)

## snocommit

**Checkout**

- `info` `/code/snomiao/snocommit/tree/build-rustify-pipeline` on `build/rustify-pipeline` at `183c466`
- `info` the port's branch (`branch` in projects.toml), read until it merges

**Code**

- `info` TypeScript/JS to replace: 288 lines in 4 files; its tests: 101 lines, about 12 cases
- `info` Rust: 3,106 lines in 8 files, 31 tests
- `info` by file name, 4 of 4 TypeScript modules have no Rust module of the same name (288 lines). A rough signal only: Rust code is often organised differently. Largest: `src/index.tsx` (242), `src/cli.ts` (24), `src/promptT.ts` (19), `src/commitTypes.ts` (3)

**Parity ledger**

- `info` 21 features: 10 verified, 1 ported but unproven, 0 partial, 10 missing, 0 dropped
- `ok  ` ledger is current (reconciled at `a683fcd`, no TypeScript changed since)
- `todo` 10 feature(s) not fully ported

**Delivery**

- `info` crate `snocommit` 0.0.0 builds: `snocommit`
- `ok  ` builds and smoke-tests every platform through the shared pipeline (`@releases/v1`)
- `ok  ` the pipeline runs the project's parity tests before anything can be published
- `todo` nothing publishes what the pipeline builds yet (no `snomiao/rustify/actions/publish` job)
- `ok  ` 6 npm command(s) mapped to cargo bins, mode `hybrid`
- `info` crate `snocommit` is not on crates.io (the name is free)
- `info` npm has `snocommit` 0.1.0
- `warn` the newest release tag in this checkout is `v1.3.2` — it is behind npm; fetch before trusting the code counts
- `info` Cargo.toml says 0.0.0 and package.json says 0.1.1; at release the workflow stamps one version into the binary and the package
- `todo` `bun i -g snocommit` installs JavaScript, not the Rust binary (`chore` → `dist/cli-chore.js`, `docs` → `dist/cli-docs.js`, `feat` → `dist/cli-feat.js`, … (7 commands))
