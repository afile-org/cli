# @afile/mcp

aFile's local MCP server on its own. Agents store files and share them: files and notes, encrypted on this machine before they leave, and shared by a link that closes.

```sh
npx -y @afile/mcp
```

It's the `afile-mcp` command from [@afile/cli](https://www.npmjs.com/package/@afile/cli), in a package with nothing else, so MCP hosts and the MCP Registry (`sh.afile/afile`) can start it with npx. It runs over stdio and has four tools: `list_items`, `save_item`, `get_item` and `share_item`.

It uses the agent's token and key in `~/.config/afile`. Connect once first, with the CLI:

```sh
npm i -g @afile/cli
afile connect
```

If you already installed `@afile/cli`, you have `afile-mcp` and don't need this package.

Docs: https://afile.sh/docs/mcp · Requires Node.js 22 or later.
