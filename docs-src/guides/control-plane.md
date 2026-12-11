---
title: Control plane
summary: The local web app for connections, passwords, clients and updates, and the mcp-for-i control commands that start, stop and auto-start it.
---

The control plane is a small web app that runs on your own computer at `http://127.0.0.1:3980`. It is where a person, not the agent, sets things up: connections and their passwords, the access policy, registration with MCP clients, and updates.

It is a separate program from the MCP server. Your MCP client starts the server when it needs it; the control plane runs only when you start it, or at login if you enable that. The agent does not need the control plane to be running.

## Commands

```bash
mcp-for-i control            # start in the background if needed, open the browser
mcp-for-i control status     # is it running, and where
mcp-for-i control stop       # stop it
mcp-for-i control restart    # stop and start again in the background
mcp-for-i control enable     # start it automatically at login
mcp-for-i control disable    # stop starting it at login
mcp-for-i control help       # list the commands
```

| Command | What it does |
| --- | --- |
| `open` (the default) | Starts the control plane in the background if it is not running, then opens it in your browser. Where no browser can be opened, prints the URL. |
| `serve` | Runs the control plane in the foreground of this terminal until Ctrl+C. Useful to see its output. |
| `status` | Prints the URL, the platform, whether it is running, and whether start at login is enabled and how. |
| `stop` | Stops the running control plane. If start at login is enabled, it says so: the control plane will come back at the next login. |
| `restart` | Stops it and starts it again in the background. Use after updating from the command line. |
| `enable` | Registers start at login for your user. |
| `disable` | Removes that registration. |

`mcp-for-i-control` is the same program under its own name. Its default is `serve` (foreground) instead of `open`, and it takes the same subcommands: `mcp-for-i-control status`, `mcp-for-i-control stop` and so on.

### Start at login

`enable` uses your operating system's own mechanism. Nothing needs administrator rights.

| OS | What `enable` creates |
| --- | --- |
| Windows | `mcp-for-i-controlplane.cmd` in your Startup folder (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`) |
| macOS | A LaunchAgent, `~/Library/LaunchAgents/com.mcpfori.controlplane.plist` |
| Linux | A systemd user service, `~/.config/systemd/user/mcp-for-i-controlplane.service` |
| WSL and others without systemd | A marked block in `~/.bashrc` that starts it when you open a shell |

`disable` removes exactly what `enable` created.

### Address and port

| Variable | Default |
| --- | --- |
| `MCP_FOR_I_CONTROL_HOST` | `127.0.0.1` |
| `MCP_FOR_I_CONTROL_PORT` | `3980` |

Change the port if 3980 is taken. Keep the host on `127.0.0.1`.

## Security

The control plane stores passwords and changes policies, so it is locked to your own machine:

- It listens on `127.0.0.1` only.
- Requests must come with the right `Host` header, which blocks web pages that try to reach it through DNS tricks.
- Every API call must carry the token in `controlplane.token` (in the configuration folder), which only the page it serves can read. Other websites in your browser cannot call it.
- Request bodies are limited to 1 MB.

## Pages

### Overview

- The installed version and the newest version on npm.
- Whether the control plane starts at login.
- **Password storage**: persistent (an OS keychain) or session-only, with the reason. A session-only warning means password connections will not work from the agent; see [Install](guide:install).
- **Active sessions**: the sessions held by the MCP server that last wrote its snapshot, with state and idle time.
- **Live 5250 screens**: open 5250 sessions, with a link to watch or type in each one.

### Connections

The list of saved connections with the result of their last test. For each one you can edit, test, rename, change the password or delete. **Add connection** opens the same form empty.

| Field | What it sets |
| --- | --- |
| Name | The connection name. |
| Username, Host, SSH port | How to reach and sign on. |
| Password | Stored in the OS keychain. Leave it empty to keep the saved one. |
| Private key path | Full path of an OpenSSH private key on this computer. |
| Access policy | `read-only`, `guarded` or `power-user` (the policy `profile`). |
| Current library, Library list | `currentLibrary` and `libraryList` settings. |
| Session overrides | Idle minutes, health-check seconds and reconnect attempts for this connection only. |

**Test connection** looks up the host, opens the port, checks the host key against `known_hosts.json`, signs on once and signs off. It writes nothing on the IBM i and does not record a new host key. It explains each failure in plain words; see [Troubleshooting](guide:troubleshooting). After a rejected password it will not try that password again for 15 minutes, so repeated tests cannot disable the profile.

Changing the host, port or user of a connection with a saved password asks for the password again. Renaming moves the saved password to the new name. Deleting removes the password from the keychain.

The form does not cover every setting. Policy lists, the approval mode, `readOnlyMode`, the Mapepire settings and the rest are set in `config.json`; see [Configuration](guide:configuration).

### Clients

Registers the MCP server with Codex, Claude Code and VS Code by running their own `mcp add` commands, and shows copy-ready configuration for any other client. See [Connect your agent](guide:connect-your-agent).

### Settings

Global session defaults for every connection: idle timeout (1 to 1440 minutes), health-check interval (5 to 300 seconds) and reconnect attempts (1 to 5). A connection's own overrides win.

### Runtime

**Update MCP** updates the package:

- Installed from npm: runs `npm install -g mcp-for-i@latest`. On Windows a separate updater stops the control plane, installs, and starts it again; the page reconnects when it is back.
- Running from a git checkout: `git pull --ff-only` on the current branch, then `npm install` and `npm run build`.

The control plane compares the installed version with `npm view mcp-for-i version` to tell you when an update exists. After an update, restart your MCP clients so they start the new server.

**Update Skills** installs or updates agent skills, the instruction files some clients load to work better with IBM i tools. It clones or pulls a git repository into the `skills` folder of the package:

| Field | Default |
| --- | --- |
| Repository | `https://github.com/ashishthomas2202/mcp-for-i-skills.git` (or `MCP_FOR_I_SKILLS_REPO`) |
| Branch | `main` (or `MCP_FOR_I_SKILLS_BRANCH`) |

Only `https://`, `ssh://` and `user@host:path` repository addresses are accepted. The npm package comes with a `skills` folder. If the folder exists but is not a git clone, it is moved aside as a backup before the clone. In a source checkout the folder belongs to the checkout: the update is refused, and you update it with `git pull` there.

**Background service** turns start at login on or off, like `mcp-for-i control enable` and `disable`.

**Activity log** shows the output of the last update jobs. Updates run in the background; the page polls for their status.

## Common tasks

| Task | Where |
| --- | --- |
| Add a system | Connections, **Add connection** |
| Change a password after it expired on the IBM i | Connections, edit the connection, type the new password |
| Make a production connection read-only | Connections, edit, Access policy **read-only** |
| See which sessions are open | Overview, Active sessions |
| Watch the agent drive a 5250 screen | Overview, Live 5250 screens |
| Register the server with a new client | Clients |
| Update to the newest version | Runtime, **Update MCP** |
