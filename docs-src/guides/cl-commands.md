---
title: Running CL commands
summary: Run CL, QShell and PASE commands with ibmi.cl.run, know which job they run in, and read what they report.
---

[ibmi.cl.run](tool:ibmi.cl.run) runs one command on the IBM i. It is how the agent creates a source file, changes a job attribute, calls a program or submits a job when no more specific tool fits.

| You ask | The agent calls |
|---|---|
| "Create a source file QRPGLESRC in MYLIB." | `ibmi.cl.run` with `CRTSRCPF FILE(MYLIB/QRPGLESRC) RCDLEN(112)` |
| "Add APPLIB to the library list for this session." | `ibmi.cl.run` with `ADDLIBLE LIB(APPLIB)`, or better [ibmi.libl.add](tool:ibmi.libl.add) |
| "List the files in my project directory." | `ibmi.cl.run` with `environment: "pase"` and `ls -l`, `cwd: "/home/DEVUSER/project"` |
| "Run the make script in my project." | `ibmi.cl.run` with `environment: "qsh"` |
| "Submit the nightly order job." | `ibmi.cl.run` with `SBMJOB CMD(CALL PGM(APPLIB/ORDNIGHT)) JOB(ORDNIGHT)` |

Prefer a dedicated tool when there is one (members, objects, libraries, jobs, spooled files): those check their arguments, return structured results and say exactly what they change.

## The three environments

`environment` decides how and where the command runs.

| Environment | What runs | Where | Library list |
|---|---|---|---|
| `ile` (default) | A CL command, through `CALL QSYS2.QCMDEXC('...')` | The connection's SQL job | The connection's, and changes last |
| `qsh` | A QShell command | A new QShell job over SSH | The connection's, set first with `liblist` |
| `pase` | A PASE shell command | The SSH session's PASE shell, in `cwd` | None set |

### `ile`: CL in the connection's job

The command is run through SQL, so it goes where SQL goes (see [Running SQL](guide:sql)):

- With the persistent SQL job (Mapepire) it runs in the connection's own long-lived job, as a Mapepire CL request. Anything it changes in the job lasts for later SQL and CL calls: `ADDLIBLE`, `CHGCURLIB`, `OVRDBF`, `CHGJOB`, and objects created in `QTEMP`.
- Under the QZDFMDB2 fallback it runs in a new job that ends with the call. The connection's library list is set first, so `*LIBL` lookups work, but nothing it changes in the job survives: a `QTEMP` object created now is gone by the next call.

This is why the job matters. For example, with the persistent job:

1. "Create a work file in QTEMP." `CRTPF FILE(QTEMP/WORK) RCDLEN(80)`
2. "Copy the open orders into it." `ibmi.sql.execute` with an `INSERT INTO QTEMP.WORK ...`
3. "Show me what is in it." `ibmi.sql.query` on `QTEMP.WORK`

All three run in the same job and see the same QTEMP. Under QZDFMDB2 step 2 would fail, because step 1's QTEMP no longer exists.

`cwd` is not used in `ile`.

### `qsh`: QShell

The command is passed to QShell (`/QOpenSys/usr/bin/qsh`) in a job of its own, over SSH. That job starts from a job description that knows nothing of the connection's library list, so the server sets the connection's library list and current library first with the QShell `liblist` builtin, in the same QShell run. CL started from QShell with `system` sees that list.

Nothing it changes lasts beyond the call. `cwd` is its working directory (default: the connection's home directory).

### `pase`: a PASE shell command

The command runs in the PASE shell of the SSH session, in `cwd` (default: the connection's home directory). No library list is set. Use it for IFS work and open-source tools: `ls`, `git`, `make`, `grep`.

## What comes back

The answer always has:

- `ok`: true when the command ended with code 0.
- `code`, `signal`, `stdout`, `stderr` and `command`.
- `environment` and `timeoutMs`.

What you find in `stdout` and `stderr` depends on the environment:

- `ile`: on success both are empty. When the connection uses its persistent SQL job, the answer also has `messages`: up to ten completion, informational and diagnostic messages the command left in the job log, each with `id`, `type` and `text` (for example `CPC2102`, "Library MYLIB created"). Under QZDFMDB2 there is no `messages` field, because the command ran in a job that has ended. On failure `ok` is false and `stderr` holds the escape and diagnostic messages, for example `CRTSRCPF failed: CPF5813: File QRPGLESRC in library MYLIB already exists. CPF7302: File QRPGLESRC not created in library MYLIB.`
- `qsh` and `pase`: the command's own output and exit code.

> **Tip** For more of the job log than `messages` gives, ask for it next: [ibmi.joblog.get](tool:ibmi.joblog.get) reads the connection's own job when the persistent SQL job is in use. See [Job logs](guide:job-logs).

A command that fails does not make the tool call fail. The agent should read `ok` and `stderr`.

## Time limits

`timeoutMs` defaults to 45000 (45 seconds) and can be set from 1000 to 300000.

- `ile`: when the limit is reached the statement running the command is cancelled on the IBM i, as for SQL. If it does not stop within 5 seconds the connection's SQL job is ended and reopened on the next call. The answer has `ok: false` and a "timed out" message in `stderr`. [ibmi.sql.cancel](tool:ibmi.sql.cancel) stops a running `ile` command the same way.
- `qsh` and `pase`: the answer has `ok: false`, `code: 1` and the "timed out" text in `stderr`. The command is not stopped on the IBM i and may still be running.

## Programs that wait, and jobs you submit

A program you `CALL` in the `ile` environment runs in the connection's shared job. If it sends an inquiry message, nobody is there to answer: the job waits, and the call times out.

To help with this, the answer gains extra fields after some commands in the `ile` environment:

- After a command that calls a program or submits a job (`CALL`, `CALLPRC`, `SBMJOB`), and after any command that failed or timed out, the server looks for jobs working for your user that now wait on a message (`MSGW`) and that this call could have caused: a job submitted from this server, or one that asked a question in the last ten minutes. When it finds any, the answer has `waitingJobs` and `waitingJobsNote`. The look is given about six seconds and never makes the call fail.
- After a timeout, when the statement still running in the connection's job is the one this call started, that job is looked at from a separate job. If it is waiting on a question it asked during the call, the answer has `stuckJob` and `stuckJobNote`. By default it is reported and left for you or an operator to answer or end; the connection setting `stuckConnectionJob: "end"` lets the server end it (`ENDJOB OPTION(*IMMED)`) when the policy does not deny `ENDJOB`.
- After a successful `SBMJOB` in the persistent SQL job, the answer has `submittedJob`, the qualified name of the job it submitted, read from the job's own completion message. The server remembers it, so ending it later counts as ending your own job.

Set `watchWaitingJobs: false` on a connection to turn off the look for waiting jobs.

> **Warning** To try a program that has not run before, use [ibmi.jobs.runTest](tool:ibmi.jobs.runTest). It submits the program as a batch job that never waits for a reply, watches it, and ends it if it asks a question, so the connection's job is never left stuck.

## Approval and policy

`ibmi.cl.run` is the `cl.run` operation. Policies and approval modes are described in [Safety](guide:safety).

- On a read-only connection (`readOnlyMode`) and under the `read-only` policy it is refused.
- In `ile`, the command name is held to the connection's `denyCommands` and `allowCommands`. A library qualifier is ignored when matching, and entries can be generic (`DLT*`). `denyCommands` always wins; a non-empty `allowCommands` allows only what it lists.
- In `qsh` and `pase`, CL started with `system` or `cl` inside the text is checked against `denyCommands`. Shell text cannot be fully checked, so a non-empty `allowCommands` refuses `qsh` and `pase` entirely.
- `cwd` is held to `allowPaths` and `denyPaths`.
- Under the `guarded` policy with approval mode `prompt` (the default), you are asked before the command runs and can allow `cl.run` for the rest of the session. That allowance does not cover commands that destroy or stop something (the `confirmClCommands` list: `DLT*`, `CLR*`, `END*` and so on); those ask each time. `qsh`, `pase`, and CL that starts a shell (`QSH`, `STRQSH`, a call to the PASE or QShell entry programs, even inside `SBMJOB CMD(...)`) are always asked about, each time.
- With approval mode `agent`, the agent must pass `approve: true`.
- With approval mode `host`, your MCP client's own approval covers routine commands, and you are asked only for critical ones: shell commands, the commands in `confirmClCommands` (by default `DLT*`, `CLR*`, `RMV*`, `RNM*`, `MOV*`, `END*`, `RST*`, `PWRDWNSYS`, `RCLSTG`, `INZSYS`, user profile, authority and system value commands, and `RUNSQLSTM`; `RMVLIBLE`, `DLTOVR` and `ENDDBG` stay routine), a `QCMDEXC` or `RUNSQL` whose text cannot be read, and writes to a library outside `trustedLibraries` when that list is set. The command inside an `SBMJOB CMD(...)` is checked as if it ran directly.
- Under `power-user` it runs without asking.

## Worked example

You ask: "Create QRPGLESRC in MYLIB and tell me if it already existed."

1. The agent calls `ibmi.cl.run`:

   ```json
   { "command": "CRTSRCPF FILE(MYLIB/QRPGLESRC) RCDLEN(112)", "connectionName": "DEV400" }
   ```

2. Under the default guarded policy you are asked to confirm `cl.run`, with the command shown.
3. The file exists already, so the answer is:

   ```json
   {
     "ok": false,
     "environment": "ile",
     "code": 1,
     "stderr": "CRTSRCPF failed: CPF5813: File QRPGLESRC in library MYLIB already exists. CPF7302: File QRPGLESRC not created in library MYLIB.",
     "command": "CRTSRCPF FILE(MYLIB/QRPGLESRC) RCDLEN(112)"
   }
   ```

4. The agent reports that the file was already there, and nothing was changed.
