---
title: Quick start
summary: From nothing to a first answer from your IBM i in about ten steps.
---

This walk-through installs `mcp-for-i`, adds one connection, registers the server with your agent and asks a few first questions. It takes about ten minutes. The examples use a system called `DEV400` at `dev400.example.com`, user `DEVUSER` and library `MYLIB`; use your own.

You need Node.js 18 or later on your PC, and an IBM i user profile that can sign on over SSH.

## 1. Install

```bash
npm i -g mcp-for-i
mcp-for-i --version
```

The second command prints the version. If it says the command is not found, see [Troubleshooting](guide:troubleshooting).

## 2. Open the control plane

```bash
mcp-for-i control
```

Your browser opens `http://127.0.0.1:3980`. If it does not, open that address yourself.

Look at the **Overview** page. If it warns that passwords are kept for this process only, your PC has no usable keychain: use an SSH key in step 3, or see [Install](guide:install) to fix the keychain.

## 3. Add a connection

Go to **Connections** and press **Add connection**. Fill in:

| Field | Example | Notes |
| --- | --- | --- |
| Name | `DEV400` | The name you and the agent use for this system. |
| Username | `DEVUSER` | The IBM i user profile. |
| Host | `dev400.example.com` | Host name or IP address. |
| SSH port | `22` | |
| Password | your password | Stored in the OS keychain only. Leave empty when you use a key. |
| Private key path | `~/.ssh/id_ed25519` | Optional. A full path, or one starting with `~` for your home folder. The public key must be in the user's `~/.ssh/authorized_keys` on the IBM i. |
| Access policy | Guarded | Read-only blocks every change; Guarded asks you before changes; Power user never asks. |
| Current library | `MYLIB` | Optional. |
| Library list | `MYLIB, APPLIB` | Optional. Left empty, the user profile's own list is used. |

> **Tip** Start with **Read-only** on a production system. You can switch to Guarded later.

## 4. Test it

Press **Test connection**. The control plane looks up the host, opens the SSH port, checks the host key, signs on once and signs off. Nothing is written on the IBM i.

- "Connected to dev400.example.com as DEVUSER" means you are ready. A warning appears when the password expires within 14 days.
- Any other answer says what failed and what to check: the host name, the port, SSH not running (`STRTCPSVR SERVER(*SSHD)`), the password or the key. A rejected password is not sent again, because failed sign-ons count toward disabling the profile.

## 5. Save

Press **Save connection**. The connection goes into `config.json` and the password into the keychain. The list shows the result of one more test.

## 6. Register the server with your agent

Open the **Clients** tab and press the button for your client (Claude Code, Codex or VS Code). For Claude Desktop or another client, press **Other MCP Clients** and copy the snippet into the client's configuration. [Connect your agent](guide:connect-your-agent) has every snippet.

## 7. Restart your client

Close and reopen the client, or start a new session, so it starts the server. Check that it lists tools whose names start with `ibmi.` (in Claude Code, type `/mcp`).

## 8. Say hello to the system

Ask:

```text
Connect to DEV400 and tell me what release it runs and what my library list is.
```

The agent calls [ibmi.session.bootstrap](tool:ibmi.session.bootstrap) (or [ibmi.connect](tool:ibmi.connect) first). On this first real connection the server records the system's SSH host key in `known_hosts.json`; from then on a different key is refused.

You get back something like: release 7.5, current library MYLIB, library list MYLIB and APPLIB, policy guarded.

## 9. Ask your first real questions

Each of these only reads, so none asks for approval:

| Ask | What the agent uses |
| --- | --- |
| "List the source files in MYLIB, then the RPGLE members in QRPGLESRC." | [ibmi.qsys.sourcefiles.list](tool:ibmi.qsys.sourcefiles.list), [ibmi.qsys.members.list](tool:ibmi.qsys.members.list) |
| "Read MYLIB/QRPGLESRC/ORDERS and explain what it does." | [ibmi.source.inspect](tool:ibmi.source.inspect), [ibmi.qsys.members.read](tool:ibmi.qsys.members.read) |
| "Find every member in MYLIB that mentions ORDHDR." | [ibmi.search.members](tool:ibmi.search.members) |
| "How many rows are in APPLIB/ORDHDR, and what are its columns?" | [ibmi.sql.query](tool:ibmi.sql.query), [ibmi.tables.describe](tool:ibmi.tables.describe) |
| "Are any of my jobs waiting on a message?" | [ibmi.jobs.waiting](tool:ibmi.jobs.waiting) |
| "Which PTF groups are behind, and is Mapepire installed?" | [ibmi.system.info](tool:ibmi.system.info) |

## 10. See an approval

Ask for a change on a test library, for example:

```text
Compile MYLIB/QRPGLESRC/ORDERS with CRTBNDRPG and show me any errors.
```

Under the Guarded policy your client shows a prompt before anything runs. It names the connection, the tool and what will run. Accept to let it go ahead, or decline to stop it. For some kinds of change the prompt offers to allow that kind on this connection until the server restarts.

If instead you get an error saying the client cannot show confirmation prompts, your client does not support MCP elicitation; see [Connect your agent](guide:connect-your-agent).

## Where next

- [Connections](guide:connections): SSH keys, host keys, sessions, several systems at once.
- [Profiles, filters and actions](guide:profiles-filters-actions): switch library lists, save your own compile commands.
- [Configuration](guide:configuration): every setting and environment variable.
- [Troubleshooting](guide:troubleshooting): when something does not work.
