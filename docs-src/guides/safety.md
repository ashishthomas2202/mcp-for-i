---
title: Safety, policy and approvals
summary: How mcp-for-i decides what the agent may do on your IBM i, when it asks you first, and how to set up a system the agent can only read.
---

mcp-for-i sits between your AI agent and your IBM i. Every tool call passes through the same checks before anything reaches the system. This page explains those checks, so you can decide how much to let the agent do on each connection.

The short version:

- Each saved connection has a **policy**: `read-only`, `guarded` (the default) or `power-user`.
- Under `guarded`, risky operations wait for **your** approval, shown by your MCP client. The agent cannot approve them for you.
- Allow and deny lists can limit commands, libraries and IFS paths on any profile.
- The agent cannot change the policy. You choose the policy profile in the web UI (`mcp-for-i control`); the other policy fields are changed in `config.json`.
- Every call is written to a tamper-evident [audit log](guide:audit-trail) on your PC.

None of this replaces IBM i security. The agent works with the authority of the connection's user profile. The strongest limit you can set is a user profile that cannot do what you do not want done.

## The order of checks

For every tool call, mcp-for-i does this:

1. **Validate the arguments** against the tool's schema. Unknown arguments are refused.
2. **Resource policy**: every library and IFS path named in the arguments is checked against `allowLibraries`, `denyLibraries`, `allowPaths` and `denyPaths`. CL embedded in SQL (lines starting with `@`, `QCMDEXC` calls) is checked against the command lists. This applies to reads too.
3. For tools that change the system:
   1. **`readOnlyMode`**: if the connection setting is on, the call is refused.
   2. **Profile**: under `read-only` the call is refused.
   3. **Command lists**: CL run by `ibmi.cl.run`, actions and the 5250 command line is checked against `allowCommands` and `denyCommands`. CL that a tool builds itself is checked against `denyCommands`.
   4. **Approval**: under `guarded`, the operation may need your approval (see below).
4. **Run** the operation.
5. **Record** the call, its redacted arguments and its outcome in the audit log, whether it ran, failed or was refused.

A refusal at any step stops the call. The agent sees the reason, for example `Blocked by policy: library PAYLIB is in denyLibraries`.

## Policy profiles

The profile is set per connection, in `policy.profile`. A connection without a policy, or with an unknown profile, is `guarded`.

| Profile | Reads | Changes to the IBM i | Approvals |
|---|---|---|---|
| `read-only` | Allowed | Refused, whatever the arguments | None needed |
| `guarded` (default) | Allowed | Allowed after approval for the operations in `requireApprovalFor`; some always ask | Asked of you, or as `approvalMode` says |
| `power-user` | Allowed | Allowed without asking | Only `approve: true` for a few dangerous operations |

The allow and deny lists apply under every profile.

### read-only

Every tool that changes the IBM i calls the same check, and under `read-only` that check refuses: member and IFS writes, `ibmi.sql.execute`, `ibmi.cl.run`, actions, compiles, journal changes, job and spool changes, 5250 key presses and so on.

The operations that always ask under `guarded` (deleting a library, [ibmi.audit.purge](tool:ibmi.audit.purge), deleting journal receivers) are refused too. `approve: true` does not change that.

What `read-only` does not stop, because nothing changes on the IBM i:

- Tools that write files on your PC: [ibmi.audit.export](tool:ibmi.audit.export), [ibmi.compliance.report.generate](tool:ibmi.compliance.report.generate) and downloads. They are limited to the allowed local folders (see "Files on your PC" below).
- A `SELECT` that calls a user-defined function which itself changes data. [ibmi.sql.query](tool:ibmi.sql.query) checks the statement text, not what a function does.

There is also a separate connection setting, `readOnlyMode`. It refuses the same writes at the start of each write tool and in the IBM i content layer. Use both on systems you care about.

### guarded

`guarded` lets the agent change things, but the operations listed in `requireApprovalFor` wait for approval. The default list is:

```json
["sql.write", "cl.run", "deploy.sync", "ifs.delete", "ifs.write", "qsys.write"]
```

| Operation | Covers |
|---|---|
| `sql.write` | [ibmi.sql.execute](tool:ibmi.sql.execute) |
| `cl.run` | [ibmi.cl.run](tool:ibmi.cl.run) in the ILE environment |
| `qsys.write` | Library writes: members, source files, objects, compiles, journals, jobs, spool, data areas, library list changes, and IFS writes under `/QSYS.LIB` |
| `ifs.delete` | [ibmi.ifs.delete](tool:ibmi.ifs.delete) and the source side of an IFS move |
| `ifs.write` | IFS writes outside `/QSYS.LIB`: [ibmi.ifs.write](tool:ibmi.ifs.write), [ibmi.ifs.mkdir](tool:ibmi.ifs.mkdir), [ibmi.ifs.upload](tool:ibmi.ifs.upload), [ibmi.ifs.copy](tool:ibmi.ifs.copy) and the target side of an IFS move |
| `deploy.sync` | Deploy uploads and syncs |

> **Note** A connection whose `config.json` has its own `requireApprovalFor` list keeps that list. If it was written before `ifs.write` joined the default, add `"ifs.write"` to it, or the agent can write, upload and create IFS files outside `/QSYS.LIB` without asking.

Some operations always ask under `guarded`, whatever `requireApprovalFor` says, and never accept "allow for this session":

- Shell commands: `ibmi.cl.run` with `qsh` or `pase`, CL that starts a shell (`QSH`, `STRQSH`, `CALL QP2SHELL` and similar, also inside `SBMJOB` or a `QCMDEXC` string), SQL whose `QCMDEXC` starts a shell or cannot be read, and actions that run shell text.
- Deleting a library with [ibmi.objects.delete](tool:ibmi.objects.delete).
- [ibmi.audit.purge](tool:ibmi.audit.purge) and receiver deletes by [ibmi.journal.receivers.retention](tool:ibmi.journal.receivers.retention).

A library delete and a receiver delete ask once per call.

Operations that are in `requireApprovalFor` but destroy or stop something also ask every time. "Allow for this session" never covers them: see "prompt mode" below.

### power-user

`power-user` runs changes without asking. The allow and deny lists, `readOnlyMode` and the built-in path and library guards still apply. Three operations still need `approve: true` from the agent: deleting a library, purging the audit log and deleting journal receivers. `denyCommands` also stops the CL that tools build themselves. Use `power-user` only where a mistake is cheap.

## Allow and deny lists

All lists are optional and matched without regard to case. A deny entry always wins over an allow entry. An empty allow list means "no restriction".

| List | Entries | Effect |
|---|---|---|
| `denyCommands` / `allowCommands` | CL command names, trailing `*` for generic (`DLT*`). A library qualifier is ignored, so `DLTLIB` also matches `QSYS/DLTLIB`. | `denyCommands` stops a command wherever it comes from, including CL a tool builds itself. With `allowCommands` set, only listed commands run when the agent writes the CL, and `qsh`/`pase` commands are refused because shell text cannot be checked. |
| `denyLibraries` / `allowLibraries` | Library names, trailing `*` allowed (`DEV*`). | Checked for every argument that names a library: `library`, `journalLibrary`, `receiverLibrary`, `objectLibrary`, `libraryList`, qualified `LIB/OBJ` values and `/QSYS.LIB/<lib>.LIB/...` paths. With `allowLibraries` set, `*LIBL` and generic names are refused, because they cannot be checked. |
| `denyPaths` / `allowPaths` | Absolute IFS paths. An entry covers the path and everything below it; `*` matches within one path segment. | With `allowPaths` set, relative paths are refused. |

The command lists apply to [ibmi.cl.run](tool:ibmi.cl.run), the expanded command of [ibmi.actions.run](tool:ibmi.actions.run), text on a recognised `===>` command line in a 5250 session, the object tools and CL embedded in SQL. A `QCMDEXC` call whose command is not a string literal is refused while a command list is set.

> **Note** Tools that build a fixed command of their own are checked against `denyCommands`, not against `allowCommands`. With `denyCommands: ["HLDJOB", "DLTJRNRCV"]`, [ibmi.jobs.hold](tool:ibmi.jobs.hold) and the receiver deletes of [ibmi.journal.receivers.retention](tool:ibmi.journal.receivers.retention) are refused; the same goes for the journal tools (`CRTJRN`, `ENDJRNPF` and so on). An `allowCommands` list does not limit these tools: it is about the CL the agent writes (`ibmi.cl.run`, actions). To keep the agent away from a whole tool, use the profile, the library lists, or IBM i authority.

## Built-in guards

These apply on every profile and cannot be turned off:

- **IFS deletes** refuse empty or relative paths, `..`, wildcards, `/`, any top-level directory, `/home/<user>`, `/QSYS.LIB/<lib>.LIB`, second-level directories under `/QOpenSys` and `/QIBM`, and IBM product and system locations (`/QIBM/ProdData`, `/QSYS.LIB/QSYS.LIB`, `QSYS2`, `QUSRSYS`, `QGPL`). A recursive delete needs a path at least three levels deep, repeated in `confirmPath`. The same guard applies to IFS copy destinations and move sources and targets.
- **System libraries**: the object tools and the member tools (write, create, rename, delete, copy, change) and [ibmi.qsys.sourcefiles.create](tool:ibmi.qsys.sourcefiles.create) refuse to change `QSYS`, `QSYS2`, `QUSRSYS`, `QRECOVERY`, `QSPL`, `SYSIBM` and similar libraries, any name starting with `QSYS` or `#`. Deleting a whole library also refuses any name starting with `Q`, and needs `confirmName` equal to the library name. [ibmi.qsys.libraries.create](tool:ibmi.qsys.libraries.create) refuses the same reserved names, so it cannot create a library whose name starts with `Q` or `#`.
- **Read-only SQL**: [ibmi.sql.query](tool:ibmi.sql.query) accepts exactly one `SELECT`, `WITH` or `VALUES` statement. It refuses `@` CL lines, any `QCMDEXC`, and data-change table references such as `FINAL TABLE (DELETE ...)`.
- **Protected settings**: [ibmi.connections.add](tool:ibmi.connections.add) and [ibmi.connections.update](tool:ibmi.connections.update) refuse to set `policy`, `readOnlyMode`, `tempDir`, `tempLibrary`, `autoClearTempData` or the `mapepire*` settings.
- **Files on your PC**: tools that read or write local files only accept paths inside the allowed local roots (default: the working directory and your home directory). Credential folders such as `~/.ssh` and the mcp-for-i config directory are always refused. Set `MCP_FOR_I_ALLOWED_LOCAL_ROOTS` or `settings.allowedLocalRoots` to change the roots.

## Read-only, changing and destructive tools

Every tool carries the four standard MCP annotations. Your MCP client can use them, for example to run read-only tools without a prompt and to warn before destructive ones.

| Hint | Meaning |
|---|---|
| `readOnlyHint` | The tool only reads, from the IBM i, the local config or the audit log. |
| `destructiveHint` | The tool can delete or overwrite data, end work, or run arbitrary commands. Only meaningful when `readOnlyHint` is false. |
| `idempotentHint` | Calling it again with the same arguments leaves the same end state. |
| `openWorldHint` | The tool reaches outside your IBM i and your PC. |

Of the 160 tools:

| Kind | Count | Examples |
|---|---|---|
| Read-only | 71 | [ibmi.qsys.members.read](tool:ibmi.qsys.members.read), [ibmi.sql.query](tool:ibmi.sql.query), [ibmi.audit.list](tool:ibmi.audit.list) |
| Change things, not destructive | 48 | [ibmi.qsys.members.create](tool:ibmi.qsys.members.create), [ibmi.journal.startPf](tool:ibmi.journal.startPf), [ibmi.libl.add](tool:ibmi.libl.add) |
| Destructive | 41 | [ibmi.qsys.members.write](tool:ibmi.qsys.members.write), [ibmi.cl.run](tool:ibmi.cl.run), [ibmi.sql.execute](tool:ibmi.sql.execute), [ibmi.ifs.delete](tool:ibmi.ifs.delete) |

Two read-only tools are open-world: [ibmi.docs.search](tool:ibmi.docs.search) and [ibmi.docs.open](tool:ibmi.docs.open), which read IBM documentation. 101 tools are idempotent. A tool that mcp-for-i does not list is treated as destructive.

The annotations are hints for the client. mcp-for-i's own checks do not rely on them: the policy is enforced inside each tool. A few tools that only write local files, such as [ibmi.audit.export](tool:ibmi.audit.export), are marked destructive because they can overwrite a file.

## How approval works

Under `guarded`, `policy.approvalMode` decides who approves:

| `approvalMode` | Who approves | The agent's `approve` argument |
|---|---|---|
| `prompt` (default) | You, in a prompt shown by the MCP client | Ignored |
| `agent` | The agent, by passing `approve: true` | Required for guarded operations |
| `host` | The MCP client approves routine operations; you are asked for critical ones | Ignored |

### prompt mode

When an operation needs approval, mcp-for-i sends an MCP elicitation request to the client. The prompt says which connection, which tool, and the arguments that decide what runs, for example:

```text
The agent wants to perform a guarded operation (cl.run) on IBM i connection "DEV400".
Tool: ibmi.cl.run
command: DLTF FILE(APPLIB/ORDWORK)

Accept to let it run. Decline to stop it.
```

- **Accept** runs this call.
- **Decline**, or closing the prompt, stops it. The agent gets `Operation 'cl.run' was not confirmed by the user, so it did not run.`
- Many prompts offer a checkbox, **Allow this kind of change on this connection until the server restarts**. It covers every later operation of the same kind on that connection, for example every `qsys.write` or every `cl.run`, until the MCP server stops. It is kept in memory only. It is not offered for shell commands, IFS deletes, library deletes, audit purges or receiver deletes, nor for the operations listed below.
- If nobody answers within 10 minutes, the request fails and the operation does not run.

"Allow for this session" covers routine work only. These ask every time, whatever you allowed before, and their prompt has no checkbox:

- Deletes, ends, renames and moves: deleting or renaming a member, deleting, moving or renaming an object, ending a job or a subsystem, deleting or moving a spooled file, ending journaling, and the other operations in the `alwaysConfirm` list (listed under "host mode" below).
- CL that destroys or changes authority, by the `confirmClCommands` list: `DLTLIB`, `CLRPFM`, `ENDJOB`, `GRTOBJAUT` and so on.
- SQL that destroys, by the `confirmSqlVerbs` list: `DELETE`, `DROP TABLE`, `ALTER`, `CALL` and so on.
- When `trustedLibraries` is set, a write to a library outside it.

So an allowance on `qsys.write` covers member writes and creates, compiles and similar work, and one on `cl.run` covers commands such as `CRTBNDRPG` or `CHGDTAARA`, but not `DLTLIB`.

> **Warning** The allowance is still broad: every later operation of that kind on the connection runs without a prompt. Tick it only for work you would approve one call at a time anyway.

Each prompt also carries `_meta` keys (`mcp-for-i/operation`, `mcp-for-i/tool`, `mcp-for-i/connection`, `mcp-for-i/libraries`, `mcp-for-i/critical`, `mcp-for-i/reason`), so a client can show or decide it without reading the text.

### What the approve argument does and does not do

Many write tools have an `approve` argument. It is easy to misread, so exactly:

- In `prompt` mode it is ignored. The agent cannot approve on your behalf.
- In `host` mode it is ignored.
- In `agent` mode, `approve: true` is the approval for guarded operations, including the ones that otherwise always ask.
- Under `power-user`, it is only needed for deleting a library, purging the audit log and deleting journal receivers.
- Under `read-only` it changes nothing: those three are refused.
- It never overrides `read-only`, `readOnlyMode`, the allow and deny lists, or the built-in guards.
- The audit record stores whether it was passed (`approve`).

### When the client cannot show a prompt

Not every MCP client supports elicitation. When the client does not, an operation that needs approval is refused:

```text
Operation 'qsys.write' needs the user's confirmation, but this MCP client cannot show confirmation prompts.
Ask the user to run it from a client that supports MCP elicitation, or to set this connection's approval mode
to "agent" in config.json (approve=true is then accepted).
```

Nothing runs silently. Your choices are a client that shows prompts, `approvalMode: "agent"` (you then trust the agent's `approve: true`), or `read-only`.

### host mode

`host` is for MCP clients that run their own approval layer and already ask you about each tool call. Routine operations then run without a second prompt. Critical operations still ask you, every time, with no "allow for this session" option. An operation is critical when:

1. Its operation is in `alwaysConfirm`. Default: `shell.run`, `ifs.delete`, `audit.purge`, `journal.receivers.delete`, `deploy.sync`, `members.delete`, `members.rename`, `objects.delete`, `objects.move`, `objects.rename`, `qsys.deleteLibrary`, `jobs.end`, `subsystems.end`, `spool.delete`, `spool.move`, `journal.end`, `debug.end`, `dataqueue.remove`.
2. It runs CL in `confirmClCommands`. Default: `DLT*`, `CLR*`, `RMV*`, `RNM*`, `MOV*`, `END*`, `RST*`, `PWRDWNSYS`, `RCLSTG`, `INZSYS`, `CRTUSRPRF`, `CHGUSRPRF`, `CHGUSRAUD`, `CHGOBJAUD`, `GRTOBJAUT`, `RVKOBJAUT`, `GRTUSRAUT`, `CHGOBJOWN`, `CHGAUT`, `CHGOWN`, `CHGPGP`, `CHGSYSVAL`, `CHGNETA`, `CHGTCPA`, `CHGIPLA`, `RUNSQLSTM`, with the exceptions `!RMVLIBLE`, `!DLTOVR`, `!ENDDBG`. Commands inside `SBMJOB CMD(...)`, literal `CALL QCMDEXC` strings and `RUNSQL` are checked too.
3. It runs SQL in `confirmSqlVerbs`. Default: `DELETE`, `TRUNCATE`, `DROP TABLE`, `DROP SCHEMA`, `DROP COLLECTION`, `ALTER`, `GRANT`, `REVOKE`, `CALL`, `RENAME`. `BEGIN`, `EXECUTE`, `PREPARE` and run-time `QCMDEXC` always ask.
4. `trustedLibraries` is set and the operation writes to a library outside it, or its target library cannot be worked out (`*LIBL`, an unqualified `CALL` or SQL name).

`trustedLibraries` is how you mark the libraries the agent may change freely, typically your own development libraries:

```json
"policy": {
  "profile": "guarded",
  "approvalMode": "host",
  "trustedLibraries": ["MYLIB", "QTEMP"]
}
```

Setting `alwaysConfirm`, `confirmClCommands` or `confirmSqlVerbs` replaces the default list. In host mode, `requireApprovalFor` is not used. If a critical operation needs you and the client cannot show prompts, it is refused. The audit record shows `approvedBy: "host"` or `approvedBy: "person"`.

> **Warning** Use `host` only with a client that really asks you about every tool call. With any other client it removes the approval step for routine writes.

## What happens when the agent tries X

Assume the connection's user profile has the authority, and no allow or deny list blocks the call. "Asks" means you get a prompt (prompt mode) or the agent must pass `approve: true` (agent mode).

| The agent tries to | `read-only` | `guarded`, prompt mode (default) | `guarded`, host mode | `power-user` |
|---|---|---|---|---|
| Read member `MYLIB/QRPGLESRC(ORDERS)` with [ibmi.qsys.members.read](tool:ibmi.qsys.members.read) | Runs | Runs | Runs | Runs |
| Write member `APPLIB/QRPGLESRC(ORDERS)` with [ibmi.qsys.members.write](tool:ibmi.qsys.members.write) | Refused | Asks (`qsys.write`) | Runs; asks if `trustedLibraries` is set and lacks `APPLIB` | Runs |
| Run `DLTLIB LIB(APPLIB)` with [ibmi.cl.run](tool:ibmi.cl.run) | Refused | Asks, every time (`cl.run`, no session allowance) | Asks, every time (`DLT*`) | Runs |
| Delete library `APPLIB` with [ibmi.objects.delete](tool:ibmi.objects.delete) | Refused | Asks, every time; needs `confirmName` | Asks, every time; needs `confirmName` | Needs `approve: true` and `confirmName` |
| Run `UPDATE APPLIB.ORDERS SET ...` with [ibmi.sql.execute](tool:ibmi.sql.execute) | Refused | Asks (`sql.write`) | Runs; asks if `APPLIB` is outside `trustedLibraries` or the table is unqualified | Runs |
| The same `UPDATE` with [ibmi.sql.query](tool:ibmi.sql.query) | Refused: not read-only SQL | Refused | Refused | Refused |
| Delete IFS directory `/home/DEVUSER/project/build` with [ibmi.ifs.delete](tool:ibmi.ifs.delete) and `recursive: true` | Refused | Asks, every time | Asks, every time | Runs |
| Delete `/home/DEVUSER` recursively | Refused | Refused (home directory), before anyone is asked | Refused, before anyone is asked | Refused |
| Write `/home/DEVUSER/project/notes.txt` with [ibmi.ifs.write](tool:ibmi.ifs.write) | Refused | Asks (`ifs.write`) | Runs | Runs |
| Run a `qsh` command | Refused | Asks, every time | Asks, every time | Runs; refused if `allowCommands` is set |
| Purge the audit log with [ibmi.audit.purge](tool:ibmi.audit.purge) | Refused | Asks, every time | Asks, every time | Needs `approve: true` |
| Hold a job with [ibmi.jobs.hold](tool:ibmi.jobs.hold) | Refused | Asks (`qsys.write`) | Runs | Runs |

The lists change the picture on any profile: `denyCommands: ["DLTLIB"]` refuses the `DLTLIB` rows (the library delete with `ibmi.objects.delete` too), `denyCommands: ["HLDJOB"]` refuses the job hold, `denyLibraries: ["APPLIB"]` refuses every row that names `APPLIB`, reads included.

## Secrets

- **No passwords in tool arguments.** [ibmi.connect](tool:ibmi.connect) takes only a saved connection name and refuses `host`, `username`, `password` and `privateKeyPath`. [ibmi.connections.add](tool:ibmi.connections.add) has no password field. You enter passwords in the web UI (`mcp-for-i control`), never in chat.
- **Keychain.** Passwords are stored in the operating system's keychain: Windows Credential Manager, macOS Keychain or Linux Secret Service. They are never written to `config.json`. If no keychain works, the default `auto` mode keeps the password in memory for the current process only, and the web UI warns you. `MCP_FOR_I_CREDENTIAL_STORE=keychain` makes a missing keychain an error instead; `session` forces memory-only storage. Under WSL the keychain is the Linux Secret Service of the distribution, not Windows Credential Manager.
- **5250 sign-on** uses the stored password (`signOn`, or `useStoredPassword`); the agent never sees it.
- **Redaction.** Before arguments and errors reach the log or the audit record, values under keys containing `password`, `passwd`, `pwd`, `secret`, `token`, `apikey`, `privatekey`, `passphrase`, `authorization`, `signingkey` or `credential` are replaced with `***REDACTED***`. Inside text, CL parameters such as `PASSWORD(...)`, `PWD(...)` and `NEWPWD(...)`, SQL `PASSWORD '...'` and `USING '...'`, `--password=...` flags, `key=value` pairs and `Bearer` tokens are redacted too. Text typed into a hidden 5250 field is redacted. Redaction is pattern based: do not rely on it for a secret in an unusual form.
- The compliance report's signing key belongs in `MCP_FOR_I_EVIDENCE_SIGNING_KEY`, in the server's environment. A key passed as the `signingKey` argument is seen by the agent and its client, even though it is redacted in the log.

## Host keys and certificates

The first time mcp-for-i connects to a host, it stores the SSH host key fingerprint for that `host:port` and refuses any later connection that presents a different key, because that can mean a man-in-the-middle attack. Self-signed TLS certificates of the Mapepire SQL server and the TN5250 server are pinned the same way. You accept an expected change (a rebuilt system, a renewed certificate) with `MCP_FOR_I_ACCEPT_NEW_HOSTKEY` or `MCP_FOR_I_ACCEPT_NEW_TLSCERT` for one start, or by removing the entry. Compare the fingerprint with the one on the IBM i before you accept it. Details are in [Connections](guide:connections).

## Checklist: a production system the agent can only read

1. **Use a dedicated user profile** for the connection: no `*ALLOBJ`, no `*SECADM`, `*USE` authority only to what the agent should see. This is the limit that holds even if everything else is misconfigured.
2. **Set the policy to `read-only`** (in the web UI or in `config.json`) and **turn on `readOnlyMode`** (in `config.json`):

   ```json
   "settings": { "readOnlyMode": true },
   "policy": {
     "profile": "read-only",
     "denyLibraries": ["PAYLIB", "HRLIB"],
     "denyPaths": ["/home/SECOFR", "/etc"]
   }
   ```

3. **Add deny lists** for data the agent should not read at all, as in the example. Remember that `allowLibraries` refuses `*LIBL`, so prefer `denyLibraries` unless you want the agent to name every library.
4. **Prefer an SSH key** (`privateKeyPath`) or make sure the keychain is persistent, so no password sits in memory-only storage or in a file.
5. **Check the host key** fingerprint on the first connection.
6. **Confirm the profile**: [ibmi.session.status](tool:ibmi.session.status) shows `policy`. Ask the agent to write a test member to `QTEMP`; it should be refused with `Blocked by policy (read-only)` or `Connection is in read-only mode`.
7. **Keep the audit log on** (do not set `MCP_FOR_I_AUDIT_ENABLED=0`), run [ibmi.audit.verify](tool:ibmi.audit.verify) now and then, and export it to separate storage. See [Audit trail](guide:audit-trail).
8. **Know what is still possible**: local exports and reports, and SQL functions that change data inside a `SELECT`. If that last one matters, rely on the user profile's authority.
