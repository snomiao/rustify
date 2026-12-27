# winrpc

[winrpc 0.3.1](https://github.com/snomiao/winrpc/actions/runs/52022747441)
shipped on 2026-12-27 from `05cea55`. The release workflow verified the npm
install on Linux, macOS and Windows, each on x64 and arm64.

winrpc is a Windows remote-control server (AutoHotkey, PowerShell,
screenshots, OCR, a UI lock shared with other programs) with a client for
it. The server runs on Windows. The client runs anywhere and talks to it over
HTTP.

## Changes in 0.3.1

[PR #14](https://github.com/snomiao/winrpc/pull/14) makes both entry points
report the version from winrpc’s own package. The v9 updater checks which
settings came from the user. Child processes inherit that information so
they can make the same decision. A conflicting npm sign-in variable is
left out of the install. If the install fails, winrpc explains the omission.

## Command coverage

[PR #12](https://github.com/snomiao/winrpc/pull/12) extended the native
client. [PR #13](https://github.com/snomiao/winrpc/pull/13) fixed the order
of replies in `ahk-repl`.

- **Native commands**
  - Help and usage errors follow yargs. A global Bun install reports the
    installed winrpc version even when yargs sits beside the package.
  - `lock show`, `lock acquire`, `lock renew` and `lock release` run in Rust
    for supported HTTP connections. Each change is sent once.
  - `ahk-repl` accepts input from pipes and files.
  - The client handles `localhost` on Linux when nothing listens on `::1`
    and matches Bun's red errors on Linux and macOS.
- **Still handled by JavaScript**
  - `serve` runs the server and `tray` runs the tray icon. `upgrade` uses
    `updates.mjs`.
  - `ahk-repl` uses readline at a terminal.
  - The client hands back initial connection failures, HTTPS, IPv6
    literals, proxies, hostnames other than `localhost` and non-English
    help and usage errors.

## Release checks for 0.3.1

The release compared Rust with the TypeScript CLI using 646 cases and a stand-in
server on loopback (`127.0.0.1` or `::1`). No case starts `serve` or runs
AutoHotkey.

| Platform | Native | JavaScript | Skipped |
|---|---:|---:|---:|
| linux-x64 | 534 | 112 | 0 |
| darwin-arm64 | 544 | 102 | 0 |
| win32-x64 | 518 | 102 | 26 |

Linux and macOS repeat the comparison on a terminal for 628 cases.
The other 18 opt out, including the six reply-order cases below.
The new case checks the version in a global install. The
[0.3.0 release](https://github.com/snomiao/winrpc/actions/runs/51809026011)
covered the other 645 cases.
The Rust unit tests replay 9,966 command lines as yargs reads them.
The ledger tracks 50 features, with 12 verified, 1 ported, 4 partial
and 33 missing.

## Reply order in `ahk-repl`

The client sends lines in input order and prints completed replies as the
system reports them ready. A slow first reply can finish after the second.
One reader handles all the sockets so a thread handling a 423 response
cannot overtake an earlier reply and end the command before it prints.

Six parity cases compare 100 serial replies at delays of 0, 1, 5 and 20 ms
and a 423 after 50 replies at delays of 0 and 5 ms. Rust tests also cover
split replies and, on Unix, nonblocking pipes and a low hard limit on open
files.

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
- After a request that changes something, the binary's own words for answers
  no winrpc server gives (above). The JavaScript follows, unpacks or throws.
- `ahk-repl` under a low hard limit of open files: bun reports the lines it
  has no socket for as failed, the binary waits and sends them all.
- Request headers only the binary sends: `Accept: */*` and
  `Connection: close`, with no User-Agent and no Accept-Encoding. Bless or
  remove them.
- `postJson` awaits `res.text()` outside its try/catch, and `printLeaseHeld`
  calls `String()` on what the server sent: both end in yargs's help and a
  stack trace on answers no winrpc server gives.
- A server whose own environment or `.env.local` holds a client's
  `WINRPC_URL` forwards every AutoHotkey script there.
