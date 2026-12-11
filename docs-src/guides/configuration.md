---
title: Configuration
summary: Reference for every connection setting, policy key, environment variable and file that mcp-for-i reads.
---

Most people never edit configuration by hand: the control plane covers connections, passwords, the access policy, the library list and session timings. This page is the full reference for everything else.

## Where configuration lives

All files are in the mcp-for-i configuration folder:

| OS | Folder |
| --- | --- |
| Windows | `%APPDATA%\mcp-for-i` |
| macOS | `~/Library/Application Support/mcp-for-i` |
| Linux and WSL | `$XDG_CONFIG_HOME/mcp-for-i`, or `~/.config/mcp-for-i` |

| File | What it holds |
| --- | --- |
| `config.json` | Connections, global settings and custom actions. No passwords. |
| `config.json.lock` | Short-lived lock taken while the file is written. A lock older than 30 seconds is treated as stale. |
| `known_hosts.json` | Pinned SSH host keys and Mapepire TLS certificates, per `host:port`. |
| `known_tls_certs.json` | Pinned TLS certificates of 5250 (Telnet) servers. |
| `controlplane.token` | Random token the control plane's browser page uses to call its own API. |
| `session-state.json` | Snapshot of the open sessions, written by the MCP server for the control plane's Overview. |
| `audit/tool-audit.jsonl` | The audit log: one record per tool call. |
| `ibm-docs/` | Cache of IBM documentation pages. |
| `tn5250-live/` | State of the live 5250 viewer. |

Files are written atomically with owner-only permissions where the OS supports them. Passwords are in the OS keychain under the service name `mcp-for-i`, never in these files.

## config.json

```json
{
  "settings": {
    "sessionIdleMinutes": 30,
    "sqlTransport": "auto"
  },
  "connections": [
    {
      "name": "DEV400",
      "host": "dev400.example.com",
      "port": 22,
      "username": "DEVUSER",
      "settings": { "currentLibrary": "MYLIB", "libraryList": ["MYLIB", "APPLIB"] },
      "policy": { "profile": "guarded" },
      "profiles": [],
      "currentProfile": ""
    }
  ],
  "actions": []
}
```

- `settings`: global defaults for every connection.
- `connections[].settings`: overrides for one connection.
- `connections[].profiles` and `currentProfile`: library-list profiles; see [Profiles, filters and actions](guide:profiles-filters-actions).
- `actions`: custom actions, shared by all connections.

**How settings combine.** For a session, the global `settings` come first, then the connection's `settings` replace any keys they set, then the active profile replaces `currentLibrary`, `libraryList` and `customVariables`. Settings are read when the session opens; reconnect after editing the file.

Changes made through the agent (`ibmi.connections.update`, library-list and profile tools) write the same file.

## Connection fields

| Field | What it does | Default |
| --- | --- | --- |
| `name` | Name used by every tool. Unique. | required |
| `host` | Host name or IP address. | required |
| `port` | SSH port. | `22` |
| `username` | IBM i user profile. | required |
| `privateKeyPath` | Path of an OpenSSH private key on this computer. A leading `~` is your home folder (`~/.ssh/id_ed25519`). No passphrase. | none (password sign-on) |
| `keepaliveInterval` | Milliseconds between SSH keepalive packets. | off |
| `readyTimeout` | Milliseconds allowed for the SSH sign-on. | 20000 |
| `sshDebug` | `true` writes the SSH protocol trace to standard error. | `false` |
| `policy` | Access policy; see below. | `{ "profile": "guarded" }` |

## Connection settings

Each of these can be set globally in `settings` or per connection in `connections[].settings`. Settings marked **protected** cannot be set or changed by the agent; edit `config.json` yourself.

### Libraries and source

| Setting | What it does | Default |
| --- | --- | --- |
| `currentLibrary` | Current library for SQL, CL and actions. Empty: the user profile's own. | `""` |
| `libraryList` | User part of the library list, in order. Empty: the user profile's job description list. Libraries that do not exist are dropped at connect. | `[]` |
| `customVariables` | `{ "name": ..., "value": ... }` pairs, available in actions as `&NAME`. | `[]` |
| `homeDirectory` | Working directory for commands, `&HOME` and `&WORKDIR` in actions. | `"."` (the SSH home) |
| `sourceFileCCSID` | CCSID used when copying a member to a stream file to read it (`DBFCCSID`). A number or a special value such as `*FILE`. | `"*FILE"` |
| `enableSourceDates` | Read members with SQL so sequence numbers and source dates are kept. | `true` |
| `sourceReadMaxBytes` | Largest member a full read returns, in UTF-8 bytes. `0` turns the limit off. Larger members are read by line range. | `2000000` |
| `sourceReadMaxLines` | Largest member a full read returns, in lines. `0` turns the limit off. | `50000` |
| `objectFilters` | Saved object filters, managed with the `ibmi.filters.*` tools. They are stored for clients; the server does not apply them. | `[]` |
| `ifsShortcuts` | Saved IFS paths, managed with the `ibmi.ifs.shortcuts.*` tools. | `[]` |

### SQL

| Setting | What it does | Default |
| --- | --- | --- |
| `sqlTransport` | `auto`: the persistent Mapepire job when it can be opened, QZDFMDB2 otherwise. `mapepire`: Mapepire only, fail when it cannot open. `qzdfmdb2`: never use Mapepire. | `auto` |
| `sqlJobCcsid` | CCSID set on the SQL job (`CHGJOB CCSID`) for QZDFMDB2 calls. | `1208` |
| `mapepireMode` | **Protected.** `daemon`: connect to a Mapepire service on `mapepirePort` over TLS (needs the password). `ssh`: start Mapepire for this session over SSH (needs the jar and Java on the IBM i, no open port). `auto`: daemon when a password is saved, else ssh. | `auto` |
| `mapepirePort` | **Protected.** Port of the Mapepire service. | `8076` |
| `mapepireServerPath` | **Protected.** Path of `mapepire-server.jar` for ssh mode. | `/QOpenSys/pkgs/lib/mapepire/mapepire-server.jar`, then `/opt/mapepire/lib/mapepire/mapepire-server.jar` |
| `mapepireJavaPath` | **Protected.** Java to run it with. | the newest of Java 21, 17, 11 and 8 (64-bit) under `/QOpenSys/QIBM/ProdData/JavaVM` |

In `auto` transport, the first SQL call waits up to 10 seconds for Mapepire to open and uses QZDFMDB2 meanwhile. If Mapepire cannot be opened, the reason is kept (shown by `ibmi.session.status` as `sqlJob.unavailableReason`) and the session uses QZDFMDB2 until it reconnects.

### Safety

| Setting | What it does | Default |
| --- | --- | --- |
| `readOnlyMode` | **Protected.** `true` refuses every operation that changes the system, whatever the policy says. | `false` |
| `tempDir` | **Protected.** IFS folder for temporary files the server creates. | `/tmp` |
| `tempLibrary` | **Protected.** Stored, but not used by the server. | `ILEDITOR` |
| `autoClearTempData` | **Protected.** Stored, but not used by the server. | `true` |

### Sessions

| Setting | What it does | Default |
| --- | --- | --- |
| `sessionIdleMinutes` | Close a session after this many minutes without a tool call. Control plane range 1 to 1440. | `30` |
| `sessionPingSeconds` | Seconds between health checks of an open session. Control plane range 5 to 300. | `15` |
| `sessionReconnectAttempts` | Reconnect attempts after the link drops, 1 to 5. | `2` |

### Jobs

| Setting | What it does | Default |
| --- | --- | --- |
| `testJobTimeoutSeconds` | How long a job started with `ibmi.jobs.runTest` may run, 5 to 3600. | `120` |
| `testJobOnInquiry` | When that job waits on a question: `end` it, or `report` and leave it. | `end` |
| `testJobOnTimeout` | When that job runs out of time: `end` or `report`. | `end` |
| `watchWaitingJobs` | After a tool runs a program, report this user's jobs that wait on a message. | `true` |
| `stuckConnectionJob` | When a call times out because the session's own job waits on a question: `report`, or `end` that job. | `report` |

### 5250

| Setting | What it does | Default |
| --- | --- | --- |
| `tn5250Port` | Telnet port. | `23`, or `992` with TLS |
| `tn5250Tls` | Use TLS. | `true` when the port is 992, else `false` |
| `tn5250DeviceName` | Virtual device name to request. | system-assigned |
| `tn5250Ccsid` | Single-byte EBCDIC code page of the screen text. | `37` |
| `tn5250LiveView` | Serve the live 5250 view on `127.0.0.1`. | `true` |
| `tn5250LiveViewPort` | Preferred port of the live view; another free port is used when it is taken, `0` for any. | `3981` |
| `tn5250AttnWaitMs` | How long Attn and SysReq wait for the host, 250 to 15000 ms. | `2000` |

### Debugging

| Setting | What it does | Default |
| --- | --- | --- |
| `debugPort` | Port of the IBM i Debug Service. | `8005` |
| `debugSepPort` | Port of the service-entry-point listener. | `8008` |

### Global only

| Setting | What it does | Default |
| --- | --- | --- |
| `allowedLocalRoots` | Folders on this computer that file tools may read and write (uploads, downloads, deploys, action outputs). `MCP_FOR_I_ALLOWED_LOCAL_ROOTS` takes precedence. | the server's working folder and your home folder |

## Policy

The `policy` object on a connection decides what is refused and what needs your approval. The control plane sets `profile`; set the rest in `config.json`. The agent cannot change any of it.

| Key | What it does | Default |
| --- | --- | --- |
| `profile` | `read-only`: every change is refused. `guarded`: changes listed in `requireApprovalFor` ask you first. `power-user`: no approvals. | `guarded` |
| `approvalMode` | `prompt`: ask through the MCP client (elicitation); the agent's `approve` is ignored. `agent`: accept `approve: true` from the agent. `host`: for clients that approve each tool call themselves; only critical operations ask. | `prompt` |
| `requireApprovalFor` | Operations that ask under `guarded` (not used in `host` mode). | `["sql.write", "cl.run", "deploy.sync", "ifs.delete", "ifs.write", "qsys.write"]` |
| `denyCommands`, `allowCommands` | CL command names; trailing `*` for generic names. `denyCommands` also stops CL that a tool builds itself (for example `HLDJOB` from `ibmi.jobs.hold`). `allowCommands` concerns the CL the agent writes (`ibmi.cl.run`, actions): with it set, only those run and QSH or PASE commands are refused. | none |
| `denyLibraries`, `allowLibraries` | Library names; trailing `*` allowed. Apply to every library a tool names. | none |
| `denyPaths`, `allowPaths` | Absolute IFS paths; each covers everything below it. | none |
| `alwaysConfirm` | `host` mode: operations that always ask. In `prompt` mode: operations that "allow for this session" never covers. | deletes, ends, moves, renames, shell commands, `deploy.sync` and similar |
| `confirmClCommands` | `host` mode: CL commands that ask; `!` marks exceptions. In `prompt` mode they ask every time. | `DLT*`, `CLR*`, `RMV*`, `RNM*`, `MOV*`, `END*`, `RST*`, authority and system commands, `RUNSQLSTM` |
| `confirmSqlVerbs` | `host` mode: SQL statements that ask, by leading keywords. In `prompt` mode they ask every time. | `DELETE`, `TRUNCATE`, `DROP TABLE`, `ALTER`, `GRANT`, `REVOKE`, `CALL` and others |
| `trustedLibraries` | `host` mode: writes outside these libraries ask. | none (no list: not checked) |

Deny entries always win over allow entries. Matching ignores case.

Example: a development system where the agent may change only `MYLIB` and `APPLIB`, and never delete a library:

```json
"policy": {
  "profile": "guarded",
  "allowLibraries": ["MYLIB", "APPLIB", "QTEMP"],
  "denyCommands": ["DLTLIB", "CLRLIB"]
}
```

> **Note** A connection added by the agent always starts as `guarded` with the default lists.

## Environment variables

Set these in the environment of the process that reads them: the MCP server (in your client's `env` block; see [Connect your agent](guide:connect-your-agent)) or the control plane.

### Passwords and trust

| Variable | What it does | Default |
| --- | --- | --- |
| `MCP_FOR_I_CREDENTIAL_STORE` | `auto`, `keychain` or `session`; see [Install](guide:install). | `auto` |
| `MCP_FOR_I_ACCEPT_NEW_HOSTKEY` | Accept a changed SSH host key or Mapepire certificate. Comma-separated `host:port`, `host` or `SHA256:...` fingerprint; `1`, `true`, `yes`, `all` accept any. | unset |
| `MCP_FOR_I_ACCEPT_NEW_TLSCERT` | The same for 5250 TLS certificates. | unset |

### Sessions and SQL

| Variable | What it does | Default |
| --- | --- | --- |
| `MCP_FOR_I_SESSION_IDLE_MS` | Idle timeout in milliseconds. Applies when `sessionIdleMinutes` is left at its default of 30. | 1800000 |
| `MCP_FOR_I_SESSION_PING_MS` | Health-check interval in milliseconds. Applies when `sessionPingSeconds` is left at its default of 15. | 15000 |
| `MCP_FOR_I_SESSION_RECONNECT_ATTEMPTS` | Reconnect attempts, 1 to 5. Applies when `sessionReconnectAttempts` is left at its default of 2. | 2 |
| `MCP_FOR_I_SQL_CURSOR_TTL_MS` | How long an unfinished paged query result is kept. | 300000 |

A session setting you changed wins over its variable. A setting still at its default (30 minutes, 15 seconds, 2 attempts) gives way to the variable.

### Local files

| Variable | What it does | Default |
| --- | --- | --- |
| `MCP_FOR_I_ALLOWED_LOCAL_ROOTS` | Folders on this computer that file tools may use, separated by `;` on Windows and `:` elsewhere. | `allowedLocalRoots`, else working folder and home |

### Logging and audit

| Variable | What it does | Default |
| --- | --- | --- |
| `MCP_FOR_I_LOG_ENABLED` | `1` or `true` turns on the diagnostic log. | off |
| `MCP_FOR_I_LOG` | Log file path. Setting it turns the log on. | none |
| `MCP_FOR_I_LOG_LEVEL` | `error`, `warn`, `info` or `debug`. Setting it turns the log on. | `info` |
| `MCP_FOR_I_LOG_STDERR` | Any value but `0` turns the log on and writes it to standard error as well as the file. Without a log file the log always goes to standard error. | unset |
| `MCP_FOR_I_AUDIT_ENABLED` | `0` turns the audit log off. | on |
| `MCP_FOR_I_AUDIT_LOG_PATH` | Audit log file. | `<config folder>/audit/tool-audit.jsonl` |
| `MCP_FOR_I_AUDIT_KEY_PATH` | Key used to chain and sign audit records. | `tool-audit.key` next to the audit log |
| `MCP_FOR_I_EVIDENCE_SIGNING_KEY` | Key used to sign compliance reports. | unset |

The same log switches exist as arguments to `mcp-for-i`: `--log`, `--log-stderr`, `--log-level=<level>`, `--log-file=<path>`.

### IBM documentation

| Variable | What it does | Default |
| --- | --- | --- |
| `MCP_FOR_I_IBM_DOCS_SEEDS` | Extra documentation pages to index. | none |
| `MCP_FOR_I_IBM_DOCS_CACHE_DIR` | Cache folder. | `<config folder>/ibm-docs` |
| `MCP_FOR_I_IBM_DOCS_CACHE_TTL_DAYS` | Days before a cached page is fetched again. | `7` |

### Control plane

| Variable | What it does | Default |
| --- | --- | --- |
| `MCP_FOR_I_CONTROL_HOST` | Address the control plane listens on. | `127.0.0.1` |
| `MCP_FOR_I_CONTROL_PORT` | Port. | `3980` |
| `MCP_FOR_I_ROOT_DIR` | Package folder (for the skills folder, updates and client registration). | the installed package |
| `MCP_FOR_I_SKILLS_REPO` | Git repository for **Update Skills**. | `https://github.com/ashishthomas2202/mcp-for-i-skills.git` |
| `MCP_FOR_I_SKILLS_BRANCH` | Branch for **Update Skills**. | `main` |

> **Warning** Do not set `MCP_FOR_I_CONTROL_HOST` to an address other machines can reach. The control plane manages passwords and is meant for your own computer only.
