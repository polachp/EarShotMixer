@AGENTS.md

## For Claude Code

- AGENTS.md is the source of truth. Put rules there; only what concerns Claude Code alone belongs here.
- After a change to `app/src`, use the `verify-earshotmixer` skill and open the screenshots it writes.
- The `earshotmixer` MCP tools control the installed app, so `set_eq`, `use_preset` and the like change what the user hears. Never use them to test a change, and ask before any call that sets something.
- Run `check.ps1` with `pwsh -File check.ps1` from the Bash tool too. On a cold `target/` it takes longer than the tool's default timeout of 2 minutes.
