# Changelog

## 0.2.1 (not yet published)

- `afile token --rotate` replaces this agent's token, for example if it leaked. The new token is saved first and the old one stops working on the new one's first use, so a lost reply never locks the agent out. The key doesn't change.
- `afile erase` deletes this agent at aFile with every item, earlier version and link, then forgets it on this machine. It asks first; `--yes` skips the question.
- `--key <uuid>` is listed only on the commands that take it: `save`, `secret`, `share`, `receive` and `ask`.
- Removed code for releases that never shipped: the old command names, the `AFILE_ACCESS_TOKEN` fallback, the newer-skill notice and the negative-number guard.

## 0.2.0 (1 December 2026)

Breaking: protocol draft 0.2, where a person's own aFile server is called a server, not a vault.

- `--vault <origin>` is now `--server <origin>`. `--vault` still works, hidden from help, for this release only.
- `afile mcp` runs the local MCP server over stdio (`claude mcp add afile -- afile mcp`), like `afile-mcp`, which stays. The settings entry it used to print is now `afile mcp --print --host <mcp|claude|gemini|opencode>`.
- Asks send `details.save` and `details.request_setup`, and requests send `AFile-Version: 0.2`.
- The CLI keeps the linked server's origin as `server` in `credentials.json`, and links in a `servers` folder. Credentials and links saved by 0.1 under `vault` keep working.
- Help and the README say plainly that `afile link` and the `ask` commands need your person's own aFile server; api.afile.sh has no sign-in, so it doesn't link people or take asks.
- The bundled skill is 0.2.0.
- MIT License, held by "aFile, part of aGroup" (it was Apache 2.0). The package author is "aFile, part of aGroup".
- `npm run lint` (Biome) and `npm run gate` (lint, type check, tests).
- This changelog.

## 0.1.1 (30 November 2026)

- Help marks the commands that need your own aFile server.
- An agent's default name is "agent", not "assistant".

## 0.1.0 (28 November 2026)

- First release: encrypted storage, secrets, share and receive links, links to a person's aFile server and asks, the skill and the MCP server.
