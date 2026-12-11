---
title: Connect your agent
summary: Register mcp-for-i with Claude Code, Claude Desktop, Codex, VS Code or any MCP client that starts stdio servers.
---

Your MCP client starts `mcp-for-i` itself and talks to it over standard input and output (stdio). Registering it means telling the client which command to run. You do this once per client.

## The quickest way: the control plane

1. Run `mcp-for-i control` to open the control plane.
2. Open the **Clients** tab.
3. Press the button for your client:
   - **Codex Desktop / CLI**: runs `codex mcp add` for you.
   - **Claude Code**: runs `claude mcp add` at user scope.
   - **VS Code / GitHub Copilot**: runs `code --add-mcp` for your VS Code user profile.
   - **Other MCP Clients**: shows ready-to-copy snippets for every client below, with the exact paths of your install filled in.

One-click setup works only when the client's command (`codex`, `claude` or `code`) is on the PATH of the control plane; otherwise the tab says the command was not found and you use the snippets. The tab also shows whether `mcp-for-i` is already registered there.

The control plane registers the server as your Node.js program plus the full path of the package's `dist/index.js`. That form works the same in every client and on every OS.

## The launch command

There are two ways to write the command. Both start the same server.

| Form | Command | Arguments |
| --- | --- | --- |
| By name | `mcp-for-i` | none |
| By path | `node` | the full path of `mcp-for-i/dist/index.js` |

The by-name form needs the npm global folder on the PATH that the client sees. On Windows `mcp-for-i` is an npm `.cmd` shim, which some clients cannot start directly; if the client reports that it cannot start the server, use the by-path form.

To find the path for the by-path form:

```bash
npm root -g
```

Add `/mcp-for-i/dist/index.js` to what it prints. In the examples below that path is written `<npm-root>/mcp-for-i/dist/index.js`. Replace it with yours; on Windows use forward slashes or doubled backslashes inside JSON.

## Claude Code

```bash
claude mcp add --scope user --transport stdio mcp-for-i -- node <npm-root>/mcp-for-i/dist/index.js
```

`--scope user` makes it available in every project. Check it with:

```bash
claude mcp get mcp-for-i
```

Inside a Claude Code session, `/mcp` lists the connected servers and their tools.

## Claude Desktop

Claude Desktop reads servers from `claude_desktop_config.json`. Open it from the app's settings (**Settings**, then **Developer**, then **Edit Config**) and add an entry under `mcpServers`:

```json
{
  "mcpServers": {
    "mcp-for-i": {
      "command": "node",
      "args": ["<npm-root>/mcp-for-i/dist/index.js"]
    }
  }
}
```

Keep any other servers already in the file. Quit Claude Desktop completely and start it again to load the change.

## Codex (CLI and desktop)

```bash
codex mcp add mcp-for-i -- node <npm-root>/mcp-for-i/dist/index.js
```

Or add it to the Codex config file, `~/.codex/config.toml`:

```text
[mcp_servers."mcp-for-i"]
command = "node"
args = ["<npm-root>/mcp-for-i/dist/index.js"]
```

`codex mcp get mcp-for-i` shows what is registered.

## VS Code with GitHub Copilot

```bash
code --add-mcp "{\"name\":\"mcp-for-i\",\"command\":\"node\",\"args\":[\"<npm-root>/mcp-for-i/dist/index.js\"]}"
```

This adds the server to the `mcp.json` of your VS Code user profile. You can also edit that file yourself (open it with the **MCP: Open User Configuration** command):

```json
{
  "servers": {
    "mcp-for-i": {
      "type": "stdio",
      "command": "node",
      "args": ["<npm-root>/mcp-for-i/dist/index.js"]
    }
  }
}
```

Copilot uses MCP tools in agent mode.

## Any other MCP client

Most clients that start stdio servers take the same JSON shape as Claude Desktop:

```json
{
  "mcpServers": {
    "mcp-for-i": {
      "command": "node",
      "args": ["<npm-root>/mcp-for-i/dist/index.js"]
    }
  }
}
```

If the client asks for a single command line instead, use `node <npm-root>/mcp-for-i/dist/index.js`, or `mcp-for-i` when it is on the PATH.

## Passing environment variables

The server reads a few environment variables (all are listed in [Configuration](guide:configuration)). Set them in the client's entry, for example to widen the folders on your PC that file tools may use and to switch on a log file:

```json
{
  "mcpServers": {
    "mcp-for-i": {
      "command": "node",
      "args": ["<npm-root>/mcp-for-i/dist/index.js"],
      "env": {
        "MCP_FOR_I_ALLOWED_LOCAL_ROOTS": "/home/me/ibmi-projects",
        "MCP_FOR_I_LOG": "/home/me/mcp-for-i.log",
        "MCP_FOR_I_LOG_LEVEL": "info"
      }
    }
  }
}
```

For Claude Code, add `-e NAME=value` before the server name in `claude mcp add`. Logging can also be switched on with arguments after `dist/index.js`: `--log` (to standard error), `--log-level=debug`, `--log-file=<path>`.

## Approval prompts need elicitation

Under the default `guarded` policy, the server asks you before it changes anything: writing a member, running CL, changing data with SQL, deleting an IFS file. It asks through your client with an MCP **elicitation** request, which the client shows as a dialog you accept or decline. The agent's own "approve" counts for nothing.

If your client does not support elicitation, guarded operations are refused with:

```text
Operation 'cl.run' needs the user's confirmation, but this MCP client cannot show confirmation prompts.
Ask the user to run it from a client that supports MCP elicitation, or to set this connection's
approval mode to "agent" in config.json (approve=true is then accepted).
```

Read-only work is not affected. For a client without prompts you can set the connection's `policy.approvalMode` in `config.json`:

- `"agent"`: the agent's `approve: true` is accepted. You then rely on your client's own tool-call confirmation.
- `"host"`: for clients that approve each tool call themselves. Routine changes run without a prompt; only critical ones (deletes, ends, shell commands, writes outside `trustedLibraries` and similar) still ask you.

Both are described in [Configuration](guide:configuration). A prompt waits up to 10 minutes for your answer; after that the operation is refused.

## Check it works

Ask your agent:

```text
List my IBM i connections.
```

It should call [ibmi.connections.list](tool:ibmi.connections.list) and show the connections you saved in the control plane, or an empty list. If the client shows no `ibmi.*` tools, see [Troubleshooting](guide:troubleshooting).

## Several clients at once

Each client starts its own copy of the server, and some start one per chat window. They share `config.json`, the keychain, `known_hosts.json` and the audit log (writes to them are locked so nothing is lost), but each copy has its own sessions: a session opened in one client is not open in another. The control plane's Overview shows the sessions of the copy that wrote last.
