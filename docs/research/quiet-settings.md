# Quiet settings

The user, 2026-11-29: "no error message or notification should linger in the settings that do not go away … some
message often just linger on the setting which can make the settings noisy, and perhaps using icons with hover message
would be nicer for those that are required to reduce noisiness."

## Three kinds, one rule each

| Kind | Rule | Where in the code |
|---|---|---|
| Confirmation ("Saved", "Copied", "Added", "Removed", "Kept", "Restored", "Imported", "Key saved", git set up) | A toast at the window's bottom-right edge, gone after about 3 s (kept while the pointer is on it), at most three at once, the same words once. Never a line in the page. `role="status"`, `aria-live="polite"`. | `apps/desktop/src/toast.tsx` (`toast`, `copy`, `Toasts` in `App`) |
| Error from something you just did | By its control, with a close (✕). Gone the next time that action works, or on ✕. One per control. | `ErrorLine` in `apps/desktop/src/settings/marks.tsx`, fed by `useCallError` (its third value clears) |
| State that needs you | An icon on its row (`Mark`): its words on hover (`title`), on focus (it's reachable by Tab; a tooltip from `data-tip`) and to a screen reader (`aria-label`), with the action button beside it where there is one. A header (Settings, Tools' bar, Memory's bar) has at most one marker (`HeadMark`), every line on hover. | `Mark`, `HeadMark` in `marks.tsx`; `ChipOrMark` in `tools-parts.tsx`; `NeedMark` in `server-access.tsx`; `PartMarks` in `plugins-part.tsx` |

**Protection never goes quiet** (security review, 2026-11-29): a state that lowers protection (Not sandboxed, a hook or
server let outside the sandbox: Writes outside, Looser sandbox, No sandbox) keeps the warning colour and a short word
beside its icon; it is never a muted icon alone. Everything else may be an icon with its words on hover and focus.

Labels that aren't states stay chips: New, Built in, Suggested, Tidied by ion, From Claude Code, an update's
Changed / New / Removed per part, Also in ion.

## Inventory (before → after)

| Screen | What it said | When it appeared | When it went (before) | Now |
|---|---|---|---|---|
| Settings (any page) | "config.toml: … must be a number" (`.perr` line atop every page) | your config didn't load | when fixed | one marker by "Settings" in the nav |
| General | why Chats at once didn't save | a refused pick | next success | `ErrorLine` with ✕ |
| Agents | "Signed in" / "Not signed in" / "Not installed" / "Couldn't tell if it's signed in" line under each name | always | never | green dot (Signed in) or a mark by the name; Sign in button stays |
| Agents | "Its own hooks run too", "Also loads its own" chip | under More / own tools off | when the switch changed | info mark |
| Agents | "Uses its own trust for project tools", "Uses its own allow/deny rules (3)", "Judge didn't answer 4 times this week" lines | always | never | marks by the name |
| Agents | "Not sandboxed" line | no OS sandbox | never | shield-off + "Not sandboxed", warning colour |
| Agents | "Checked as judge" line | after a check | never | shield-check mark |
| Agents | "Not a judge: …" line (More closed) | a failed check | next check | alert mark |
| Agents | sign-in error under the row | a failed sign-in | next try | with ✕; gone once the agent is signed in |
| Agents | "<model> isn't offered by <agent> any more" line | a gone model | a new pick | alert mark by the setting's name |
| Agents | Models / Check the agents each night errors | refused change | next success | `ErrorLine` with ✕ |
| Agents | "Strongest you have: …", "Yours: …", effort meaning, ion's own use, kept picks | always | never | kept: they're the setting's value, not a message |
| Memory | "Can't open …" line | the system wouldn't open the folder | **never** (stayed until a later success) | `ErrorLine` with ✕ |
| Memory | "<file> can't be read" lines atop the list | a broken file | when fixed | one marker in the bar; the row also has its mark |
| Memory | Keep / Forget / Restore | — | — | toasts: Kept, Forgotten, Restored |
| Memory → a file | refused Restore, read error, can't open | an action failed | next success | `ErrorLine` with ✕ |
| Ions → an ion | "Keep it under 300 characters" | a long profile | next blur | `ErrorLine`, gone as you shorten it |
| Ions → an ion | profile saved silently | — | — | toast: Saved |
| Ions → an ion | setup / rules / routines errors | refused change | next success | `ErrorLine` with ✕ |
| Tools → Connections | "mcp.json: line 3 isn't valid JSON", "ion can't read your keychain", "ion couldn't read ~/.grok/config.toml" lines | config problem | when fixed | one marker in the bar |
| Tools → Connections | "Can't open …", Import refusal | an action failed | next success | `ErrorLine` with ✕ |
| Tools (rows) | Changed / Can't check / Can't reach / Differs chips | state | when the state changed | marks (Differs says what differs) |
| Tools → Connections | a server's Add key / Sign in button | needs a key or sign-in | when given | key / sign-in mark + its button |
| Tools → Connections | copy a local sign-in page | — | silent | toast: Copied |
| Tools → Connections | a key saved | — | silent | toast: Key saved |
| Tools → Hooks | hook added / removed | — | silent | toasts: Added, Removed |
| Tools → Plugins | "Changed", "Update available", "Needs a key", "Needs sign-in" chips on a plugin | state | when resolved | marks |
| Tools → Plugins | a part's "Can't run here", "Changed", "Not used lately" chip; "Needs a key: X", "Needs sign-in", "Can't fully run on …" warn text in its line | state | when resolved | marks by the name (the key's name on hover) |
| Tools → Plugins | removed / updated | — | silent | toasts: Removed, Updated |
| Tools → Plugins → Discover | "Left out: …" warn line | catalog entry left out | never | ban mark |
| Tools (any) | outside the sandbox: a shield-off button alone | Always was answered | until kept in | shield-off + "Writes outside" / "Looser sandbox" / "No sandbox" |
| Tools → Import | refusal ("x: why") | an import skipped some | next import | `ErrorLine`; what came in is a toast |
| Notifications | why a change didn't save | refused | next success | `ErrorLine` with ✕ |
| Shortcuts | nothing | | | |
| First run | step 2 "Pick a folder" and "Git set up: …" line | always / after adding | never | gone: the first chat is in No project; agents only while none is ready |
| Sidebar | project menu's New project / Add folder | always | | the sidebar's + : New project, Open a folder; git set up is a toast |
| New chat | project pill in words, the project you used last | always | | where you are (the sidebar's project, else No project); a folder icon with its name on hover, words only for a place you didn't pick |
| A chat (follow-up) | — | | | no project pill (a chat's project is fixed) |
| Copy buttons (sign-in code, commands, code blocks) | silent | | | toast: Copied |
| Tools (rows: Connections, Plugins' parts, Hooks, Skills, Import) | what a server runs or its host, a hook's command and matcher, a repo server's command, Headers and Env; a skill's description and size | always | never | gone (the user, 2026-11-30): a row is its name, kind icon, which agents and its state marks; a skill's description and Import's command on the name's hover; the full command stays in the config file ("Open config file") |
