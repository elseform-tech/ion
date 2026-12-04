# ion

An open-source orchestrator for coding agents. Bring your own subscriptions (Claude Code, Codex, Grok Build,
Gemini CLI, Cursor CLI, Pi); ion runs them on your machine, one ion per project, with one place for
everything that needs you.

Status: early. Working: daemon, event log, config, architecture lint rules, CI, and `ion ask` on Claude Code,
Grok Build and opencode. Each chat works in its own git worktree; anything outside it waits for you
(`ion questions`); runs queue and retry.

## Quick start from source

You don't need an Apple Developer account to build ION for your own machine. Install Git, Node.js 24+
and the pnpm version pinned in `package.json`. For the desktop app, also install Rust and the
[Tauri build prerequisites for your OS](https://v2.tauri.app/start/prerequisites/).

From an ION checkout:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @ion/desktop tauri dev
```

The desktop app starts the local ION engine. Install and sign in to a supported coding agent to
send your first chat. Use the same checkout to try the CLI without Rust:

```sh
node apps/cli/dist/index.js daemon start
node apps/cli/dist/index.js status
```

The [desktop packaging guide](docs/desktop-distribution.md) covers self-contained Mac and Linux previews.

## Install a test app and try an update (macOS)

From this checkout, run:

```sh
bash scripts/test-app-update.sh
```

It creates and opens a disposable **ion Update Test** 0.1.0, then serves a real signed 0.1.1 update
over local HTTPS. Click the update icon above Settings and then Restart. Keep the terminal open;
it prints a verification line when the installed bundle becomes 0.1.1. Pass `--no-open` to open the
printed app yourself. The test uses its own app, data and throwaway keys, not your existing install.
Ctrl-C stops the feed and the test daemon. See [the desktop README](apps/desktop/README.md#app-updates)
for how a public release will work.

## Docs

See [docs/README.md](docs/README.md) for the index: design canvas, architecture contract, plans.

## License

Apache-2.0
