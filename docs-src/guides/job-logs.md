---
title: Job logs
summary: Read the job log of the connection's own job, and turn a printed job log into a list of messages and a diagnosis.
---

Two tools in this area read job logs:

- [ibmi.joblog.get](tool:ibmi.joblog.get) reads the newest messages of the connection's own SQL job: what your last SQL and CL calls logged.
- [ibmi.joblog.parse](tool:ibmi.joblog.parse) reads job log text you already have (a saved `QPJOBLOG` spooled file, or text someone pasted) and says what went wrong.

For any other job on the system, use [ibmi.jobs.log](tool:ibmi.jobs.log) to read its log, and [ibmi.jobs.diagnose](tool:ibmi.jobs.diagnose) to find out why it failed.

| You ask | The agent calls |
|---|---|
| "What did the job log say after that command?" | [ibmi.joblog.get](tool:ibmi.joblog.get) |
| "Show me the last 20 messages of my connection's job." | [ibmi.joblog.get](tool:ibmi.joblog.get) with `limit: 20` |
| "Here is a job log from last night. Why did it fail?" | [ibmi.joblog.parse](tool:ibmi.joblog.parse) |
| "Only show me the escape messages in this log." | [ibmi.joblog.parse](tool:ibmi.joblog.parse) with `types: ["ESCAPE"]` |
| "Why did job 123456/DEVUSER/NIGHTLY fail?" | [ibmi.jobs.diagnose](tool:ibmi.jobs.diagnose) |

## The connection's own job log

[ibmi.joblog.get](tool:ibmi.joblog.get) runs `QSYS2.JOBLOG_INFO('*')` in the job SQL runs in, and returns the newest messages first.

```json
{ "limit": 10, "connectionName": "DEV400" }
```

Each message has `id`, `text`, `severity`, `timestamp` and `source: "joblog"`, plus the raw columns `MESSAGE_ID`, `MESSAGE_TEXT`, `SEVERITY` and `MESSAGE_TIMESTAMP`. `limit` defaults to 200 and can be from 1 to 5000.

What you see depends on the SQL transport (see [Running SQL](guide:sql)):

- **With the persistent SQL job (Mapepire)** the messages come from the connection's own long-lived job. That job also ran your earlier SQL statements and [ibmi.cl.run](tool:ibmi.cl.run) commands in the `ile` environment, so their messages are there, oldest at the end of the list.
- **Under the QZDFMDB2 fallback** every call is a new job. The log read is that new job's own, so it does not hold the messages of earlier calls.

`MCH3401 Cannot resolve to object PPTT` is left out: on some systems the database logs it on every statement, and it would crowd out the messages that matter.

### Worked example: what did my command report?

`ibmi.cl.run` in the `ile` environment returns no messages when a command succeeds. To see them:

1. You ask: "Create source file QRPGLESRC in MYLIB." The agent runs `CRTSRCPF FILE(MYLIB/QRPGLESRC) RCDLEN(112)` with [ibmi.cl.run](tool:ibmi.cl.run), which answers `ok: true` and nothing more.
2. You ask: "What did it say?" The agent calls `ibmi.joblog.get` with a small `limit`:

   ```json
   [
     { "id": "CPC7301", "text": "File QRPGLESRC created in library MYLIB.", "severity": 0, "source": "joblog" }
   ]
   ```

This works only with the persistent SQL job, where the command and the job log share a job.

`ibmi.joblog.get` only reads. It never asks for approval, and it works on read-only connections and under the read-only policy.

> **Tip** For message types, second-level text (cause and recovery) and the programs that sent and received each message, use [ibmi.jobs.log](tool:ibmi.jobs.log), which can read any job including the connection's own.

## Turning a printed job log into problems

[ibmi.joblog.parse](tool:ibmi.joblog.parse) takes the text of a printed job log, as `DSPJOBLOG OUTPUT(*PRINT)` or a job's `QPJOBLOG` spooled file produces it, and returns it as structured messages with a diagnosis. It needs no connection and touches no system, so it works on a log mailed to you from another system.

You ask: "Here is the job log from last night's batch run. Why did it fail?" and paste the text. The agent calls:

```json
{ "text": "5770SS1 V7R5M0 ...\n  Job name . . . . . . . . . . :   NIGHTLY ...", "limit": 0 }
```

`limit: 0` returns the diagnosis alone, without the list of messages:

```json
{
  "job": { "name": "NIGHTLY", "user": "DEVUSER", "number": "123456", "qualified": "123456/DEVUSER/NIGHTLY" },
  "verdict": "failed",
  "ended": { "endCode": 30, "meaning": "The job ended abnormally." },
  "failure": { "id": "RNX1211", "type": "ESCAPE", "text": "I/O operation was applied to closed file ORDERS." },
  "suspect": { "library": "APPLIB", "program": "ORDUPD", "statement": "4200", "role": "received", "messageId": "RNX1211" },
  "total": 87
}
```

### What the diagnosis says

The diagnosis reads the whole log the way a person would:

- `verdict`: `failed`, `waiting` (a question with no reply after it), `warnings` (the job did not fail, but there were serious messages) or `clean`.
- `ended`: how the job ended, from its `CPF1164` message and end code, when the log says.
- `waitingOn`: the unanswered inquiry message, when the job is waiting on one.
- `failure`: the message that ended the work: the last escape message, or a question that was answered with cancel.
- `chain`: the serious messages that led to the failure, oldest first.
- `rootCause`: where it began, usually the first diagnostic or escape message in the chain.
- `suspect`: the program outside the system's own libraries (not `Q*`, `SYSIBM` and the like) nearest the cause, with its statement number, and whether it received or sent the message.
- `counts`: messages by type, and how many have severity 30 or more.
- `notes`: anything that could mislead, for example that an escape message in a job that ended normally was handled.

The next step is usually to read the source at the suspect's statement. [ibmi.source.locateStatement](tool:ibmi.source.locateStatement) finds the member and line from a program and statement number.

### Filtering the messages

The filters narrow the `messages` list; the diagnosis always reads the whole log.

- `types`: only these message types, for example `["ESCAPE", "DIAGNOSTIC"]`.
- `minSeverity`: only messages of this severity or more.
- `messageId`: one id, or a generic one such as `CPF*`.
- `contains`: text to find in the message or its second-level text, ignoring case.
- `order`: `oldest` first (default) or `newest` first.
- `limit`: how many to return, default 200, up to 5000.

You ask: "List the serious messages in this log, newest first."

```json
{ "text": "...", "minSeverity": 30, "order": "newest", "limit": 50 }
```

Each message has `position` (1 is the oldest), `id`, `type`, `severity`, `time`, `text`, `help` (cause and recovery), and `from` and `to` (program, library, module, procedure and statement). `total` is how many messages matched the filters, and `truncated` says when there were more than `limit`.

### How the text is read

- Columns are found from the heading line of each page (`MSGID TYPE SEV DATE TIME FROM PGM ...`), so a blank library or severity does not shift the fields after it. A log without its headings is read by position, and the `notes` say when a line could not be placed fully.
- The order of day and month is worked out from the dates themselves; `dateOrder` says which was used.
- The labels it looks for (`Job name`, `Message`, `Cause`, `Recovery`, `From module` and so on) are the English ones, so it reads job logs printed in English.
- Text up to 20 MB is accepted.

## Which tool when

| You have | Use |
|---|---|
| Just run SQL or CL on this connection and want its messages | [ibmi.joblog.get](tool:ibmi.joblog.get) |
| A job on the system, running or ended with its log still there | [ibmi.jobs.log](tool:ibmi.jobs.log) or [ibmi.jobs.diagnose](tool:ibmi.jobs.diagnose) |
| Job log text only, from a file, an e-mail or another system | [ibmi.joblog.parse](tool:ibmi.joblog.parse) |
