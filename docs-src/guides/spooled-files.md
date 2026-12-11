---
title: Spooled files
summary: List and read spooled files, and hold, release, move or delete one.
---

## What you can do

Your agent can find the spooled files a job or a user produced, read their lines, and manage them on their output queues.

| You ask | The agent calls |
|---|---|
| "What spooled files did job 412877/DEVUSER/NIGHTLY make?" | [ibmi.spool.list](tool:ibmi.spool.list) |
| "Show me the report it printed." | [ibmi.spool.read](tool:ibmi.spool.read) |
| "Hold it so it does not print." | [ibmi.spool.hold](tool:ibmi.spool.hold) |
| "Let it print." | [ibmi.spool.release](tool:ibmi.spool.release) |
| "Move it to MYLIB/HOLDQ." | [ibmi.spool.move](tool:ibmi.spool.move) |
| "Delete it." | [ibmi.spool.delete](tool:ibmi.spool.delete) |

A spooled file is named by three things: the job that made it (`number/user/name`), its file name (for example `QPJOBLOG` or `ORDRPT`) and its number within the job. A job can have several spooled files of the same name, so list first and take the number from the list.

## Listing spooled files

> "What spooled files did job 412877/DEVUSER/NIGHTLY make?"

```json
{ "jobName": "412877/DEVUSER/NIGHTLY" }
```

```json
[
  { "jobName": "412877/DEVUSER/NIGHTLY", "spooledFileName": "ORDRPT", "spooledFileNumber": 2,
    "outputQueue": "PRT01", "outputQueueLibrary": "QUSRSYS", "userName": "DEVUSER",
    "createdAt": "2026-12-10 23:03:12", "totalPages": 12, "status": "READY" },
  { "jobName": "412877/DEVUSER/NIGHTLY", "spooledFileName": "QPJOBLOG", "spooledFileNumber": 3,
    "outputQueue": "QEZJOBLOG", "outputQueueLibrary": "QUSRSYS", "status": "READY" }
]
```

The newest come first. Each entry also keeps every column the system service returned.

Filters: `userName` (who owns the spooled files), `outputQueue` and `outputQueueLibrary`, `jobName` (qualified, or a simple job name), and `limit` (default 200, up to 5000).

> **Tip** Give `userName` or a qualified `jobName` whenever you can. Then the list is read from `QSYS2.SPOOLED_FILE_INFO`, which filters inside the service. Without either, it is read from `QSYS2.OUTPUT_QUEUE_ENTRIES`, which looks at every spooled file on the system first and can take minutes on a busy system.

`userName` together with a simple job name works too: the user's spooled files are read and narrowed to jobs of that name.

## Reading a spooled file

> "Show me the first 50 lines of ORDRPT number 2 from that job."

```json
{ "jobName": "412877/DEVUSER/NIGHTLY", "spooledFileName": "ORDRPT", "spooledFileNumber": 2, "limit": 50 }
```

```json
[
  { "lineNumber": 1, "text": "ORDRPT                 Daily order summary                 Page 1" },
  { "lineNumber": 2, "text": "Order     Customer   Amount" }
]
```

The lines are read with `QSYS2.DISPLAY_SPOOLED_FILE_DATA`, or `SYSTOOLS.SPOOLED_FILE_DATA` on a system that does not have it, in order from the first line. `limit` is the number of lines (default 200, up to 5000).

A printed job log is a spooled file too (`QPJOBLOG`). You can read it line by line here, but [ibmi.jobs.log](tool:ibmi.jobs.log) reads it as messages with types, severities and programs, and [ibmi.jobs.diagnose](tool:ibmi.jobs.diagnose) tells you why the job failed. See [Jobs](guide:jobs).

Listing and reading only read. They work under every policy, including a read-only connection.

## Holding, releasing, moving and deleting

Each of these runs one CL command in the connection's job through `QSYS2.QCMDEXC`:

| You ask | What runs on the system |
|---|---|
| "Hold ORDRPT number 2 of 412877/DEVUSER/NIGHTLY." | `HLDSPLF FILE(ORDRPT) JOB(412877/DEVUSER/NIGHTLY) SPLNBR(2)` |
| "Release it." | `RLSSPLF FILE(ORDRPT) JOB(412877/DEVUSER/NIGHTLY) SPLNBR(2)` |
| "Move it to MYLIB/HOLDQ." | `CHGSPLFA FILE(ORDRPT) JOB(412877/DEVUSER/NIGHTLY) SPLNBR(2) OUTQ(MYLIB/HOLDQ)` |
| "Delete it." | `DLTSPLF FILE(ORDRPT) JOB(412877/DEVUSER/NIGHTLY) SPLNBR(2)` |

A worked example, moving a report to a hold queue:

> "Move ORDRPT number 2 of job 412877/DEVUSER/NIGHTLY to output queue MYLIB/HOLDQ."

```json
{
  "jobName": "412877/DEVUSER/NIGHTLY",
  "spooledFileName": "ORDRPT",
  "spooledFileNumber": 2,
  "outQueueLibrary": "MYLIB",
  "outQueue": "HOLDQ"
}
```

```json
{ "ok": true, "command": "CHGSPLFA FILE(ORDRPT) JOB(412877/DEVUSER/NIGHTLY) SPLNBR(2) OUTQ(MYLIB/HOLDQ)" }
```

When the command fails, the result is a tool error that names the command and quotes the system's message, so the agent cannot take a failure for success.

- The job must be fully qualified, `number/user/name`.
- A spooled file number that is not a positive number is sent as `*LAST`.
- The output queue for a move is given as a library and a name; `*LIBL` is not accepted.

> **Warning** A deleted spooled file cannot be brought back. Check the number with `ibmi.spool.list` before you delete.

### What asks for approval first

Under the default `guarded` policy:

| Approval mode | Hold and release | Move and delete |
|---|---|---|
| `prompt` (default) | You are asked, and can allow it for the session. | You are asked every time: "allow for this session" does not cover a move or a delete. |
| `agent` | The agent must pass `approve: true`. | The agent must pass `approve: true`. |
| `host` | Routine: runs without asking. | You are asked every time (`spool.move` and `spool.delete` are in `alwaysConfirm`). |

Under the `power-user` profile nobody is asked. On a read-only connection, or under the `read-only` profile, all four are refused. The library of the target output queue in a move is also checked against the connection's `denyLibraries` and `allowLibraries`.
