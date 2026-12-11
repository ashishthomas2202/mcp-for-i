---
title: Introduction
summary: What mcp-for-i is, what an agent can do with it, how the pieces fit together and what you need on the IBM i and on your PC.
---

`mcp-for-i` lets an AI agent work on an IBM i system for you. You ask in plain words, for example "find every program that reads ORDHDR" or "compile MYLIB/QRPGLESRC/ORDERS and show me the errors", and the agent calls the right tools, reads the results and answers.

It is a local [MCP](https://modelcontextprotocol.io/) server: a program that runs on your own computer and gives MCP clients (Claude Code, Claude Desktop, Codex, VS Code with GitHub Copilot and others) a set of IBM i tools. The agent never gets your password. It works through connections you set up yourself, under a policy you choose for each connection.

## What an agent can do with it

About 160 tools cover these areas. Each has its own guide and tool reference.

- **Connections and sessions.** Open and close sessions to saved systems, check their health, read the release, PTF groups and your authorities ([ibmi.session.bootstrap](tool:ibmi.session.bootstrap), [ibmi.system.info](tool:ibmi.system.info)).
- **Source members and libraries.** List libraries, objects, source files and members; read members in full or by line range; create, write, copy, rename and delete members. Writes can check that nobody changed the member since it was read.
- **Search and source analysis.** Search members and IFS files for text, find a member across source files, outline a member and list its dependencies, go from a program and statement number to the source line.
- **IFS.** List, read, write, copy, move and delete stream files; upload and download between your PC and the IFS; compare and sync a local folder with an IFS folder.
- **Compile and build.** Run compile actions against members or stream files and get the errors back from EVFEVENT, grouped by file and line ([ibmi.actions.run](tool:ibmi.actions.run)).
- **SQL and CL.** Run read-only queries with paging, run SQL that changes data, explain a query, run CL commands. With Mapepire installed, all of it runs in one long-lived database job per session.
- **Jobs and operations.** Jobs, job logs and their diagnosis, call stacks, spooled files, subsystems, message queues and replies, locks, object authority, data queues and data areas. A watched test job runs a command in batch and ends it if it hangs on a question.
- **Library lists.** Read and change the library list and current library, and switch between saved library-list profiles.
- **Objects.** Describe, copy, move, rename and delete objects; where-used; program, table and routine details.
- **5250.** A real 5250 session the agent can read and drive, with a live view in your browser where you can watch and type yourself.
- **Journals and audit.** Journal entries and receivers, QAUDJRN security events, and a signed, tamper-evident log of every tool call this server ran.
- **IBM documentation.** Search and open official IBM i documentation for the system's release.

## How the pieces fit

```text
  Your PC                                                IBM i
 +-------------------------------------------+          +------------------------------+
 | MCP client (Claude, Codex, VS Code ...)   |          |                              |
 |        | stdio                            |   SSH    | sshd -> PASE / qsh / system  |
 |        v                                  | -------> | QZDFMDB2 (SQL, one job       |
 | mcp-for-i  (MCP server)                   |          |           per call)          |
 |   reads config.json, known_hosts.json     |          |                              |
 |   reads passwords from the OS keychain    |  SSH or  | Mapepire SQL job (one per    |
 |                                           |  TLS     |   session, optional)         |
 | mcp-for-i control  (control plane, local  | -------> |                              |
 |   web UI on 127.0.0.1:3980)               |  telnet  | Telnet server (5250, opt.)   |
 |   writes config.json and the keychain     | -------> |                              |
 +-------------------------------------------+          +------------------------------+
```

- **The MCP server** (`mcp-for-i`) is started by your MCP client and talks to it over standard input and output. Each client, and often each chat window, starts its own copy. It holds the sessions, checks every tool call against the connection's policy, asks you to confirm guarded operations through the client, and writes an audit record for each call.
- **The control plane** (`mcp-for-i control`) is a small web app on `http://127.0.0.1:3980`. You use it to add connections and type passwords, test a connection, see open sessions and live 5250 screens, add the server to your MCP clients, and update the package and the agent skills. It only answers requests from your own machine. See [Control plane](guide:control-plane).
- **The OS keychain** holds passwords: Windows Credential Manager, the macOS Keychain or the Linux Secret Service. The config file never holds them. The control plane writes them; the MCP server reads them when it connects. See [Connections](guide:connections).
- **SSH** is the only way in. Every command, file transfer and fallback SQL statement goes over one SSH connection per session, signed on as the connection's user. The host key is recorded on first use and checked on every later connection.
- **The Mapepire SQL job** is optional. When the open-source Mapepire server is installed on the IBM i, the server keeps one database job per session, so a library list change, QTEMP and the job log carry over from one call to the next. It starts Mapepire over the existing SSH session or connects to a running Mapepire service. Without it, each SQL call runs in a new QZDFMDB2 job.

## What happens on your system

The agent signs on as the user you configured and can do only what that profile may do. `mcp-for-i` adds three layers of its own:

- A **policy** per connection: `read-only` (nothing that changes the system runs), `guarded` (the default: changes ask you first) or `power-user` (no prompts).
- **Allow and deny lists** for CL commands, libraries and IFS paths.
- An **audit log** of every tool call, with its arguments (secrets removed), result and who approved it.

Under `guarded`, when the agent wants to write a member, run CL or SQL that changes data, delete an IFS file or deploy files, your MCP client shows you what will run and you accept or decline. The agent cannot approve for you, and it cannot change a connection's policy.

> **Note** These checks guard against mistakes. They are not a sandbox. For real limits, use a user profile with only the authority the work needs.

## What you need

### On the IBM i

- **SSH**: the SSH server running (`STRTCPSVR SERVER(*SSHD)`), normally on port 22, and a user profile that can sign on over SSH with a password or a key.
- **PASE and QShell**, which every supported release has. Tools run `qsh`, `system` and `liblist`, and SQL falls back to `QSYS/QZDFMDB2`.
- **IBM i SQL services** (`QSYS2`, `SYSIBMADM`) for many read tools. A release that is current with its PTF groups has them.
- **Optional, recommended: Mapepire** for the persistent SQL job (`yum install mapepire-server`, plus a Java runtime from `/QOpenSys/QIBM/ProdData/JavaVM`). See [Configuration](guide:configuration).
- **Optional**: the open-source `pfgrep`, `grep`, `find` and `setccsid` from `/QOpenSys/pkgs/bin` (used when present), the Telnet server for 5250 sessions (port 23, or 992 with TLS), and the IBM i Debug Service for debugging tools.

### On your PC

- **Node.js 18 or later** and npm.
- Windows, macOS or Linux, including WSL. Any shell: PowerShell, cmd, Git Bash, Bash, Zsh.
- **An OS keychain** for saved passwords. On Linux and WSL that is a running Secret Service (libsecret). Without one, use SSH keys. See [Install](guide:install).
- **Network access** to the IBM i's SSH port (and to the Mapepire port 8076 if you use the Mapepire service).
- **An MCP client.** It must support MCP elicitation to show approval prompts; see [Connect your agent](guide:connect-your-agent).

## Next steps

1. [Install](guide:install) the package.
2. Follow the [Quick start](guide:quick-start) to add a connection and get a first answer.
3. Read [Connections](guide:connections) and [Configuration](guide:configuration) when you want to tune a connection.
