# Plugin commands in worker chats

## Verification

The Linux cloud checkout ran an offline fixture based on `f5bfb60`. The fixture installs a local plugin and
turns on its command and skill. The skill appears in every generated worker folder, proving the run
received the tested plugin. On all four worker agents, the command is absent both from the folder and
from the chat's command picks. The plugin catalog reports Claude Code and Grok Build as native placements.

The fixture exercises daemon run preparation and prompt picks. It makes no model calls. The provider-side
behavior of a command installed directly into an agent was outside this check.

## Evidence

[Fixture command and output](verification.txt)

## Design Lab

This verification leaves the design and app behavior unchanged. The existing Plugins example labels the
command as native to Claude Code and Grok Build, matching the catalog's placement data. The test shows the
gap between that data and delivery to worker chats.
