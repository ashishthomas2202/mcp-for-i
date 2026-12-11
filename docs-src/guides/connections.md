---
title: Connections
summary: Saved connections, where they are kept, passwords and SSH keys, host key and certificate pinning, sessions with keepalive and reconnect, and working with several systems.
---

A **connection** is a saved description of one IBM i system and one user: a name such as `DEV400`, the host, the SSH port, the user profile, how to sign on, and the settings and policy for that system. A **session** is an open SSH connection to it, held by the MCP server while the agent works.

You set connections up once. After that the agent only ever refers to them by name.

## What you can ask

| Ask | What the agent uses |
| --- | --- |
| "Which IBM i systems do I have?" | [ibmi.connections.list](tool:ibmi.connections.list) |
| "Connect to DEV400." | [ibmi.connect](tool:ibmi.connect) |
| "Is my session to DEV400 still alive? Is it using Mapepire?" | [ibmi.session.status](tool:ibmi.session.status) |
| "Keep DEV400 open, I will be back in half an hour." | [ibmi.session.keepalive](tool:ibmi.session.keepalive) |
| "Which sessions are open?" | [ibmi.session.list](tool:ibmi.session.list) |
| "Add a connection TEST400 to test400.example.com as DEVUSER using my SSH key." | [ibmi.connections.add](tool:ibmi.connections.add) |
| "Close the DEV400 session." | [ibmi.disconnect](tool:ibmi.disconnect) |

## Adding a connection

There are two ways.

**In the control plane** (recommended). Run `mcp-for-i control`, open **Connections**, press **Add connection**. Here you can type the password, choose the access policy, set the current library and library list, override the session timings, and press **Test connection** before saving. The [Quick start](guide:quick-start) walks through the form.

**Through the agent.** Ask it to add the connection; it calls [ibmi.connections.add](tool:ibmi.connections.add):

```json
{
  "name": "TEST400",
  "host": "test400.example.com",
  "username": "DEVUSER",
  "privateKeyPath": "~/.ssh/id_ed25519",
  "settings": { "currentLibrary": "MYLIB" }
}
```

The agent cannot set a password, a policy, or the safety settings (`readOnlyMode`, `tempDir`, `tempLibrary`, `autoClearTempData`, `mapepire*`). A connection it adds gets the default `guarded` policy. If it uses a password, add the password in the control plane afterwards.

## Where connections are kept

Connections, global settings and custom actions live in one file, `config.json`, in the mcp-for-i configuration folder:

| OS | Folder |
| --- | --- |
| Windows | `%APPDATA%\mcp-for-i` |
| macOS | `~/Library/Application Support/mcp-for-i` |
| Linux and WSL | `$XDG_CONFIG_HOME/mcp-for-i`, or `~/.config/mcp-for-i` |

A connection entry looks like this:

```json
{
  "name": "DEV400",
  "host": "dev400.example.com",
  "port": 22,
  "username": "DEVUSER",
  "settings": {
    "currentLibrary": "MYLIB",
    "libraryList": ["MYLIB", "APPLIB"],
    "sessionIdleMinutes": 60
  },
  "policy": { "profile": "guarded" },
  "profiles": [
    { "name": "orders", "currentLibrary": "MYLIB", "libraryList": ["MYLIB", "APPLIB"] }
  ],
  "currentProfile": "orders"
}
```

You can edit the file by hand. The control plane, the MCP server and the agent all change it under a lock file (`config.json.lock`) and write it atomically, so they do not overwrite each other. If the file cannot be parsed, it is never overwritten: a copy is saved as `config.json.corrupt-<time>` and every operation fails with an error naming the file until you fix it.

Some fields can only be set in the file: the policy lists and approval mode (the control plane sets only the profile), the safety settings, and three SSH fields on the connection itself:

| Field | What it does |
| --- | --- |
| `keepaliveInterval` | Milliseconds between SSH keepalive packets. Unset: no SSH keepalive packets (the session health check still runs). |
| `readyTimeout` | Milliseconds to wait for the SSH sign-on to finish. Unset: the SSH library's default of 20 seconds. |
| `sshDebug` | `true` writes the SSH protocol trace to the server's standard error. For diagnosing sign-on problems only. |

## Passwords and SSH keys

**Passwords** are never written to `config.json`. The control plane stores them in the OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service) under the service `mcp-for-i` and the connection's name. The MCP server reads the password from there each time it connects. See [Install](guide:install) for the keychain on each OS and what happens without one.

To change a password, edit the connection in the control plane and type the new one. Changing the host, port or user of a connection that has a saved password also requires typing the password again, so a saved password can never be sent to a different system. Renaming a connection in the control plane moves its password to the new name.

**SSH keys** need no keychain:

- Put the public key in `~/.ssh/authorized_keys` of the user's home directory on the IBM i, with the permissions sshd requires.
- Give the path of the private key on your PC as **Private key path**. A leading `~` is your home folder.
- The key must not have a passphrase; there is no way to supply one.

A key connection can also have a password saved. It is used where only a password works: the Mapepire service (`mapepireMode` `daemon`), 5250 sign-on and debugging.

## Host key pinning

The first time the server connects to a host, it records the SSH host key's fingerprint (`SHA256:...`) for that `host:port` in `known_hosts.json` in the configuration folder. Every later connection must present the same key. If it does not, the connection is refused before any password is sent:

```text
SSH host key for dev400.example.com:22 has changed. Stored SHA256:..., server presented SHA256:....
This can mean a man-in-the-middle attack, so the connection was refused.
```

**Test connection** in the control plane reports the key as new, trusted or changed, but does not record it. The first real connection from the agent does.

When the change is expected (the system was rebuilt, or its SSH keys were regenerated):

1. Compare the new fingerprint with the one on the IBM i: run `ssh-keygen -lf` on the host key `.pub` file in the IBM i's OpenSSH `etc` directory.
2. Then either remove the host's entry from `known_hosts.json`, or set `MCP_FOR_I_ACCEPT_NEW_HOSTKEY` in the environment of the MCP server for one start and connect again. Its value is a comma-separated list of `host:port`, `host`, or the new `SHA256:...` fingerprint. `1`, `true`, `yes` or `all` accept any host; avoid those.

A damaged `known_hosts.json` is never reset: connections fail until you fix or remove it.

### Certificate pinning

The same trust-on-first-use rule covers two TLS connections:

- **Mapepire service** (`mapepireMode` `daemon`). A certificate from a public CA is checked the normal way. Mapepire's own self-signed certificate (or a private CA) is pinned per `host:port` under `certificates` in `known_hosts.json`, and a different one later is refused. Accept an expected change with `MCP_FOR_I_ACCEPT_NEW_HOSTKEY`, using the Mapepire port. In `auto` transport mode a refused certificate only means SQL falls back to QZDFMDB2; `ibmi.session.status` shows why.
- **5250 over TLS** (port 992). The Telnet server's certificate is pinned in `known_tls_certs.json`. Accept an expected change with `MCP_FOR_I_ACCEPT_NEW_TLSCERT`, which takes the same kinds of values.

## Sessions

A session starts when the agent calls [ibmi.connect](tool:ibmi.connect), or when any tool is called with a `connectionName` that is not open yet. On connect the server signs on, reads the user's library list from the system, checks that the configured libraries exist (dropping any that do not) and notes which helper programs are installed in PASE.

**The active connection.** The last connection opened is the active one. Tools called without `connectionName` use it. When the active session is closed there is no active connection; the server never quietly moves to another open session, so a call without `connectionName` then fails with `No active connection. Call ibmi.connect or pass connectionName.`

**Settings are read at connect time.** The connection's settings, active profile and policy are taken when the session opens. If you change them in the control plane or in `config.json` while a session is open, disconnect and connect again for them to apply. (Tools that change the library list or a profile update the open session themselves.)

**The SQL job.** The persistent Mapepire SQL job is not started at connect time but on the first SQL call. [ibmi.session.status](tool:ibmi.session.status) shows its state under `sqlJob`.

### Idle timeout, health checks and reconnect

| Setting | Default | What it does |
| --- | --- | --- |
| `sessionIdleMinutes` | 30 | A session not used by any tool for this long is closed. |
| `sessionPingSeconds` | 15 | How often an open session is checked with a small command over SSH. |
| `sessionReconnectAttempts` | 2 | How many times a dropped session is reopened before it is given up (1 to 5). |

Set the defaults on the control plane's **Settings** page, or per connection under **Session overrides** in the connection dialog.

The health check does not count as use. Only tool calls, and [ibmi.session.keepalive](tool:ibmi.session.keepalive), restart the idle timer.

When a check or a tool finds the SSH link broken (a network drop, a timeout, a closed channel), the server reconnects with the same details, waiting a moment between attempts. Tools then carry on. A reconnected session is a new SSH connection: QTEMP, the job log and job changes of the old SQL job are gone, and the configured library list is applied again. If every attempt fails, the session is closed and the call fails with `Failed to reconnect session 'DEV400': <reason>`. An error that is not about the connection marks the session `state: "error"` with the message in `lastError`.

### Closing a session

[ibmi.disconnect](tool:ibmi.disconnect) and [ibmi.session.terminate](tool:ibmi.session.terminate) end the SQL jobs, close SSH and close the connection's 5250 sessions. Sessions also end when the MCP client stops the server, for example when you close the chat.

## Several systems at once

One server can hold sessions to several connections at the same time. Name the system in your request and the agent passes `connectionName` to each call:

```text
Read MYLIB/QRPGLESRC/ORDERS on DEV400 and on TEST400 and tell me what is different.
```

Each session has its own policy, library list and SQL job. A guarded approval you give for one connection does not cover another.

Each MCP client (and often each chat) starts its own server, with its own sessions. They share the saved connections, the keychain, the pinned keys and the audit log.

## Policy in brief

Every connection has a policy, chosen in the control plane as **Read-only**, **Guarded** (the default) or **Power user**, with optional allow and deny lists for CL commands, libraries and IFS paths in `config.json`. The policy decides what is refused and what asks you first. The agent cannot change it. See [Configuration](guide:configuration) for the policy keys.

## Deleting a connection

Delete it in the control plane, or ask the agent ([ibmi.connections.delete](tool:ibmi.connections.delete)). Its session is closed, the entry is removed from `config.json` with its profiles and filters, and its password is removed from the keychain. The pinned host key stays in `known_hosts.json`. Deleting a name that is not a saved connection is an error.
