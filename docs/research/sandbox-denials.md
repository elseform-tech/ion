# What ion's sandbox blocked, read from the OS (2026-11-29)

The user, 2026-11-29: one rule for anything ion's sandbox blocks. "X was blocked by ion's sandbox: <what it tried>.
Allow these?" Allow once, Always or No, for a hook, a local server or an agent's run alike, not special-cased for
Playwright. Allow exactly what was blocked, nothing more. ion's own folders (data, vault, config, cache) are never
offered.

For that, ion has to learn what its sandbox refused **from the OS**, never from the blocked program's text: an agent,
a hook or a server can print "Operation not permitted" or a fake Playwright launch line whenever it likes (#62 had to
trust such text).

## Step 0: can ion read its own denials on macOS?

Yes, reliably, as the normal user, with no extra rights.

### How

- Each deny rule in ion's Seatbelt profile carries a message: `(deny file-write* (subpath "/") (with message
  "ion:<tag>"))`. `(with report)` can't be used: Seatbelt refuses it on a deny ("report modifier does not apply to deny
  action"). It only reports allows. Denials are logged without it.
- The kernel logs every denial to the unified log as `Sandbox: <process>(<pid>) deny(1) <operation> <target>`, with
  the rule's message on the next line of the same entry (`ion:<tag>`).
- ion reads them with one long-lived `/usr/bin/log stream --style ndjson --predicate 'process == "kernel" AND sender
  == "Sandbox" AND eventMessage CONTAINS "ion:"'`. No root, no Full Disk Access needed.
- **Trust.** A program can write to the unified log under its own process name, never under `kernel`. So only the
  kernel's entries are taken, and the tag lives in the profile file in ion's data folder, which every sandboxed
  process is denied. A program can still try things on purpose to get them reported. They really were tried, though,
  and you are the one who answers.
- **Caveat found on the way:** in a process that is already sandboxed (Claude Code's own Bash sandbox while testing),
  `log show` and `log stream` return no Sandbox entries at all, not even other apps'. This explains why the #62
  builder saw "no Sandbox log line for Chrome's abort". ion's daemon isn't sandboxed, so it sees them.

### Measurements (10 runs each, macOS 26, Apple Silicon)

A Node prototype ran each case under `sandbox-exec -f <profile>` with ion's profile shape (`allow default`, ion's
mach-lookup and Apple Events denies, `deny file-write* (subpath "/")` then the allowed paths back, `deny network*`
when noNetwork), a fresh tag per run, and one `log stream` open throughout. Latency is from the sandboxed process's
exit to the tagged entry arriving in the stream (the denial itself happened earlier).

| Case | What ran | Seen | Latency (min / median / max) | Entry |
|---|---|---|---|---|
| File write outside allowed paths | `sh -c 'echo x > ~/ion-sbx-probe.txt'` | 10/10 | 0 / 0 / 1 ms | `bash deny(1) file-write-create /Users/…/ion-sbx-probe.txt` |
| Grandchild process | `sh -c 'sh -c "python3 -c open(…,\"w\")"'` | 10/10 | 0 / 0 / 1 ms | `Python deny(1) file-write-create /Users/…/ion-sbx-gc.txt` |
| mach-lookup | Python `bootstrap_look_up("com.apple.coreservices.launchservicesd")` | 10/10 | 0 / 0 / 1 ms | `Python deny(1) mach-lookup com.apple.coreservices.launchservicesd` |
| Headless Chrome | `Google Chrome --headless=new --dump-dom about:blank` | 10/10 | 0 / 0 / 1 ms | `Google Chrome deny(1) mach-lookup com.apple.coreservices.launchservicesd` |
| Network under noNetwork (remote) | `curl http://93.184.215.14/` | 10/10 | 0 / 0 / 1 ms | `curl deny(1) network-outbound remote:*:80` |
| Network under noNetwork (this computer) | `nc -z 127.0.0.1 22` | 10/10 | 0 / 0 / 1 ms | `nc deny(1) network-outbound remote:*:22` |

Also checked:

- **A burst:** 300 different paths refused in one process gave 300 entries, none dropped.
- **Concurrent runs:** 8 runs at once with 8 tags. Each tag got exactly its own denial.
- **`(deny default (with message …))`:** a `deny default` profile's denials carry the tag too (`process-exec*`,
  `file-read-metadata`). ion's profiles are `allow default`, so this is for completeness.
- **Repeats in one process:** the kernel reports a repeated identical denial (same process, operation and target)
  once. The first entry carries the tag. ion dedupes items anyway.
- **What the OS doesn't say:** a network denial names only the port (`remote:*:80`). The address is masked. So
  "connect to the network on port 80" is the most exact item ion can offer, and its allow is that port
  (`(allow network-outbound (remote ip "*:80"))`).

### Linux

bubblewrap has no denial report: a refused write is just `EROFS`/`EACCES` in the program. On Linux ion keeps #62's
behaviour: the text triggers, and the two server steps (a looser sandbox, then none).

## What ion builds on it

- **Tags.** Each sandboxed start gets a tag: one per hook or server and chat, one per agent run. The denial reader
  (`apps/daemon/src/workspace/denials.ts`) sends each tagged entry to whoever started that tag.
- **Items.** Each denial becomes one plain item:
  - write to `<path>`
  - read `<path>`
  - use macOS service `<name>`
  - connect to the network on port `<n>` (or a local socket's path)
  - start `<program>`

  Items are deduped and kept exact. A path under ion's folders is never offered: "tried to reach ion's files: not
  allowed". LaunchServices' app starting (`com.apple.lsd.*`, the quarantine resolver) and Apple Events are never
  offered either: they would run a program outside any sandbox (task review, 2026-11-21).
- **One question:** "<X> was blocked by ion's sandbox: <items>. Allow these?"
  - **Allow once:** this chat, what it runs now.
  - **Always:** this project, tied to the command or the plugin part's hash. Not offered for unpinned npx/uvx or
    worktree scripts, as in #62.
  - **No:** not asked again in this chat.
- **What an answer adds.** Allowing adds exactly those rules to that thing's profile the next time it starts, after
  ion's own denies are put back (ion's folders stay denied whatever is allowed). A server or hook starts again; an
  agent's run picks it up on its next run ("from its next run").

## Access and the sandbox

The user, 2026-11-29. Every tool call goes through these four steps in this order:

1. **ion's own rules:** ion's files, your secrets, environment dumps, the run's key, and what you said never to.
   These hold in every mode.
2. **Hooks:** your "Before a tool runs" hooks and plugins' PreToolUse hooks. The first refusal stands.
3. **Access:** whether the action may happen. **Auto:** the judge allows it or asks you. **Full:** allowed. This is
   the only step Access changes.
4. **The sandbox:** what the process that runs may touch. It is the same in Auto and Full, with one agreed difference:
   in **Full**, a hook writes as the agent does (no hook write question); in **Auto**, the hook write question is
   asked. Server and agent sandbox questions are asked in both modes.

So:

- Nothing about the sandbox changes step 3. A sandbox answer never allows a call the gate refused (a refused call never
  runs, so nothing is blocked and nothing is asked). Full never skips ion's own rules or hooks.
- An **Always** given in one chat holds for that project whatever the chat's mode. It never turns Auto into Full or
  Full into Auto: it only adds those sandbox rules.
