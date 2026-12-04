# @ion/desktop

ion's desktop app: Tauri 2 with React, TypeScript and Vite. It only displays state. Everything comes from the daemon
through `@ion/client/browser`, and it keeps nothing of its own (lint: no `node:*`, `fetch` or storage in `src`).

- `src-tauri/`: the shell. `daemon_info` reads the daemon's port and token from `daemon.json`
  (`$ION_HOME/data`, else `$XDG_DATA_HOME/ion`, else `~/.local/share/ion`); `user_initial` gives the rail your
  initial. Core permissions, plus dragging the window by its header: no shell, no file system. The CSP allows
  `ws://127.0.0.1:*` and nothing remote; fonts are bundled.
- `src/connection.ts`: starts or connects to the local engine. The startup screen shows ion chief and the
  current stage, not a guessed percentage. If startup fails, **Try again** retries without reloading the window.
  Automatic reconnect uses bounded backoff and refreshes the port and token. Packaged apps use their bundled
  Node and daemon; development builds can still use the checkout.
- `src/chats/`: the Chats screen, drawn with the design lab's own CSS and markup (`@ion/design-system/lab.css`).
  - `timeline.ts` (with `steps.ts`) turns a chat's events into what it shows (pure, tested).
  - `live.ts` keeps the sidebar's lists live; `Sidebar` and `ProjectMenu` are the lab's sidebar (Needs you,
    Running, Chats by last activity, a project filter).
  - `ChatView` and `Work` are the conversation: your messages, each turn's work as one "Worked for" block (thinking
    and tool steps, each opening to its input and output), replies, and code blocks (`CodeBlock`). A quiet chat:
    errors and denials are single muted lines, and a retry counts down.
  - `Composer` is the lab's message box with the brain pill and popover (`BrainPopover`: agent, model, effort;
    ⌘. cycles effort), the access pick, and a new chat's project.
  - `QuestionBar` is one box above the message box, open: the question, why, each option with its reasoning, your
    own answer and "Always for this project". It collapses to one line with a button per option. While it waits,
    the message box is locked.
  - `ToolsPanel` is the side panel: Changes (`chat.diff`, numbered by `diffLines`) and Files. It opens when a
    project chat has changed something; a plain chat (in `default`) keeps it closed; below 1100 px it lies over
    the conversation. `Resizer` lets you drag the sidebar's and the panel's widths; the conversation keeps 520 px.
  - The sidebar groups your chats by project, each row with the start of the agent's last reply and a mark when
    its last run failed or was stopped. The avatar slot stays empty for your chats: it marks chats ions started.
- `src/ions/`: the Ions screen (Plan 09). ion chief and each project's ion on the left (the project's colour on its
  agent's shape; ion chief's orbit), the open ion's chat on the right: your messages, its lines, the chats it
  started (a link, or the fan-out card for several), its "always?" suggestions, and what needs you pinned atop
  ion chief. Chats ions started show their ion in the sidebar's first slot; your own chats never do.
- Left out of the lab until ion does them: Library, attachments, Preview, Terminal and Viewer tabs, Open in editor,
  Share, the Ions, Settings and Search rail buttons, temporary chats, and a light theme (the lab is dark only).
- Agents' text is Markdown with no raw HTML; links show where they point but open nothing.

Run it:

```sh
ion daemon start
pnpm --filter @ion/desktop tauri dev       # the app (needs Rust)
pnpm --filter @ion/desktop dev             # or the UI alone in a browser, dev builds only:
                                           # http://127.0.0.1:5173/?port=<port>&token=<token> (from daemon.json)
```

Tests: `pnpm vitest run apps/desktop` (React parts run in jsdom), `cargo test` in `src-tauri`.

## App updates

See the [desktop packaging guide](../../docs/desktop-distribution.md) for installer and release tasks.

When a new version is available, the left rail shows **Update ion** directly above Settings. Click it
to download and install; the rail shows the percentage when the server provides the size. Restart
when the rail offers it to finish. Restart lets active chats and ion turns finish, then waits for
the old engine to exit before opening the updated app. If work hasn't finished after two minutes,
try Restart again later. This requires an installed build with the restart handoff; older builds
cannot use it retroactively. Checking for an update never installs one.

For a release, build with a real increasing version and set `ION_UPDATER_PUBLIC_KEY` to the approved
Tauri updater public key at compile time. Put the same public key in `plugins.updater.pubkey`
in the release configuration so the bundle signer can check it. Enable `bundle.createUpdaterArtifacts` in the release build
configuration, and sign the artifacts with the corresponding private key using the release secret
store. The updater requires a version-bound signature, so sign each bundle for that exact version.
Tauri's build binds the version automatically; use `tauri signer sign --app-version <version>` if
signing an updater bundle by hand. Publish the signed updater bundle and its `latest.json` manifest on the ION GitHub release. The app
checks `https://github.com/elseform-tech/ion/releases/latest/download/latest.json` over HTTPS. Builds
without a configured public key do not check for updates. Do not put the private key in source,
configuration files, or logs. See [Tauri's updater guide](https://v2.tauri.app/plugin/updater/).

For walkthroughs, run a native development build against a synthetic tour home with
`VITE_ION_UPDATE_WALKTHROUGH=1` on its development server. This drives the available, download and
restart states without checking a feed or installing a release. The fixture is not present in
production builds.


To exercise actual signature verification and installation without publishing a release, run
`bash scripts/test-app-update.sh` from the repository root. The command bundles two debug versions
under a distinct app identifier, uses a disposable data folder and signing key, and trusts only a
test certificate for its loopback HTTPS feed. The test feed is unavailable in production builds.
Once you click the update icon and then Restart, check that the terminal reports version 0.1.1
and the restarted app no longer offers the update. Ctrl-C stops the test services.
