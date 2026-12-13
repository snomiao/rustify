# CLI rollout through npm

I am rolling out native Rust builds across my public npm CLI packages using the shared build and publish pipeline.

## Project pull requests

| Package | What to review | Pull request | Status and npm release |
|---|---|---|---|
| comfy-codesearch | Rust handles full JSON HTTP searches (delegating JS number/key edge cases to `full-json.mjs`), HTTP errors, update scheduling and U1 notices on stderr (spawning `updates.mjs` for registry checks), and `upgrade` dispatch to `updates.mjs`. Text, YAML, and remaining command forms use JavaScript. | [comfy-codesearch-cli #2](https://github.com/snomiao/comfy-codesearch-cli/pull/2), [#3](https://github.com/snomiao/comfy-codesearch-cli/pull/3) | Merged; `2.1.0` released natively on npm (6 platforms) |
| cpu-wait | Native Linux CPU monitoring for quiet waits without a child command. Version and numeric range errors run in Rust on all targets. | [cpu-wait #1](https://github.com/snomiao/cpu-wait/pull/1) | Merged; `0.0.11` released natively on npm (6 platforms) |
| globflow | Rust handles flat scans and the version. Recursive scans, Markdown output, and complex patterns use the bundled JavaScript entry (Bun or Node). | [glob-flow #2](https://github.com/snomiao/glob-flow/pull/2) | Open; npm still at `0.0.6` |
| stdout2webstream | The Rust HTTP server streams stdin to concurrent readers, replays existing bytes to newly connected readers, and prints daily U1 update notices on stderr after startup. | [stdout2webstream #1](https://github.com/snomiao/stdout2webstream/pull/1), [#2](https://github.com/snomiao/stdout2webstream/pull/2) | Merged; npm still at `0.1.3` (ready to dispatch native release) |
| intemp | Empty directories and a single eligible flat template run in Rust; includes, URL slots, and multiple or nested templates use JavaScript. | [intemp #1](https://github.com/snomiao/intemp/pull/1) | Merged; `1.5.0` released natively on npm (6 platforms) |
| userbuild | Rust writes the metadata update stub for a single userscript. `--meta-only` runs without Bun; `--meta` compiles with Bun and keeps yargs diagnostics. | [userbuild #6](https://github.com/snomiao/userbuild/pull/6), [#8](https://github.com/snomiao/userbuild/pull/8) | Merged; `1.2.1` released natively on npm (6 platforms) |
| my-version | Rust resolves the version of the nearest package and answers the CLI version. The JavaScript entry keeps the remaining normalization and diagnostics. | [js #5](https://github.com/snomiao/js/pull/5) | Open; npm at `1.4.123` |
| @snomiao/wtx | Rust serves terminal sessions natively on Linux and macOS (x64/arm64) and handles `--help`/`--version`; #9 adds installed version lookup in Rust. | [wtx #8](https://github.com/snomiao/wtx/pull/8), [#9](https://github.com/snomiao/wtx/pull/9), [#10](https://github.com/snomiao/wtx/pull/10) | `#8`/`#10` merged and `0.3.5` released natively on npm (6 platforms); `#9` open |
| gh-live | Rust reads webhook events and streams `ghwh watch`, with U1 update notices and `gh-live upgrade`. Keeps the `gh-live` and `ghwh` commands and JavaScript setup wizard. | [gh-live #2](https://github.com/snomiao/gh-live/pull/2), [#4](https://github.com/snomiao/gh-live/pull/4) | Merged; `0.4.1` released on npm (6 platforms) and crates.io |
| otoji | Native CLI behind a thin launcher keeping `otoji node` on Node alone, including Windows ARM64 support (#176). | [otoji #174](https://github.com/snomiao/otoji/pull/174), [#176](https://github.com/snomiao/otoji/pull/176) | Merged; `0.2.2` released natively on npm (6 platforms) |
| rechrome | Published natively on all six platforms (`1.61.0` latest; `1.58.0` passed the initial six-platform install verification). The CLI has native and JavaScript commands; launcher and Rust HTTP host follow-ups remain open. | [1.58.0 release verification](https://github.com/snomiao/rechrome/actions/runs/48431988698), [launcher #160](https://github.com/snomiao/rechrome/pull/160), [host #166](https://github.com/snomiao/rechrome/pull/166) | `1.61.0` on npm (6 platforms); `#160` and `#166` open |

Six of the eight Node-only compatibility PRs for projects already on the Rustify pipeline are now merged (`dotenvdotenc #10`, `codehost #13`, `onenote-cli #8`, `qqdocs #6`, `winrpc #7`, and `Comfy-AI #4`); `slack-hub #138` and `agent-yes #679` remain open. Their individual port ledgers describe which commands still use JavaScript.

| Package | Pull request | Status | Package | Pull request | Status |
|---|---|---|---|---|---|
| slack-hub | [#138](https://github.com/snomiao/slack-hub/pull/138) | Open | dotenvdotenc | [#10](https://github.com/snomiao/dotenvdotenc/pull/10) | Merged |
| agent-yes | [#679](https://github.com/snomiao/agent-yes/pull/679) | Open | codehost | [#13](https://github.com/snomiao/codehost/pull/13) | Merged |
| onenote-cli | [#8](https://github.com/snomiao/onenote-cli/pull/8) | Merged | qqdocs | [#6](https://github.com/snomiao/qqdocs/pull/6) | Merged |
| winrpc | [#7](https://github.com/snomiao/winrpc/pull/7) | Merged | comfy-ai | [#4](https://github.com/snomiao/Comfy-AI/pull/4) | Merged |

The `fbi-proxy` package (`1.20.1`) uses the shared build workflow and delivers its Rust binary across all six platforms alongside the existing JavaScript entry. [Project workflow](https://github.com/snomiao/fbi-proxy/blob/main/.github/workflows/rust-npm-release.yml)

## Remaining inventory

On 2026-12-10, I examined 203 public, unarchived, non-fork repositories and found 37 with a non-private root package declaring a `bin` entry. Monorepos can contain additional commands. A registry version and a source entry establish a candidate for migration; a platform package that only delegates to JavaScript does not demonstrate a native port.

| Next source review | Packages and considerations |
|---|---|
| Standalone npm CLIs | gptflow, rime-snomiao, tomato-life, gemini-yes, setup-lefthook, bunproxy, @snomiao/commit, schcal, telegram-qr-filter, enviropath |
| Confirm the current publishing repository first | chrome-dev latest names the js monorepo. junction-move latest names the standalone repository while the monorepo also carries a newer manifest for the same name. @snomiao/setup-semantic-release names a different repository in its published metadata. The capslockx entry names a Windows executable and its npm metadata points to a separate repository. |
| Workspaces | The js monorepo also declares monopkgs, piserve, snogwt, snohmr and snosay. The say workspace declares @snomiao/say. Check each package's current registry entry and consumer before creating a release path. |
| Existing project decisions | genvx is deprecated in favor of dotenvdotenc. gchat-cli and chatwork-cli are set aside. bunto and snocommit are archived. rustdesk-skill is intentionally distributed outside npm. [Recorded decisions](purpose.md) |
| Unavailable on the public registry at inventory time | The btsync-enhance-14111 source declares a command but an npm latest lookup returned no package. |

Each project's PR should identify the command Rust implements, its comparison to the original, and the published entry that the launcher must keep working. Package builds and installs run on that project's workflow, and the release record comes from a public installation of a particular version. [Distribution standard](npm-distribution.md)
