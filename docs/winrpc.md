# winrpc

snomiao/winrpc PR #4 (the crate and the pipeline) and PR #12 (the whole client
side), read at `8820488`.

winrpc is a Windows remote-control server (AutoHotkey, PowerShell,
screenshots, OCR, a UI lock shared with other programs) with a client for
it. The server runs on Windows. The client runs anywhere and talks to it over
HTTP.

## State

- **Released natively: 0.2.0**, on all six platforms. It answers `lock show`,
  the client's refusals and the plain `--help` pages; the rest is JavaScript.
- **On main, not released yet:** PR #12, merged 2026-12-25 as `8820488`. New
  in the binary:
  - every spelling of help, `--version` and the usage errors, through a port
    of what yargs does with this program's options;
  - `lock acquire`, `lock renew` and `lock release`, each sent once;
  - `ahk-repl` from and into pipes and files;
  - `localhost` on Linux when nothing listens on `::1`, and bun's red errors
    on Linux and macOS.
- **Still JavaScript:**
  - `serve` (all of the server) and `tray`. `upgrade` runs `updates.mjs`;
  - `ahk-repl` at a terminal;
  - a client that cannot connect, https, IPv6, proxies, and host names other
    than `localhost`;
  - languages other than English.
- **Proof:** 639 parity cases, each behind a stand-in winrpc server on
  127.0.0.1. No case reaches a real server, starts `serve` or runs
  AutoHotkey. CI at the merged head, bun 1.5.0:

  | | binary | handed back | skipped |
  |---|---|---|---|
  | linux-x64 | 527 | 112 | 0 |
  | darwin-arm64 | 537 | 102 | 0 |
  | win32-x64 | 511 | 102 | 26 |

  On Linux and macOS the whole file runs again on a terminal. `cargo test`
  replays 9,966 command lines as yargs reads them.
- **Independent review of PR #12:** it found that `ahk-repl` left lines out
  when it ran out of sockets (a soft limit of 256 open files) or threads, that
  a closed output or an unreadable input ended with exit code 0, and that
  after a POST the binary refused answers bun reads. All were repaired with
  cases or tests before the merge. The repairs had no second review.
- **Ledger:** 50 features: 12 verified, 1 ported, 4 partial, 33 missing.

## After a request that changes something

A hand-back after `lock acquire` or a line of `ahk-repl` would do it twice.
So everything that can go back is decided before the request is sent, and
after it the binary reports whatever comes. For answers no winrpc server
gives (a redirect, a compressed body, JSON nested deeper than 256, an answer
bun itself fails on) it says so in words of its own that name
`WINRPC_NO_NATIVE=1`.

## Output bun loses

When a program ends, bun drops output that a pipe has no room for. On Linux
(bun 1.4.0) this hits every write: `winrpc lock | wc -c` gets exactly 65,536
bytes of a larger answer, and a full pipe gets nothing, not even `--help`. On
macOS and Windows it hits only the 423 line (`process.stderr.write` followed
by `process.exit`). The binary checks the room a pipe or socket has and
hands those runs back, so users see the same thing. For `lock show` that
happens after its GET, so the server is asked twice. GET `/lock` is
read-only. The commands that change something ask for room for a short answer
before they send, and then write all of it.

## For the owner

- Fix the TypeScript's lost output (await the writes, no `process.exit`
  right after `process.stderr.write`), or have the binary copy the loss.
- Release PR #12.
- After a request that changes something, the binary's own words for answers
  no winrpc server gives (above). The JavaScript follows, unpacks or throws.
- `ahk-repl` under a low hard limit of open files: bun reports the lines it
  has no socket for as failed, the binary waits and sends them all.
- `ahk-repl` may print answers that come within about a millisecond of each
  other in another order than they came in. bun printed them in order.
- Request headers only the binary sends: `Accept: */*` and
  `Connection: close`, with no User-Agent and no Accept-Encoding. Bless or
  remove them.
- `postJson` awaits `res.text()` outside its try/catch, and `printLeaseHeld`
  calls `String()` on what the server sent: both end in yargs's help and a
  stack trace on answers no winrpc server gives.
- A server whose own environment or `.env.local` holds a client's
  `WINRPC_URL` forwards every AutoHotkey script there.
