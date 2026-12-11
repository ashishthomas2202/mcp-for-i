---
title: Install
summary: Install mcp-for-i from npm, check it works, start the control plane, update or remove it, and get password storage working on your OS.
---

`mcp-for-i` is one npm package. It installs two commands:

| Command | What it is |
| --- | --- |
| `mcp-for-i` | The MCP server. Your MCP client starts it; you do not run it by hand. Also takes `control ...`, `--version` and `--help`. |
| `mcp-for-i-control` | The control plane on its own. Same subcommands as `mcp-for-i control`. |

## Before you start

- **Node.js 18 or later**, with npm. Check with `node --version`.
- **Windows, macOS or Linux**, including WSL. Any shell works: PowerShell, cmd, Git Bash, Bash, Zsh.
- **Network access** from this computer to the IBM i's SSH port (22 by default).
- **On Linux and WSL**: the libsecret library and a running Secret Service if you want saved passwords. See "Password storage" below.

## Install from npm

```bash
npm i -g mcp-for-i
```

The package is installed globally so that your MCP clients and the control plane can find it.

## Check that it works

```bash
mcp-for-i --version
mcp-for-i --help
mcp-for-i-control help
```

`--version` prints the installed version. `--help` lists the control commands.

> **Note** Running `mcp-for-i` with no arguments starts the MCP server, which waits silently for a client on standard input. That is normal; press Ctrl+C to stop it. Your MCP client starts it for you.

## Start the control plane

```bash
mcp-for-i control
```

This starts the control plane in the background if it is not running, then opens `http://127.0.0.1:3980` in your browser. Where no browser can be opened (an SSH session, a headless server), it prints the URL instead. Open it yourself.

In the control plane you add connections, type passwords, test a connection and add the server to your MCP clients. The [Quick start](guide:quick-start) walks through it, and [Control plane](guide:control-plane) describes every page and command.

To have the control plane start whenever you log in:

```bash
mcp-for-i control enable
```

## Update

From the command line:

```bash
npm i -g mcp-for-i@latest
```

Or open the control plane, go to **Runtime** and press **Update MCP**. For an npm install it runs the same `npm install -g mcp-for-i@latest`. On Windows the update runs in a separate updater that stops the control plane, installs and starts it again, because Windows locks the files of a running program.

After updating:

1. Restart the control plane if you updated from the command line: `mcp-for-i control restart`.
2. Restart your MCP clients, or reload their MCP servers. A server that is already running keeps the old version until its client starts it again.

To install or go back to a specific version:

```bash
npm i -g mcp-for-i@0.7.0
```

## Uninstall

1. If you want the saved passwords gone too, delete your connections in the control plane first. Deleting a connection removes its password from the OS keychain. Passwords are stored under the service name `mcp-for-i`, one entry per connection name, if you prefer to remove them in the keychain's own tool.
2. Remove the server from your MCP clients (for example `claude mcp remove mcp-for-i` or `codex mcp remove mcp-for-i`, or delete its entry from the client's config file).
3. Stop the automatic start and the running control plane, then remove the package:

```bash
mcp-for-i control disable
mcp-for-i control stop
npm uninstall -g mcp-for-i
```

npm leaves the configuration folder in place. Delete it too if you want nothing left behind:

| OS | Folder |
| --- | --- |
| Windows | `%APPDATA%\mcp-for-i` |
| macOS | `~/Library/Application Support/mcp-for-i` |
| Linux and WSL | `$XDG_CONFIG_HOME/mcp-for-i`, or `~/.config/mcp-for-i` |

It holds `config.json` (connections and settings), `known_hosts.json` (trusted SSH host keys and Mapepire certificates), `known_tls_certs.json` (5250 certificates), `controlplane.token`, the `audit` folder with the tool-call log, the IBM documentation cache and small state files. Keep the `audit` folder if you need the record of what the agent did.

## Supported systems and shells

| Where Node runs | Works from | Passwords stored in |
| --- | --- | --- |
| Windows | PowerShell, cmd, Git Bash | Windows Credential Manager |
| macOS | Terminal, any shell | macOS Keychain |
| Linux | Bash, Zsh and others | Secret Service (for example GNOME Keyring) through libsecret |
| WSL | Bash and others inside the distro | The distro's own Secret Service, not Windows Credential Manager |

What decides the keychain is the Node.js that runs `mcp-for-i`, not the terminal you see. Git Bash on Windows runs Windows Node, so it uses Windows Credential Manager. A Linux Node inside WSL is Linux and uses the Linux Secret Service.

> **Warning** Install and run everything with the same Node. If your MCP client starts `mcp-for-i` with Windows Node and you set up connections in a control plane started from WSL, they read different config folders and different keychains.

## Password storage

Saved passwords go to the OS keychain through the `keytar` module. The control plane writes them; the MCP server reads them when it connects. The **Overview** page of the control plane shows whether storage is persistent (a keychain) or session-only, with the reason.

### Windows and macOS

Nothing to set up. Windows Credential Manager and the macOS Keychain are always there.

### Linux

You need the libsecret library and a Secret Service running in your login session, for example GNOME Keyring or KeePassXC with its Secret Service option. Desktop Linux usually has both. A headless server or container usually has neither; use SSH keys there.

### WSL

WSL does not share Windows Credential Manager with Linux programs. Choose one:

- **Use an SSH key** for the connection. Key-based connections need no stored password. This is the simplest choice.
- **Set up a Secret Service inside the distro** (libsecret and a keyring daemon unlocked in your session).
- **Run mcp-for-i with Windows Node** instead, from PowerShell, cmd or Git Bash, and register that one with your clients.

### When there is no keychain

By default (`MCP_FOR_I_CREDENTIAL_STORE=auto`) a password is then kept only in the memory of the process that received it, and the control plane shows a warning. The control plane and the MCP server are separate processes, so a password typed into the control plane is not visible to the MCP server, and a password connection cannot sign on from the agent. Use an SSH key, or fix the keychain.

`MCP_FOR_I_CREDENTIAL_STORE` sets the behaviour:

| Value | Behaviour |
| --- | --- |
| `auto` (default) | Use the keychain; fall back to process memory when it is not usable. |
| `keychain` | Use the keychain only. Saving or reading a password fails with a clear error when it is not usable. |
| `session` | Never use the keychain; keep passwords in process memory only. |

## Running from a git checkout

For contributors, or to try an unreleased change:

```bash
git clone https://github.com/ashishthomas2202/mcp-for-i.git
cd mcp-for-i
npm install
npm run build
node dist/index.js --version
node dist/index.js control
```

Register `node` with the full path of `dist/index.js` in your MCP client (see [Connect your agent](guide:connect-your-agent)). **Update MCP** in the control plane pulls the current branch with `git pull --ff-only`, then runs `npm install` and `npm run build`.

## Next steps

- [Quick start](guide:quick-start): from here to a first answer.
- [Connect your agent](guide:connect-your-agent): register the server with your MCP client.
