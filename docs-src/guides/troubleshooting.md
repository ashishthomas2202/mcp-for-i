---
title: Troubleshooting
summary: The messages you are most likely to see when connecting, signing on, running SQL or making changes, what causes each one and how to fix it.
---

Start with two checks:

1. In the control plane (`mcp-for-i control`), open **Connections** and press **Test connection**. It checks name lookup, the port, the host key and the sign-on separately, and says which step failed.
2. Ask the agent "What is the status of my DEV400 session?" It calls [ibmi.session.status](tool:ibmi.session.status), which shows the session state, its last error and why the persistent SQL job is or is not in use.

For more detail, turn on the server log in your client's configuration (`MCP_FOR_I_LOG` with a file path, `MCP_FOR_I_LOG_LEVEL` set to `debug`) and restart the client. See [Configuration](guide:configuration).

## The agent does not see the tools

| Symptom | Cause | Fix |
| --- | --- | --- |
| No `ibmi.*` tools in the client | The client was not restarted after registration, or the entry is wrong. | Restart the client. In Claude Code run `claude mcp get mcp-for-i`; in Codex `codex mcp get mcp-for-i`. Check the path to `dist/index.js` exists. |
| `mcp-for-i: command not found` | The npm global folder is not on the PATH the client or shell uses. | Register the server as `node` plus the full path of `dist/index.js` (find it with `npm root -g`). See [Connect your agent](guide:connect-your-agent). |
| Client says the server could not start on Windows | Some clients cannot start npm's `.cmd` shim. | Use the `node` plus path form. |
| Tools work in one client but a session opened there is unknown in another | Each client starts its own server with its own sessions. | Connect again from the other client. Saved connections are shared. |

## Cannot connect

These come from **Test connection** and from connecting through the agent.

| Message | Cause | Fix |
| --- | --- | --- |
| `Host dev400.example.com was not found.` | The name does not resolve from this computer. | Check the spelling. Connect the VPN, or use the IP address. |
| `dev400.example.com refused a connection on port 22.` | Nothing listens on that port. | Start SSH on the IBM i: `STRTCPSVR SERVER(*SSHD)`. Check the port in the connection. |
| `No answer from dev400.example.com on port 22.` | The system is down, or a firewall or VPN drops the traffic. | Check the system is up and the port is open from your network. |
| Answer says the server is not an SSH server | Another service listens on that port. | Use the IBM i's SSH port. |
| `The private key ... could not be read on this computer.` | Wrong path, or no permission. | Give the full path, or one that starts with `~/` for your home folder. `~user` is not understood. |
| Sign-on rejected, using a key | The public key is not authorized for the user. | Add it to `~/.ssh/authorized_keys` in the user's home on the IBM i, with permissions sshd accepts. Keys with a passphrase are not supported. |
| Sign-on rejected, using a password | Wrong password, disabled profile or expired password (the IBM i gives the same answer for all three). | Check with a 5250 sign-on. Save the right password in the control plane. |
| Password was rejected before and is not sent again | **Test connection** saw this password fail in the last 15 minutes. | It holds back so repeated tests cannot reach `QMAXSIGN` and disable the profile. Fix the password and test again. |
| Password expired | The profile's password has expired. | Change it on the IBM i (for example with a 5250 sign-on), then save the new one in the control plane. |
| No password and no key | The connection has neither. | Add a password in the control plane, or a private key path. |
| `Unknown connection: DEV400` | No saved connection by that name. Names are case-sensitive. | Ask "list my IBM i connections" and use the exact name. |
| `Direct credential/host arguments are disabled.` | The agent tried to pass a host or password to `ibmi.connect`. | Save the connection in the control plane and connect by name. |
| `No active connection. Call ibmi.connect or pass connectionName.` | No session is active: none opened yet, or the active one was closed or timed out. | Name the system in your request, or ask the agent to connect. |
| `Failed to reconnect session 'DEV400': ...` | The link dropped and every reconnect attempt failed. | Check the network and the system, then connect again. Raise `sessionReconnectAttempts` (up to 5) on unstable links. |

## Host key or certificate changed

```text
SSH host key for dev400.example.com:22 has changed. Stored SHA256:..., server presented SHA256:....
This can mean a man-in-the-middle attack, so the connection was refused.
```

**Cause.** The system presents a different SSH host key from the one recorded the first time. Expected after a reinstall, a new partition behind the same name, or regenerated SSH keys. Otherwise something may be intercepting the connection.

**Fix.** Confirm the change with your system administrator, or compare the fingerprint with the host key on the IBM i (`ssh-keygen -lf` on the host key `.pub` file in the IBM i's OpenSSH `etc` folder). Then either remove the `dev400.example.com:22` entry from `known_hosts.json` in the configuration folder, or start the MCP server once with `MCP_FOR_I_ACCEPT_NEW_HOSTKEY=dev400.example.com:22` and connect. Remove the variable afterwards. No password is sent while the key does not match.

| Message | Fix |
| --- | --- |
| `TLS certificate for dev400.example.com:8076 has changed...` | The Mapepire service certificate changed. Same steps, with `MCP_FOR_I_ACCEPT_NEW_HOSTKEY=dev400.example.com:8076`. In `auto` transport SQL meanwhile uses QZDFMDB2. |
| 5250 TLS certificate changed | Remove the entry from `known_tls_certs.json`, or set `MCP_FOR_I_ACCEPT_NEW_TLSCERT`. |
| `Known hosts file ... is not valid JSON. Fix or remove it before connecting.` | The file was damaged or hand-edited. Fix the JSON, or delete the file; every system's key is then recorded again on its next connection. |

## No keychain, or the password is not found

| Symptom | Cause | Fix |
| --- | --- | --- |
| Overview says passwords are kept for this process only | No usable OS keychain. Common on WSL, headless Linux and containers. | Use an SSH key; or set up libsecret and a Secret Service; on WSL, run mcp-for-i with Windows Node. See [Install](guide:install). |
| Test connection works in the control plane, but the agent's connect fails to sign on | The password is only in the control plane's memory. The MCP server is a different process and cannot see it. | Same as above. Setting `MCP_FOR_I_CREDENTIAL_STORE=keychain` makes this fail loudly at save time instead. |
| `WSL could not access a persistent Linux Secret Service keychain...` | WSL has no running Secret Service. | Use an SSH key, configure libsecret in WSL, or run from Windows. |
| `MCP_FOR_I_CREDENTIAL_STORE=keychain is set, but the OS keychain could not ...` | Keychain-only mode, and the keychain failed. | Fix or unlock the keychain, or unset the variable. |
| Passwords saved in WSL are not seen by a client on Windows (or the other way round) | Windows Node and WSL Node have separate config folders and keychains. | Use one Node for both the control plane and the MCP client. |

## SQL job not available (Mapepire)

The server prefers one persistent Mapepire database job per session. In the default `auto` transport, when it cannot open one, SQL still works through QZDFMDB2 (a new job per call), and `ibmi.session.status` shows the reason under `sqlJob.unavailableReason`. QTEMP and library-list changes then do not carry over between calls.

| Reason | Cause | Fix |
| --- | --- | --- |
| `mapepire-server.jar not found (...)` | Mapepire is not installed. | On the IBM i: `yum install mapepire-server`. Or set `mapepireServerPath`. |
| `No Java runtime found for Mapepire single mode (set mapepireJavaPath)` | No supported Java under `/QOpenSys/QIBM/ProdData/JavaVM`. | Install an IBM Java licensed option, or set `mapepireJavaPath`. |
| `Mapepire server not reachable on dev400.example.com:8076 (no answer in 4000ms)` | Daemon mode, and the Mapepire service is not running or the port is blocked. | Start the Mapepire service on the IBM i, open the port, or set `mapepireMode` to `ssh`. |
| `The Mapepire server needs a password; this connection has none (use mapepireMode "ssh")` | Daemon mode with a key-only connection. | Set `mapepireMode` to `ssh`, or save a password too. |
| `Mapepire SQL job could not be opened (sqlTransport is "mapepire"): ...` | `sqlTransport` is `mapepire`, so there is no fallback. | Fix the reason given, or set `sqlTransport` to `auto`. |
| Mapepire job uses `cli` technique | The database host server is not running, so Mapepire fell back. | Start it with `STRHOSTSVR SERVER(*DATABASE)` for the faster TCP technique. |

The reason is kept until the session reconnects. After fixing the cause, ask the agent to disconnect and connect again. The Mapepire settings are protected; edit them in `config.json`. [ibmi.system.info](tool:ibmi.system.info) with `sections: ["tools"]` shows whether the jar and Java are installed.

## Timeouts and closed sessions

| Symptom | Cause | Fix |
| --- | --- | --- |
| Session gone after a break, `No active connection` | Idle timeout (30 minutes by default). | Raise `sessionIdleMinutes` in the control plane (Settings, or the connection's Session overrides), or ask the agent to keep the session alive. |
| Test connection times out at sign-on | Slow DNS, network or a busy system. | Set `readyTimeout` (milliseconds) on the connection in `config.json`. |
| Sessions drop through a firewall or VPN | Idle SSH connections are cut. | Set `keepaliveInterval` (milliseconds, for example `30000`) on the connection in `config.json`. |
| A call times out and the session's own job waits on a message | A program the agent ran sent an inquiry message. | Answer it (ask the agent, or use 5250). Set `stuckConnectionJob` to `end` to end such jobs automatically. |
| `Cursor expired: ...` on a paged query | The next page was asked for more than 5 minutes after the last one. | Run the query again, or raise `MCP_FOR_I_SQL_CURSOR_TTL_MS`. |

## Approval not shown

| Message | Cause | Fix |
| --- | --- | --- |
| `Operation 'cl.run' needs the user's confirmation, but this MCP client cannot show confirmation prompts.` | The policy is `guarded` in `prompt` approval mode, and the client does not support MCP elicitation. | Use a client that shows prompts, or set the connection's `policy.approvalMode` to `agent` (the agent's `approve: true` is then accepted) or `host` (for clients that confirm each tool call themselves) in `config.json`. |
| `Operation 'qsys.write' was not confirmed by the user, so it did not run.` | You declined, the prompt was dismissed, or no answer came within 10 minutes. | Ask again and accept. |
| `Operation 'cl.run' requires approve=true under 'guarded' policy.` | Approval mode is `agent` and the agent did not pass `approve: true`. | Tell the agent you approve the operation. |
| `Operation '...' is critical and needs the user's confirmation, but this MCP client cannot show confirmation prompts.` | Approval mode `host`: critical operations always ask the person. | Run it from a client that supports elicitation, or do it yourself on the system. |

The agent cannot approve on your behalf in `prompt` mode, and it cannot change the approval mode.

## Read-only and policy refusals

| Message | Cause | Fix |
| --- | --- | --- |
| `Connection is in read-only mode` | `readOnlyMode` is `true` in the connection's settings. | Intended for systems that must not change. Remove it in `config.json` if the change is wanted. |
| `Blocked by policy (read-only): qsys.write` | The connection's policy profile is `read-only`. | Change the Access policy to Guarded in the control plane, if the change is wanted. |
| `Blocked by policy: ibmi.cl.run (...)` | The command, library or path is on a deny list, or not on an allow list. With `allowCommands` set, QShell and PASE commands are always refused. | Check `denyCommands`, `allowCommands`, `denyLibraries`, `allowLibraries`, `denyPaths` and `allowPaths` in `config.json`. |
| `ibmi.connections.add cannot change readOnlyMode. ...` | The agent tried to set a protected setting or the policy. | Change it yourself in the control plane (policy profile) or in `config.json`. |
| `Changing host, port or username requires entering the password again in the same request` | The agent tried to point a connection with a saved password at another host or user. | Make the change in the control plane and type the password. |

## Configuration problems

| Message | Cause | Fix |
| --- | --- | --- |
| `Config file ... could not be parsed (...). A copy was saved to ...` | The file cannot be parsed. Nothing is written until it is fixed. | Fix the JSON (compare with the copy), or restore a backup. |
| `Invalid sourceFileCCSID setting: ...` | The setting is not a number or a special value. | Use a CCSID such as `37`, or `*FILE`. |
| `Invalid sqlJobCcsid: ...` | Not a whole number between 1 and 65535. | Use for example `1208`. |
| Local file refused, with advice to set `MCP_FOR_I_ALLOWED_LOCAL_ROOTS` | The file is outside the folders file tools may use. | Add the folder to `MCP_FOR_I_ALLOWED_LOCAL_ROOTS` or `allowedLocalRoots`. |
