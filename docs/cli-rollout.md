# CLI rollout through npm

## Project pull requests

| Package | What to review | Pull request |
|---|---|---|
| comfy-codesearch | Rust handles full JSON HTTP searches and HTTP errors. Text, YAML and remaining command forms use JavaScript. | [comfy-codesearch-cli #2](https://github.com/snomiao/comfy-codesearch-cli/pull/2) |
| cpu-wait | Native Linux CPU monitoring for quiet waits without a child command. Version and numeric errors run in Rust on all targets. | [cpu-wait #1](https://github.com/snomiao/cpu-wait/pull/1) |
| globflow | Rust handles flat scans and the version. Recursive scans, Markdown output and complex patterns use the existing Bun entry. | [glob-flow #2](https://github.com/snomiao/glob-flow/pull/2) |
| stdout2webstream | The Rust HTTP server streams stdin to concurrent readers and replays existing bytes to a newly connected reader. | [stdout2webstream #1](https://github.com/snomiao/stdout2webstream/pull/1) |
| intemp | Rust renders a single eligible flat template. Includes, URL slots and interacting templates use JavaScript. | [intemp #1](https://github.com/snomiao/intemp/pull/1) |
| userbuild | Rust writes the metadata update stub for a single userscript. `--meta-only` can run on a machine without Bun. Compiling the userscript still uses Bun. | [userbuild #6](https://github.com/snomiao/userbuild/pull/6) |
| my-version | Rust resolves the version of the nearest package and answers the CLI version. The JavaScript entry keeps the remaining normalization and diagnostics. | [js #5](https://github.com/snomiao/js/pull/5) |
| @snomiao/wtx | Rust answers the version. The terminal server and help still require Bun. The packaging follow-up builds on the CLI behavior in #8. | [wtx #9](https://github.com/snomiao/wtx/pull/9) |
| gh-live | The Rust client reads events. The package keeps the gh-live and ghwh commands and the JavaScript setup wizard. The new package name still needs its first publication. | [gh-live #2](https://github.com/snomiao/gh-live/pull/2) |
| otoji | Five native builds and six install environments. Windows ARM64 uses JavaScript. A present but unloadable binary can prevent JavaScript-only commands from starting. | [otoji #174](https://github.com/snomiao/otoji/pull/174) |
| rechrome | Version 1.58.0 passed all six public npm install jobs. The CLI has native and JavaScript commands. The separate Rust HTTP host is experimental. | [1.58.0 release verification](https://github.com/snomiao/rechrome/actions/runs/48431988698), [launcher](https://github.com/snomiao/rechrome/pull/160), [host](https://github.com/snomiao/rechrome/pull/166) |

Eight existing PRs adapt projects already on the Rustify pipeline to Node-only installations. Their heads were green on 2026-12-10, including all 18 checks on slack-hub. Their individual port ledgers describe which commands still use JavaScript.

| Package | Pull request | Package | Pull request |
|---|---|---|---|
| slack-hub | [#138](https://github.com/snomiao/slack-hub/pull/138) | dotenvdotenc | [#10](https://github.com/snomiao/dotenvdotenc/pull/10) |
| agent-yes | [#679](https://github.com/snomiao/agent-yes/pull/679) | codehost | [#13](https://github.com/snomiao/codehost/pull/13) |
| onenote-cli | [#8](https://github.com/snomiao/onenote-cli/pull/8) | qqdocs | [#6](https://github.com/snomiao/qqdocs/pull/6) |
| winrpc | [#7](https://github.com/snomiao/winrpc/pull/7) | comfy-ai | [#4](https://github.com/snomiao/Comfy-AI/pull/4) |

The `fbi-proxy` package already uses the shared build workflow and delivers its Rust process as a platform-specific binary alongside the existing JavaScript entry. [Project workflow](https://github.com/snomiao/fbi-proxy/blob/main/.github/workflows/rust-npm-release.yml)

## Remaining inventory

On 2026-12-10, 37 of 203 public, unarchived, non-fork repositories examined had a non-private root package with a `bin` entry. Monorepos can contain additional commands. A registry version and a source entry establish a candidate for migration. A platform package that only delegates to JavaScript does not demonstrate a native port.

| Next source review | Packages and considerations |
|---|---|
| Standalone npm CLIs | gptflow, rime-snomiao, tomato-life, gemini-yes, setup-lefthook, bunproxy, @snomiao/commit, schcal, telegram-qr-filter, enviropath |
| Confirm the current publishing repository first | chrome-dev latest names the js monorepo. junction-move latest names the standalone repository while the monorepo also carries a newer manifest for the same name. @snomiao/setup-semantic-release names a different repository in its published metadata. The capslockx entry names a Windows executable and its npm metadata points to a separate repository. |
| Workspaces | The js monorepo also declares monopkgs, piserve, snogwt, snohmr and snosay. The say workspace declares @snomiao/say. Check each package's current registry entry and consumer before creating a release path. |
| Existing project decisions | genvx is deprecated in favor of dotenvdotenc. gchat-cli and chatwork-cli are set aside. bunto and snocommit are archived. rustdesk-skill is intentionally distributed outside npm. [Recorded decisions](purpose.md) |
| Unavailable on the public registry at inventory time | The btsync-enhance-14111 source declares a command but an npm latest lookup returned no package. |

Each project's PR should identify the command Rust implements, its comparison to the original, and the published entry that the launcher must keep working. Package builds and installs run on that project's workflow. The release record comes from a public installation of a particular version. [Distribution standard](npm-distribution.md)
