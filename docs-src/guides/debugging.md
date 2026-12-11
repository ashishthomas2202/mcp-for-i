---
title: Debug service and the workbench
summary: Check whether a system is ready for debugging, start or stop the IBM i Debug Service, and open the workbench page for jobs and readiness.
---

Today the agent can find out whether programs on a system can be debugged from your computer, tell you exactly what is in the way, and start or stop the IBM i Debug Service. It can also hand you a link to the workbench, a page on your computer that shows jobs, job logs with their diagnosis, and the same readiness check.

Running a debug session (breakpoints, stepping, variables) is not available yet. See the end of this page.

## What you can ask for

| You ask | The agent calls |
|---|---|
| "Can I debug MYLIB/ORDERS on DEV400 from here?" | [ibmi.debug.ready](tool:ibmi.debug.ready) with `library` and `program` |
| "Is the debug service running?" | [ibmi.debug.status](tool:ibmi.debug.status) |
| "Start the debug service." | [ibmi.debug.startService](tool:ibmi.debug.startService) |
| "Stop the debug service." | [ibmi.debug.stopService](tool:ibmi.debug.stopService) |
| "Let me look at the jobs myself." | [ibmi.workbench.open](tool:ibmi.workbench.open) |
| "Show me that failed job in the workbench." | [ibmi.workbench.open](tool:ibmi.workbench.open) with `jobName` |
| "Show me the debug readiness page." | [ibmi.workbench.open](tool:ibmi.workbench.open) with `view: "debug"` |

## What the IBM i Debug Service is

The IBM i Debug Service is the server-side part of graphical debugging on IBM i: a job on the system that debug clients (such as the IBM i debugger in VS Code) connect to over TLS. It is installed under `/QIBM/ProdData/IBMiDebugService` and keeps its certificate under `/QIBM/UserData`. It works together with the debug server that `STRDBGSVR` starts.

Three ports matter:

| Port | What listens | Connection setting |
|---|---|---|
| 8005 | The Debug Service | `debugPort` |
| 8008 | Service entry points (stopping in a job someone else starts) | `debugSepPort` |
| 3825 | The debug server started by `STRDBGSVR` | fixed |

Getting a system ready is where most time goes: the service not running, an old level, a certificate that does not name the host you connect to, a port closed between your PC and the system, a program compiled without debug data.

## Worked example: is this program debuggable?

The person asks: "Can I debug MYLIB/ORDERS on DEV400 from my machine?"

```json
{ "tool": "ibmi.debug.ready", "arguments": { "connectionName": "DEV400", "library": "MYLIB", "program": "ORDERS" } }
```

```json
{
  "connectionName": "DEV400",
  "host": "dev400.example.com",
  "port": 8005,
  "sepPort": 8008,
  "serviceVersion": "3.0.0",
  "ready": false,
  "summary": "1 thing(s) to put right first: MYLIB/ORDERS can be debugged.",
  "checks": [
    { "id": "installed", "title": "Debug Service installed", "ok": true, "detail": "Version 3.0.0." },
    { "id": "running", "title": "Debug Service running", "ok": true, "detail": "Listening on port 8005 (job 123456/QDBGSRV/QDBGSRV)." },
    { "id": "program", "title": "MYLIB/ORDERS can be debugged", "ok": false,
      "detail": "None of its modules has debug data.",
      "fix": "Compile it with DBGVIEW(*SOURCE) (or *LIST / *ALL).", "who": "you" }
  ]
}
```

(The passing checks for the debug server, certificate, network and password are left out above.) The agent tells you the one thing to fix and that you can fix it yourself: recompile with `DBGVIEW(*SOURCE)`.

## What ibmi.debug.ready checks

[ibmi.debug.ready](tool:ibmi.debug.ready) only looks. It starts nothing, and on the network it makes one TLS handshake to the debug port and sends nothing after it. It is allowed on read-only connections.

| Check | How | When it fails, who fixes it |
|---|---|---|
| Debug Service installed | Reads the service's `package.json`; version 3 or later is needed | Administrator: install or update the Debug Service PTF |
| Debug Service running | A listener on the debug port, from `QSYS2.NETSTAT_JOB_INFO` | Administrator: start it (or ask the agent to) |
| Debug server running | A listener on port 3825 | Administrator: run `STRDBGSVR` |
| Service entry point port | A listener on port 8008 | Reported only; it never blocks |
| Certificate | Reads `debug_service.crt` from the service's certs folder; checks it is in date and issued for the host name this connection uses | You: connect by a name the certificate holds. Administrator: renew it and regenerate the Debug Service trust store |
| Port reachable from this computer | One TLS handshake to the debug port; the certificate presented must be trusted by this computer or be the very certificate in the service's folder | Administrator: open the port from your PC (check the VPN too) |
| Password for the debug session | Whether the connection has a stored password | You: save the password with the connection |
| The program can be debugged | When `library` and `program` are given: debug data in its ILE modules, from `QSYS2.BOUND_MODULE_INFO` | You: recompile with a debug view |
| Source matches the program | Whether the source member changed after the module was compiled | You: compile again |

Each check has `ok`: `true` (fine), `false` (stops debugging) or `null` (could not tell, for example an OPM program with no ILE modules to read). `ready` is true when no check is `false`, the service entry point check aside.

Use `checkNetwork: false` to skip the handshake, for example when the agent runs on a different machine from the one you will debug from.

Not checked: your authority to `STRDBG` and `STRSRVJOB`, and to the program itself. A session that is refused for authority would say so when it starts.

## Status, start and stop

[ibmi.debug.status](tool:ibmi.debug.status) runs one query for a listener on the debug port, on IPv4 or IPv6, and returns `running`, `port` and the `job` that holds it. It reads only.

[ibmi.debug.startService](tool:ibmi.debug.startService) submits the service's start script as a batch job:

```text
SBMJOB JOB(QDBGSRV) JOBQ(QSYS/QUSRNOMAX) JOBD(QSYS/QSYSJOBD) OUTQ(QUSRSYS/QDBGSRV) USER(QDBGSRV)
       CMD(QSH CMD('/QIBM/ProdData/IBMiDebugService/bin/startDebugService.sh'))
```

It returns when the job is submitted, not when the service is listening, so the agent checks with `ibmi.debug.status` a little later. The connection's user needs authority to submit a job under the `QDBGSRV` profile.

[ibmi.debug.stopService](tool:ibmi.debug.stopService) runs `/QIBM/ProdData/IBMiDebugService/bin/stopDebugService.sh`. It ends debug sessions other people may be using.

> **Note** Both start and stop change the system. They are refused on read-only connections and under the `read-only` policy profile. Under the default guarded policy you approve each one in your MCP client. In host approval mode, start is routine and stop always asks you.

## The workbench page

[ibmi.workbench.open](tool:ibmi.workbench.open) returns a link to a page that runs inside the MCP server on your computer:

```text
http://127.0.0.1:3982/?t=<key>&c=DEV400
```

- It listens on `127.0.0.1` only, on port 3982 or another free port.
- The `t` value is a key for this server process. The link works only on this computer, stops working when the MCP server stops, and should not be posted anywhere.
- `jobName` opens it on one job; `view: "debug"` opens the readiness view.

The page has two views.

**Jobs.** Find jobs by name (`NIGHT*` finds all that start so), user and state (all, active, ended). Open a job to see:

- the diagnosis: the failing message, what led to it, the program and source line, and, for an active job, where it stands now;
- the job log, with a filter, a search box and buttons to step from one problem to the next;
- for an active job, a "Follow new messages" box that adds new messages every few seconds.

**Paste log** reads a printed job log (the text of a QPJOBLOG spooled file, or what `DSPJOBLOG` printed) and diagnoses it the same way.

**Debug readiness.** Runs the same check as `ibmi.debug.ready`, for a library and an optional program, and shows each check with what to do and whether it is for you or an administrator.

The page has no logic of its own about the system. It calls the same tools the agent calls, through this server, and it can call only these, all of which read: `ibmi.jobs.find`, `ibmi.jobs.log`, `ibmi.jobs.diagnose`, `ibmi.jobs.stack`, `ibmi.joblog.parse`, `ibmi.source.locateStatement` and `ibmi.debug.ready`. The connection's library policy applies to the page as it does to the agent.

> **Tip** A good pattern: ask the agent why a job failed, then ask it to "show me in the workbench". It passes the job name, and you land on the same diagnosis with the full log beside it.

## Not available yet

These are planned and not part of the tools today:

- starting a program under debug, or attaching to a running job;
- breakpoints;
- stepping, continuing and ending a debug session;
- reading the call stack and variables at a stop, and changing variables.

Until then, use the readiness check to get the system ready, and debug from an IDE such as VS Code with the IBM i debugger.
