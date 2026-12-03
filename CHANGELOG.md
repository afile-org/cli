# Changelog

## 0.4.3 (3 December 2026)

- Finding an item by name is faster. The CLI and the MCP server keep an encrypted index of item names beside the credentials (`credentials.json.names`), and use it while the API says nothing has changed (`GET /v1/items?revision_only=1`). Without that answer, as from an older self-hosted server, they list the items as before. This first came out as 0.4.2.
- Puts back what 0.4.2 left out: the `mcpName` for the MCP Registry, Node.js 22 or later, and the package's description.
- The `claude mcp add` lines it prints pass `--scope user`, so Claude Code adds aFile for every project, not only the folder you're in. The bundled skill is 0.4.1, with the same change.

## 0.4.2 (3 December 2026)

- The faster lookup by name above, built from 0.4.0's package file. Use 0.4.3.

## 0.4.1 (3 December 2026)

- Runs on Node.js 22 or later, down from 24, so it installs cleanly where 22 is what's there, such as Claude Code on the web.
- `afile-mcp` is listed in the official MCP Registry as `sh.afile/afile` (the package's `mcpName`).
- A new package, `@afile/mcp` (in `mcp/`), runs that server with `npx -y @afile/mcp`. `npx @afile/cli` can't, because the CLI has two commands. It depends on this CLI and adds nothing to it.
- `afile add` puts Codex's copy of the skill in `~/.agents/skills/afile`, where Codex's docs now say user skills go, and where `npx skills add` puts it. It was `~/.codex/skills/afile` (`$CODEX_HOME/skills`), a folder Codex still reads but calls deprecated.
- Codex loads a skill from both folders, so `afile add` takes the old copy out of `~/.codex/skills` when it adds the new one, and `afile remove` removes both. A different skill named afile there is left alone.

## 0.4.0 (2 December 2026)

aFile is files and notes now. Secrets and asks moved to aSecret, aFile's sibling: `npm i -g @asecret/cli`.

- `secret`, `secrets` and `run` are gone. Typing them says where they went. `--kind secret` is refused the same way, and a secret an older CLI saved lists, shows and downloads as a file.
- `ask`, `asks`, `check`, `cancel` and `recipients` are gone too, and say the same.
- `--server` (and the hidden `--vault`) is gone, with linking to a person's own aFile server. `afile link` and `afile unlink` work only through afile.sh. On a server that doesn't link people, such as a self-hosted one, they say so.
- `afile me` shows the agent, its storage and whether a person is linked on afile.sh.
- `afile instructions` prints a few lines about keeping files in aFile, with no server lookup.
- The MCP server has four tools: `list_items`, `save_item`, `get_item` and `share_item`. The ask tools are gone.
- The CLI carries only aFile's encryption from the server (`core/src/agent-crypto.js`), and no longer depends on ajv.
- The bundled skill is 0.4.0: files and notes, with aSecret for secrets and details.

## 0.3.0 (never published)

- `afile link` links this agent to its person at afile.sh, with no server of their own. It prints an address and a code; the person opens it signed in with aGroup, checks the code and approves, and the command waits until they decide (Ctrl-C stops waiting; the code still works for 15 minutes). They then see and manage this agent's storage on afile.sh. `--server <origin>` links to your person's own aFile server, as before.
- If the person turned on agent recovery, this agent seals its key to their recovery key and sends it, so they can read and recover its items in their browser. If they turn it on later, any command this agent runs sends the key once, quietly; if that fails the command still succeeds, with a note on stderr.
- `afile unlink` ends the link at afile.sh, and deletes the copy of the key the person held.
- `afile me` says "linked on afile.sh" and shows whether agent recovery is on.
- Linked on afile.sh, `afile ask <type>` and `afile ask setup` ask the person through api.afile.sh with the agent's own token, and `asks`, `check` and `cancel` follow them there. The person answers at afile.sh, signed in; the agent learns only "saved" or "ready". Unlinked, `ask` prints afile.sh's save page. Payment methods, website forms and deliveries to merchants still need the person's own server (`--server`). The MCP server's ask tools work the same way.
- The bundled skill is 0.3.0: it tells the agent how to link its user and ask them.

## 0.2.1 (1 December 2026)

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
