---
title: Jobs
summary: Find jobs, read their logs, find out why one failed or is stuck, hold, release and end jobs, and try a program out in a watched test job.
---

## What you can do

You can ask your agent about any job on the system you are allowed to see: which jobs are there, which of yours wait on a message, what a job's log says, why it failed and at which line of your source. You can also hold, release and end jobs, and run a program you have not run before as a test job that is watched and cleaned up for you.

| You ask | The agent calls |
|---|---|
| "Which of my jobs ran in the last day, and how did they end?" | [ibmi.jobs.find](tool:ibmi.jobs.find) |
| "What is running in QBATCH?" | [ibmi.jobs.list](tool:ibmi.jobs.list) |
| "Is anything of mine waiting on a message?" | [ibmi.jobs.waiting](tool:ibmi.jobs.waiting) |
| "Why did NIGHTLY fail last night?" | [ibmi.jobs.diagnose](tool:ibmi.jobs.diagnose) |
| "Show me the escape messages in that job's log." | [ibmi.jobs.log](tool:ibmi.jobs.log) |
| "Where is that job stuck?" | [ibmi.jobs.stack](tool:ibmi.jobs.stack) |
| "Hold it", "release it", "end it" | [ibmi.jobs.hold](tool:ibmi.jobs.hold), [ibmi.jobs.release](tool:ibmi.jobs.release), [ibmi.jobs.end](tool:ibmi.jobs.end) |
| "Try MYLIB/ORDERS with parameter A." | [ibmi.jobs.runTest](tool:ibmi.jobs.runTest) |

Everything in this guide except hold, release, end and the test job only reads, and works under every policy, including a read-only connection.

Jobs are always named the IBM i way, `number/user/name`, for example `412877/DEVUSER/NIGHTLY`. Where a tool takes a job and you leave it out (or give `*`), it means the connection's own job.

## Finding jobs

[ibmi.jobs.find](tool:ibmi.jobs.find) is the first look. It reads `QSYS2.JOB_INFO`, so it sees jobs in any state: active, waiting on a job queue, or ended with output still on the system. Left to itself it lists the connection user's own jobs, newest first.

> "Did my NIGHTLY job run last night?"

```json
{ "name": "NIGHTLY", "sinceHours": 24 }
```

Each job comes back with its `state` and, where the system knows them, `completion` (`NORMAL` or `ABNORMAL`), `endReason`, `jobQueue` and `submittedBy`. For an active job it also says what the job is doing now: `activeStatus` (`RUN`, `MSGW`, `DEQW` and so on) and `function`.

- `name` can end in `*` (`NIGHT*`).
- `state` narrows it: `*ACTIVE`, `*JOBQ` or `*OUTQ` (ended, output still there).
- To look across all users, pass `userName: "*ALL"` and a `name`. A job you are not authorized to see does not appear.

[ibmi.jobs.list](tool:ibmi.jobs.list) is the broader list, useful for "what is running in this subsystem": it reads `QSYS2.ACTIVE_JOB_INFO`, with filters for `subsystem`, `userName` and `status`, and returns active jobs only. With `includeNotActive: true` it adds, from `QSYS2.JOB_INFO`, jobs waiting on a job queue and ended jobs that still have output; without `userName` those are the signed-on user's own.

## Jobs waiting on a message

A job in `MSGW` is usually waiting for someone to answer a question (an inquiry message). [ibmi.jobs.waiting](tool:ibmi.jobs.waiting) lists the jobs working for the connection's user that are in `MSGW`, with the message when it can be read.

> "Is anything of mine stuck?"

```json
{
  "available": true, "user": "DEVUSER", "count": 1,
  "jobs": [ { "jobName": "412901/DEVUSER/ORDTST", "submittedHere": false,
    "message": { "id": "RNQ0121", "text": "Array index not valid (C G D F)." } } ],
  "note": "A job working for this user is waiting on a message: 412901/DEVUSER/ORDTST. ..."
}
```

- It includes database server jobs (such as `QZDASOINIT` running under `QUSER`) that work on this user's behalf, and leaves out interactive sessions.
- The message is looked up for the first three jobs, in the job's log and on `QSYSOPR` and the user's own message queue.
- `submittedHere` says whether this server submitted the job (through `ibmi.jobs.runTest` or an `SBMJOB` with `ibmi.cl.run`).

The note in the answer tells the agent what to do: stop and tell you which job and which message, do not reply to the message, and do not end a job that was not submitted here. Nothing in mcp-for-i replies to a message by itself. If you decide to answer it, see [Message queues](guide:operations).

A narrower version of the same look is added to the result of tools that run a program (`ibmi.jobs.runTest`, `ibmi.cl.run` with `CALL`, `CALLPRC` or `SBMJOB`, a failed SQL `CALL`). It reports only jobs the call could have caused, as `waitingJobs` and `waitingJobsNote`. A connection can switch that off with the setting `watchWaitingJobs: false`.

## Reading another job's log

[ibmi.jobs.log](tool:ibmi.jobs.log) reads the job log of any job: every message with its id, type, severity, time, text, second-level text (cause and recovery) and the program, module, procedure and statement it was sent from and to.

> "Show me the escape and diagnostic messages of 412877/DEVUSER/NIGHTLY, without the help text."

```json
{ "jobName": "412877/DEVUSER/NIGHTLY", "types": ["ESCAPE", "DIAGNOSTIC"], "includeHelp": false }
```

Where the messages come from is in `source`:

- `live`: the job is still on the system with its log, read through `QSYS2.JOBLOG_INFO`.
- `spooled`: the job has ended and its log was printed. Its newest `QPJOBLOG` spooled file is read (up to 60,000 lines) and parsed into the same shape. `spooledFile` names it.

Useful filters: `types`, `minSeverity` (30 and up are the serious ones), `messageId` (`CPF*` for a family), `contains` (text or second-level text), `order` (`newest` first), `limit` (default 200, up to 5000).

To follow a running job, pass the `lastPosition` of one answer as `after` in the next: you get only what was logged since.

> **Note** Reading another user's job log needs what the system asks for it, such as *JOBCTL special authority or being that user.

## Diagnosing a failed or stuck job

When a job failed or seems stuck, start with [ibmi.jobs.diagnose](tool:ibmi.jobs.diagnose). It reads the last 3000 messages of the job's log, live or printed, and gives the answer a person would piece together by hand.

> "Why did 412877/DEVUSER/NIGHTLY fail?"

```json
{
  "verdict": "failed",
  "summary": "RNX1216: Error message CPF4131 appeared during OPEN for file ORDHDR. In APPLIB/ORDERS statement 1200.",
  "ended": { "endCode": 30, "meaning": "The job ended abnormally." },
  "failure": { "id": "RNX1216", "type": "DIAGNOSTIC", "...": "..." },
  "chain": [ "... the messages that led to it, oldest first ..." ],
  "suspect": { "library": "APPLIB", "program": "ORDERS", "statement": "1200", "role": "received" },
  "location": { "source": { "library": "MYLIB", "file": "QRPGLESRC", "member": "ORDERS" }, "line": 57, "confidence": "probable" }
}
```

How it reads the log:

1. The end code from `CPF1164`, when the log has one (`ended`).
2. A question with no reply after it means the job is waiting on it: verdict `waiting`, the question in `waitingOn`.
3. Otherwise the last escape message is the `failure`, or a question answered with a cancel reply (C, D, S or F).
4. The run of serious messages that led to it is the `chain`, oldest first, and its first serious message is the `rootCause`.
5. The nearest program that is not in a system library (`Q*`, `SYSIBM`, `SYSIBMADM`, `SYSPROC`, `SYSTOOLS`) is the `suspect`, with its statement. `role` says whether it `received` the message (it was running the failing statement) or `sent` it.
6. That statement is looked up in the source the module was compiled from (`location`). `confidence` is `exact` for CL, `probable` when the statement matches one source sequence number (right when the module was compiled with `OPTION(*SRCSTMT)`), or `unknown` with notes on what to read instead. Pass `locate: false` to skip this.
7. For a job that is still active and failing or waiting, its call stack is added (`stack`).

The verdict is one of `failed`, `waiting`, `warnings` (serious messages, but the job did not fail: an escape message in a job that ended normally was handled) or `clean`. A job the system records as ended `ABNORMAL` is always `failed` unless it is waiting.

The usual next step is to read the source at the line given, then fix and try again with a test job.

### Where a job is now

[ibmi.jobs.stack](tool:ibmi.jobs.stack) shows the call stack of an active job, newest call first, from `QSYS2.STACK_INFO`. Each entry has the program, module, procedure and statement, and `own: true` for your own code. For a job that waits on a message or loops, it says where.

> "Where is 412901/DEVUSER/ORDTST stuck? Only my own programs."

```json
{ "jobName": "412901/DEVUSER/ORDTST", "ownOnly": true }
```

`allThreads: true` shows every thread of the job, not only the first.

## Holding, releasing and ending jobs

| You ask | What runs on the system |
|---|---|
| "Hold 412877/DEVUSER/NIGHTLY." | `HLDJOB JOB(412877/DEVUSER/NIGHTLY) SPLFILE(*NO)` |
| "Release it." | `RLSJOB JOB(412877/DEVUSER/NIGHTLY)` |
| "End it now." | `ENDJOB JOB(412877/DEVUSER/NIGHTLY) OPTION(*IMMED) DELAY(30)` |

The commands run in the connection's job through `QSYS2.QCMDEXC`. A job is given fully qualified, `number/user/name`. [ibmi.jobs.end](tool:ibmi.jobs.end) ends `*CNTRLD` with a 30-second delay unless told otherwise.

[ibmi.jobs.hold](tool:ibmi.jobs.hold) stops an active job, and keeps a job that waits on a job queue there, until it is released. `holdSpooledFiles: true` also holds the job's spooled files (`SPLFILE(*YES)`). The older `holdOnJobQueue` argument is still accepted but does nothing.

These commands are built by the tools, so they are checked against `denyCommands` (`HLDJOB`, `RLSJOB`, `ENDJOB`), not against `allowCommands`.

### What asks for approval first

These three change the system. Under the default `guarded` policy:

| Approval mode | Hold and release | End |
|---|---|---|
| `prompt` (default) | You are asked, and can allow it for the session. | You are asked every time: "allow for this session" does not cover ending a job. |
| `agent` | The agent must pass `approve: true`. | The agent must pass `approve: true`. |
| `host` | Routine: runs without asking. | You are asked every time (`jobs.end` is in `alwaysConfirm`), except for a job this server submitted itself, which is routine (`jobs.endOwn`). |

Under the `power-user` profile nobody is asked. On a read-only connection, or under the `read-only` profile, all three are refused.

> **Tip** Before ending a job that waits on a question, run `ibmi.jobs.diagnose` on it. Ending it is usually safer than answering it blind, but you will want to know why it asked.

## Trying a program out: ibmi.jobs.runTest

A program that has not run before may ask a question nobody is there to answer. Called in the connection's own job (with `ibmi.cl.run` or an SQL `CALL`) it leaves that shared job waiting on a message. Submitted to batch with `INQMSGRPY(*RQD)` it waits for ever and holds its job queue. [ibmi.jobs.runTest](tool:ibmi.jobs.runTest) avoids both: it submits the command as a batch job, watches it, and ends it at the first question or when its time is up.

> "Try out MYLIB/ORDERS with parameter A in a batch job, with MYLIB and APPLIB on the library list."

```json
{
  "command": "CALL PGM(MYLIB/ORDERS) PARM('A')",
  "jobName": "ORDTST",
  "libraryList": ["MYLIB", "APPLIB", "QGPL"],
  "timeoutSeconds": 90
}
```

### What happens on the system

1. **Checks before submitting.** The tool asks the system who the connection is and what time it is, and makes sure no job of the same name and user has just entered the system. If the job services do not answer, the outcome is `not-available`; if a job of that name is there, `not-started`. Either way nothing is submitted.
2. **The submit.** It runs, in the connection's job, with a 30-second limit:

   ```text
   SBMJOB CMD(CALL PGM(MYLIB/ORDERS) PARM('A')) JOB(ORDTST7K2Q) INLLIBL(MYLIB APPLIB QGPL) INQMSGRPY(*DFT) LOG(4 00 *SECLVL)
   ```

   `JOBD`, `JOBQ` and `CURLIB` are added when you give them. The job name keeps the first six characters of `jobName` and adds four random ones; without `jobName` it is `T`, four characters of the time and three random ones. `LOG(4 00 *SECLVL)` makes sure the job log is complete.
3. **Finding the job.** The new job is the one of this user and this name that entered the system since the submit and, when the connection's job is known, was submitted by it. Only when exactly one job fits is it taken; otherwise the outcome is `not-found` and nothing is ended.
4. **Watching.** The job is looked at every second at first, then every two, then every five seconds. While it runs, its last log messages are kept for the result.
5. **The end.** When the job leaves the system's active jobs, the result says how it ended.

### Questions (inquiry messages)

The job runs with `INQMSGRPY(*DFT)`: when it asks a question, the system gives the message's default reply straight away, so the job never sits waiting for a person. The tool itself never replies to anything.

At every look the tool searches for a question from the job: in the job's log, and on `QSYSOPR` and the job user's own message queue (where `SNDUSRMSG` questions land). A queue the user may not read is skipped. Status `MSGW` alone does not count as a question, because a program that waits for work on a message queue shows the same status.

When a question is found, with `onInquiry: "end"` (the default) the job is ended with `ENDJOB OPTION(*IMMED)` and the outcome is `ended-on-inquiry`. The result carries the question in `inquiry`:

```json
{
  "ok": false, "outcome": "ended-on-inquiry", "jobName": "412901/DEVUSER/ORDTST7K2Q",
  "inquiry": { "id": "RNQ0121", "text": "Array index not valid (C G D F).", "count": 1 },
  "ended": { "byWatcher": true, "verified": true },
  "note": "The job asked a question (...) and was ended; nobody was asked to reply. Find why the program asks before running it again: do not resubmit it unchanged."
}
```

Because the default reply is given at once, the program may carry on for up to a few seconds, until the next look, and may even finish in between. When a job has ended by itself, the tool still checks the message queues for a question it asked; if it finds one, the outcome is `completed-after-inquiry`, not `completed`. Treat such a run's result as unreliable.

With `onInquiry: "report"` the job is left as it is and the outcome is `waiting-on-inquiry`.

> **Warning** A default reply is not a considered answer. For some messages it means "cancel", for others "ignore and carry on". A run that asked a question did not test what you meant to test.

### Timeouts, and what happens to the job afterwards

`timeoutSeconds` (default 120, from 5 to 3600) counts from the submit and includes the time spent on the job queue. When it runs out:

- **Still on the job queue.** The job is taken off the queue (ended) and the outcome is `not-started`. The note names the queue and its state: something ahead of the job is holding the queue.
- **Still running.** With `onTimeout: "end"` (the default) the job is ended with `ENDJOB OPTION(*IMMED)` and the outcome is `ended-on-timeout`. If it needs longer, run it again with a larger `timeoutSeconds`.
- **Finished just then.** If the end is refused because the job has finished meanwhile, the tool reports how it finished instead.
- **The end failed.** The outcome is `still-running` and the note says to tell the person now.
- **`onTimeout: "report"`.** The job is left running and the outcome is `still-running`. It stays remembered as submitted from here, so ending it later with `ibmi.jobs.end` is routine in host mode.

After every end the tool checks up to three times that the job has really left the active jobs. `ended.verified` is true only when it saw that; a job still shown as ending is not verified.

If the watch itself breaks (three looks in a row fail, or looks still fail once time is up), the job is ended so it is not left running unwatched, and the outcome is `watch-lost`. A look that is only slow (no answer in 15 seconds) is waited out until the time limit.

If the submit itself does not answer in 30 seconds, the tool looks for the job from a new job. If it finds exactly one that the connection's job submitted, it ends it; if it finds one by name alone, it leaves it and names it. The outcome is `submit-timed-out`. A submit can hang because `SBMJOB` runs the command's validity checker in the connection's own job; if that job is now waiting on a question, the result gains `stuckJob` and `stuckJobNote` (see the connection setting `stuckConnectionJob`).

The ends the tool issues itself ask nobody: they are covered by the approval of the call that submitted the job. When the connection's policy denies `ENDJOB` (in `denyCommands`, or an `allowCommands` list without it), the tool never ends the job: `onInquiry` and `onTimeout` both act as `report`.

### Outcomes

| Outcome | Meaning |
|---|---|
| `completed` | Ended normally and no question from it was found. The only outcome with `ok: true`. |
| `completed-after-inquiry` | Ended by itself, but it asked a question that got the default reply. |
| `failed` | Ended abnormally. Read its job log. |
| `ended-on-inquiry` | Asked a question and was ended. |
| `waiting-on-inquiry` | Asked a question and was left (report mode, a policy that forbids ending, or an end that failed). |
| `ended-on-timeout` | Still running at the time limit and ended. |
| `still-running` | Still running at the time limit and left, or the end failed. |
| `not-started` | The system refused the submit, a job of that name had just entered the system, or the job never left its job queue. |
| `not-found` | Submitted, but no single job could be identified as the new one. Not watched, not ended. |
| `not-available` | Nothing was submitted: jobs cannot be watched on this system or with this user. |
| `submit-timed-out` | The submit did not answer in time; see above. |
| `watch-lost` | The job could no longer be watched and was ended (or could not be ended; the note says so). |
| `unknown` | The system no longer knows the job. |

Every result has a `note` that says what happened and what to do next. Every run leaves a `QPJOBLOG` spooled file: pass the `jobName` to `ibmi.jobs.diagnose` to read it.

### Approval and policy

- The command is held to the connection's `denyCommands` and `allowCommands` as if it were run directly. The `SBMJOB` is held to them too, so an `allowCommands` list must name `SBMJOB` as well as the command.
- The libraries of `jobQueue` and `jobDescription`, and those in `libraryList` and `currentLibrary`, are checked against `denyLibraries` and `allowLibraries`.
- The `SBMJOB` as it will run goes through the same approval as `ibmi.cl.run`. Under the default guarded policy: in `prompt` mode you are asked and see the full `SBMJOB` text; in `agent` mode the agent passes `approve: true`; in `host` mode it runs without asking unless the command inside is critical (for example a `DLT*` command, or a library outside `trustedLibraries`).
- A read-only connection, or the `read-only` profile, refuses it.

### Limits worth knowing

- The watch runs inside the tool call. Keep `timeoutSeconds` under your client's own time limit for a tool call: if the client gives up first, or the server stops, the job is no longer watched.
- On a slow system a look, the end and its check can each take many seconds, so the call can return well after `timeoutSeconds`.
- A job description with its own `USER` runs the job under another user. Such a job is not found (`not-found`) and so not watched.
- `command` is one CL command on one line, without `/* */` comments or double quotes, and not an `SBMJOB` itself.

The connection settings `testJobTimeoutSeconds`, `testJobOnInquiry` and `testJobOnTimeout` change the defaults for a connection; the tool's own arguments win.
