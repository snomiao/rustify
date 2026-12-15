# rustify

Tracks the migration of a set of TypeScript projects to Rust, at exact feature
parity, and the delivery of the resulting binaries through npm so that
`bun i -g <package>` gives every user the native binary.

This is a helper repo. The ported code lives in each project's own repo, and
each project builds and publishes its own binaries from its own workflow runs.
What lives here is the tracking, the tooling, and the release pipeline those
workflows call; this repo's CI only ever builds a toy binary to test that
pipeline. Start with [docs/purpose.md](docs/purpose.md).

## Check progress

```bash
cargo run -q --release -- audit            # all projects
cargo run -q --release -- audit slack-hub  # one project
```

The audit only reads: local checkouts, the ledgers in `parity/`, and the public
npm and crates.io registries. From the repo root, run `$rustify` in Codex or
`/rustify` in Claude Code to audit all projects. Add a project name to focus
on one port, for example `$rustify slack-hub`.

Which files it reads:
- **Its `projects.toml` and `parity/`:** those of the rustify checkout that
  holds the directory it is run from. That is the nearest directory at or
  above the current one that has a `projects.toml`. To check a ledger you are
  editing in a rustify worktree, run the audit there, not from `main`.
- **Each project's checkout:**
  - by default, `<root>/<name>/tree/main` (or `tree/master`, or `<root>/<name>`),
    where `<root>` is the directory that holds the rustify checkouts;
  - a project with `branch` in `projects.toml` is first read at that branch's
    checkout, `tree/<branch>` or `tree/<branch with / as ->`, when that
    checkout is on that branch (the port's pull request, until it merges);
  - `--at <checkout>`, with one project name, reads that checkout instead;
  - `RUSTIFY_ROOT` moves `<root>`.
- `--offline` skips the registries, and `--write` also saves the report to
  `docs/status.md`.

## Use the release pipeline in a project

```yaml
# .github/workflows/rust-npm-release.yml
jobs:
  build:
    uses: snomiao/rustify/.github/workflows/rust-npm-build.yml@releases/v1
    with:
      manifest: rs/Cargo.toml
      bins: mycli
      smoke: mycli --version
```

plus, in `package.json`, `"rustify": { "bins": { "mycli": "mycli" } }`.
`rustify vendor <project>` writes the full file, including the publish job.
How it works: [docs/npm-distribution.md](docs/npm-distribution.md).

## Layout

| Path | What it is |
|---|---|
| `projects.toml` | The projects being migrated |
| `parity/` | One ledger per project: every TypeScript feature and how far Rust has it |
| `src/` | The `rustify` tool (`audit`, `scaffold`, `vendor`) |
| `.github/workflows/rust-npm-build.yml` | Reusable workflow projects call: six platforms built, packed, install-tested on Linux, macOS and Windows |
| `.github/workflows/rust-npm-verify.yml` | Reusable workflow: the same install test against the real registry, after publishing |
| `actions/publish/` | Action a project's own job uses to publish what was built |
| `templates/npm/` | Packer, launcher, smoke test and the one platform list |
| `templates/github/` | The small workflow a project adds to use all of the above |
| `templates/rust/` | Starting point for a project's crate: an entry that hands commands back to JavaScript until they are ported |
| `templates/parity/` | Runner that compares the TypeScript and the Rust implementation case by case |
| `templates/updates/` | Update checks, notices, `upgrade` and background installs ([docs/updates.md](docs/updates.md)), for a project to copy |
| `tests/e2e/run.sh`, `tests/unit/` | Local rehearsal of the npm delivery; unit tests of the launcher |
| `.claude/skills/rustify/` | Shared instructions for the rustify skill |
| `.agents/skills/rustify/` | Link to the same instructions for Codex |
| `docs/` | Purpose, design, standards (arguments, [updates](docs/updates.md)), per-project surveys, latest status |
