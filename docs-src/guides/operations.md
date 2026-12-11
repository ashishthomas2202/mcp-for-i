---
title: System operations
summary: Subsystems, message queues, object locks, object authority, data queues and data areas, with what each does on the system and what asks for approval first.
---

## What you can do

| You ask | The agent calls |
|---|---|
| "Which subsystems are busy?", "What is running in QBATCH?" | [ibmi.subsystems.list](tool:ibmi.subsystems.list), [ibmi.subsystems.status](tool:ibmi.subsystems.status) |
| "Start APPLIB/APPSBS", "End APPSBS" | [ibmi.subsystems.start](tool:ibmi.subsystems.start), [ibmi.subsystems.end](tool:ibmi.subsystems.end) |
| "What is on QSYSOPR?" | [ibmi.msgq.read](tool:ibmi.msgq.read) |
| "Tell the operator the test run is done." | [ibmi.msgq.send](tool:ibmi.msgq.send) |
| "Answer that inquiry with C." | [ibmi.msgq.reply](tool:ibmi.msgq.reply) |
| "Who has a lock on APPLIB/ORDHDR?" | [ibmi.locks.list](tool:ibmi.locks.list) |
| "Who can use program APPLIB/ORDERS?" | [ibmi.authority.object.get](tool:ibmi.authority.object.get) |
| "What is waiting on data queue MYLIB/ORDQ?" | [ibmi.dataqueue.receive](tool:ibmi.dataqueue.receive), [ibmi.dataqueue.send](tool:ibmi.dataqueue.send) |
| "What is in data area APPLIB/ORDCTL?" | [ibmi.dataarea.read](tool:ibmi.dataarea.read), [ibmi.dataarea.write](tool:ibmi.dataarea.write) |

The tools that only look (list, status, read, peek) work under every policy, including a read-only connection. The tools that change something run one CL command or SQL service, and go through the connection's policy first.

## How approval works for these tools

Under the default `guarded` policy, every tool here that changes the system is the operation `qsys.write`, which is in `requireApprovalFor` by default:

- `prompt` mode (the default): you are asked in your client before it runs. You can allow `qsys.write` for the session, except for the operations that end or remove something (ending a subsystem, receiving from a data queue with `remove: true`): those ask every time.
- `agent` mode: the agent must pass `approve: true`.
- `host` mode: your client approves routine operations itself; only critical ones ask you. Each section below says which are critical.

Under the `power-user` profile nobody is asked. On a read-only connection (`readOnlyMode`) or under the `read-only` profile, every change is refused. Library names in the arguments are always checked against the connection's `denyLibraries` and `allowLibraries`, for reads too.

## Subsystems

### Looking

> "Which subsystems are busy?"

[ibmi.subsystems.list](tool:ibmi.subsystems.list) reads `QSYS2.SUBSYSTEM_INFO` and returns one row per subsystem:

```json
[
  { "subsystem": "QBATCH", "library": "QSYS", "status": "ACTIVE", "activeJobs": 4,
    "maximumActiveJobs": null, "monitorJob": "412001/QSYS/QBATCH", "text": "Batch Subsystem" },
  { "subsystem": "QINTER", "library": "QSYS", "status": "ACTIVE", "activeJobs": 12,
    "maximumActiveJobs": null, "monitorJob": "412002/QSYS/QINTER", "text": "Interactive Subsystem" }
]
```

Only active subsystems are listed. Pass `includeInactive: true` to see the ones that are not started as well. `limit` defaults to 200 (at most 5000). On a release without `SUBSYSTEM_INFO` the tool counts active jobs by subsystem instead, and each row has only `subsystem` and `activeJobs`.

> "What is running in QBATCH?"

[ibmi.subsystems.status](tool:ibmi.subsystems.status) describes one subsystem and lists the jobs in it, with the same fields as [ibmi.jobs.list](tool:ibmi.jobs.list):

```json
{ "subsystem": "QBATCH" }
```

The answer has `status` (such as `ACTIVE` or `INACTIVE`), `library`, `maximumActiveJobs`, `monitorJob` and `text` from `QSYS2.SUBSYSTEM_INFO`, then `activeJobs` and `jobs`. So a subsystem that is started but idle and one that is not started can be told apart. If the system cannot be asked, `status` is `ACTIVE` when jobs run in it and `null` otherwise, and the other subsystem fields are left out.

### Starting and ending

> "Start the APPSBS subsystem in APPLIB."

```json
{ "subsystemDescription": "APPLIB/APPSBS" }
```

This runs `STRSBS SBSD(APPLIB/APPSBS)`. The subsystem description is always `LIBRARY/NAME`.

> "End APPSBS, controlled, with two minutes for jobs to finish."

```json
{ "subsystem": "APPSBS", "option": "*CNTRLD", "delaySeconds": 120 }
```

This runs `ENDSBS SBS(APPSBS) OPTION(*CNTRLD) DELAY(120)`. The defaults are `*CNTRLD` and 30 seconds. Every job in the subsystem ends with it.

> **Warning** Ending the subsystem that runs this connection's own server jobs ends the connection as well.

**Approval.** Start and end both ask you in `prompt` mode and need `approve: true` in `agent` mode. Ending is `subsystems.end`, which is in `alwaysConfirm`: in `prompt` mode it asks every time, whatever you allowed for the session, and in `host` mode too. In `host` mode starting is routine.

## Message queues

### Reading a queue

> "What is on the system operator queue?"

[ibmi.msgq.read](tool:ibmi.msgq.read) reads `QSYS/QSYSOPR` unless you name another queue, newest message first:

```json
{ "limit": 20 }
```

```json
[
  { "messageKey": "0000A3F2", "messageId": "RNQ0121", "messageType": "INQUIRY", "severity": 99,
    "text": "Array index not valid (C G D F).", "senderUser": "DEVUSER", "sentAt": "2026-12-11 09:14:02" }
]
```

For a user's own queue, give the user profile as `messageQueue` and `QUSRSYS` as `library`. Each message carries its key in hex: that is what a reply needs.

### Sending a message

> "Tell the operator that the ORDERS test run is finished."

```json
{ "message": "ORDERS test run finished, results in MYLIB/ORDRES." }
```

This runs `SNDMSG MSG('...') TOMSGQ(QSYS/QSYSOPR) MSGTYPE(*INFO)`. `messageType` can also be `*INQ` (sent with `SNDMSG`, asking for the reply on the same queue), or `*COMP` or `*DIAG` (sent with `SNDPGMMSG`).

### Replying to an inquiry

A job that asked a question waits until it gets a reply. Find the question first, with [ibmi.jobs.waiting](tool:ibmi.jobs.waiting) or `ibmi.msgq.read`, then decide what to answer.

> "Answer the RNQ0121 on QSYSOPR with C to cancel the program."

```json
{ "messageKey": "0000A3F2", "reply": "C" }
```

This runs `SNDRPY MSGKEY(X'0000A3F2') MSGQ(QSYS/QSYSOPR) RPY('C')`, and the job carries on with that reply. The key can be given as `0000A3F2` or `X'0000A3F2'`.

> **Note** mcp-for-i never replies to a message by itself, not even for the test jobs it watches. A reply decides what a program does next, so agree it with the person. Often ending the job ([ibmi.jobs.end](tool:ibmi.jobs.end)) and finding out why it asked ([ibmi.jobs.diagnose](tool:ibmi.jobs.diagnose)) is the better choice. See [Jobs](guide:jobs).

**Approval.** Sending and replying both ask you in `prompt` mode and need `approve: true` in `agent` mode. In `host` mode both are routine. Reading never asks.

## Object locks

When a job cannot allocate an object, or waits for a lock until it times out, find out who holds it.

> "Who has a lock on APPLIB/ORDHDR?"

```json
{ "objectLibrary": "APPLIB", "objectName": "ORDHDR", "objectType": "*FILE" }
```

```json
[
  { "objectLibrary": "APPLIB", "objectName": "ORDHDR", "objectType": "*FILE", "member": null,
    "lockState": "*SHRRD", "lockScope": "JOB", "lockHolderJob": "412877/DEVUSER/NIGHTLY", "lockHolderUser": "DEVUSER" }
]
```

[ibmi.locks.list](tool:ibmi.locks.list) reads the `QSYS2.OBJECT_LOCK_INFO` view, with your filters applied on the system so `limit` (default 200) counts matching locks only. `member` narrows it to one member of a file. Give at least the library and object: without filters you get the first locks found on the whole system.

From the holding job you can go on with [ibmi.jobs.diagnose](tool:ibmi.jobs.diagnose) or [ibmi.jobs.stack](tool:ibmi.jobs.stack) to see what it is doing. This tool only reads and never asks.

## Object authority

> "Who can use program APPLIB/ORDERS?"

```json
{ "library": "APPLIB", "object": "ORDERS", "objectType": "*PGM" }
```

```json
[
  { "objectLibrary": "APPLIB", "objectName": "ORDERS", "objectType": "*PGM", "grantee": "*PUBLIC", "authority": "*USE",
    "owner": "DEVUSER", "primaryGroup": null, "authorizationList": null },
  { "objectLibrary": "APPLIB", "objectName": "ORDERS", "objectType": "*PGM", "grantee": "DEVUSER", "authority": "*ALL",
    "owner": "DEVUSER", "primaryGroup": null, "authorizationList": null }
]
```

[ibmi.authority.object.get](tool:ibmi.authority.object.get) reads the `QSYS2.OBJECT_PRIVILEGES` view. Each row has the object's `owner`, `primaryGroup` and `authorizationList`, and also carries `raw`, every column the view returned, including the individual object and data authorities.

`objectType` has no default. Leave it out and you get the rows of every object of that name in the library, whatever its type; give it (`*PGM`, `*FILE`) to narrow the answer to one type.

This tool only reads and never asks. To change authority, the agent runs `GRTOBJAUT` or `RVKOBJAUT` with `ibmi.cl.run`, which goes through the approval for CL commands; in `host` mode both commands are in `confirmClCommands` by default, so you are asked.

## Data queues

### Looking at the next entry

> "What is waiting on data queue MYLIB/ORDQ? Do not take it off."

```json
{ "library": "MYLIB", "queue": "ORDQ" }
```

```json
[ { "message": "ORDER 10042 READY", "sender": "412870/DEVUSER/QZDASOINIT", "sentAt": "2026-12-11 09:20:11", "key": null } ]
```

By default [ibmi.dataqueue.receive](tool:ibmi.dataqueue.receive) peeks: it reads the next entry with `QSYS2.RECEIVE_DATA_QUEUE` and `REMOVE => 'NO'` (or `QSYS2.DATA_QUEUE_ENTRIES` on older systems) and leaves it on the queue. At most one entry comes back. `waitSeconds` (0 to 60, default 0) waits for an entry when the queue is empty; meanwhile other calls on the connection wait behind it.

### Taking an entry off

Pass `remove: true` to receive the entry for good, as a program would. It is then gone for whatever program was meant to process it.

### Sending an entry

> "Put ORDER 10042 READY on data queue MYLIB/ORDQ."

```json
{ "library": "MYLIB", "queue": "ORDQ", "message": "ORDER 10042 READY" }
```

[ibmi.dataqueue.send](tool:ibmi.dataqueue.send) calls `QSYS2.SEND_DATA_QUEUE`, or on older systems the `QSNDDTAQ` API, which then takes printable single-byte text only, up to 5000 characters. The entry is sent as text, without a key.

> **Warning** A program waiting on the queue acts on an entry as soon as it arrives. Send to a queue that production programs read only on purpose.

**Approval.** A peek never asks. Removing an entry is `dataqueue.remove`, which is in `alwaysConfirm`: it asks you every time in `prompt` mode and in `host` mode, and needs `approve: true` in `agent` mode. Sending asks you in `prompt` mode and needs `approve: true` in `agent` mode; in `host` mode it is routine, unless the connection sets `trustedLibraries` and the queue's library is not in it.

## Data areas

### Reading

> "What is in data area APPLIB/ORDCTL?"

```json
{ "library": "APPLIB", "dataArea": "ORDCTL" }
```

```json
[ { "library": "APPLIB", "dataArea": "ORDCTL", "type": "*CHAR", "length": 20, "decimalPositions": 0, "value": "Y2026121100010042" } ]
```

[ibmi.dataarea.read](tool:ibmi.dataarea.read) reads `QSYS2.DATA_AREA_INFO`. It never asks.

### Writing

> "Set the first character of APPLIB/ORDCTL to N."

```json
{ "library": "APPLIB", "dataArea": "ORDCTL", "value": "N", "startPosition": 1, "length": 1 }
```

```json
{ "ok": true, "command": "CHGDTAARA DTAARA(APPLIB/ORDCTL (1 1)) VALUE('N')", "dataAreaType": "*CHAR" }
```

[ibmi.dataarea.write](tool:ibmi.dataarea.write) reads the data area's type and length first, then builds `CHGDTAARA` to suit it:

| Type | What runs | Rules |
|---|---|---|
| `*CHAR` | `CHGDTAARA DTAARA(LIB/NAME (start length)) VALUE('...')` | Only the positions given change. `startPosition` defaults to 1, `length` to the length of the value. Positions past the end are refused. `startPosition` and `length` are for `*CHAR` only. |
| `*DEC` | `CHGDTAARA DTAARA(LIB/NAME) VALUE(123.45)` | The value must be a number that fits the digits and decimal positions. A `length`, or a `startPosition` other than 1, is refused. |
| `*LGL` | `CHGDTAARA DTAARA(LIB/NAME) VALUE('1')` | 1, true, on or yes give `'1'`; 0, false, off or no give `'0'`. A `length`, or a `startPosition` other than 1, is refused. |

If the type cannot be read, the data area is treated as `*CHAR`.

> **Tip** Read the data area before you change it, and look at who uses it: a data area often steers a program (a switch, a next number). [ibmi.locks.list](tool:ibmi.locks.list) shows a job that has it locked.

**Approval.** Writing asks you in `prompt` mode and needs `approve: true` in `agent` mode. In `host` mode it is routine, unless the connection sets `trustedLibraries` and the data area's library is not in it.

## Summary: what asks first

Under the default `guarded` policy and default lists:

| Tool | `prompt` mode | `agent` mode | `host` mode |
|---|---|---|---|
| `ibmi.subsystems.start` | asks | `approve: true` | routine |
| `ibmi.subsystems.end` | asks every time | `approve: true` | asks every time |
| `ibmi.msgq.send`, `ibmi.msgq.reply` | asks | `approve: true` | routine |
| `ibmi.dataqueue.send` | asks | `approve: true` | routine, or asks outside `trustedLibraries` |
| `ibmi.dataqueue.receive` with `remove: true` | asks every time | `approve: true` | asks every time |
| `ibmi.dataarea.write` | asks | `approve: true` | routine, or asks outside `trustedLibraries` |
| list, status, read, peek, locks, authority | never | never | never |
