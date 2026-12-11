# Changelog

## 0.10.0

- The same as 0.9.0. The version number was raised by a second release run; nothing in the tools changed.

## 0.9.0

Fixes from a review of every tool against the documentation. Some defaults are stricter than before; they are listed first.

### Changed behaviour

- Writing an IFS file (`ibmi.ifs.write`) now asks under the guarded profile, like the other writes. `ifs.write` is in the default `requireApprovalFor` list.
- "Allow for this session" covers routine work only. Deletes, ends, renames and moves, and CL or SQL that destroys (`DLTLIB`, `CLRPFM`, `DROP TABLE` ...), ask every time.
- `denyCommands` also stops CL a tool builds itself (`ibmi.jobs.hold`, the journal tools, receiver retention ...). `allowCommands` still concerns only CL the agent writes.
- `ibmi.journal.receivers.retention` deletes only receivers that have been saved. `includeUnsaved: true` deletes unsaved ones too. Each receiver's library is checked against the library rules.
- `ibmi.jobs.list` lists active jobs only, as it always said. `includeNotActive: true` adds jobs on a job queue and ended jobs with output.
- Member write, create, rename and delete, and source file create, refuse system libraries. `ibmi.qsys.libraries.create` refuses names reserved for system libraries.
- The read-only profile refuses the operations that always ask, such as `ibmi.audit.purge`.
- `ibmi.authority.object.get` no longer assumes `*FILE`: without `objectType` it returns every object of that name. Rows carry `owner`, `primaryGroup` and `authorizationList`; the `inherited` field, which never held that, is gone.
- `ibmi.audit.list` and `ibmi.audit.export` refuse a `since` that is not a date, and `ibmi.connections.delete` reports a connection that does not exist, instead of carrying on silently.
- `single: true` without the persistent SQL job is refused for text that holds semicolons, instead of being cut into pieces.
- An agent may no longer change `sqlTransport` through `ibmi.connections.update`.

### Fixed

- `ibmi.jobs.hold` sent a parameter `HLDJOB` does not have and always failed. It now sends `SPLFILE(*YES|*NO)` (`holdSpooledFiles`); `holdOnJobQueue` is accepted and does nothing.
- `ibmi.journal.startIfs` and `ibmi.journal.endIfs` used commands that do not exist. They use `STRJRN` and `ENDJRN`.
- `ibmi.subsystems.list` and `ibmi.subsystems.status` read the system's own list (`QSYS2.SUBSYSTEM_INFO`): an active subsystem with no jobs is listed, with its status, library and job limit. `includeInactive` lists the ones not started.
- `ibmi.spool.list` with a user and a simple job name found nothing.
- `ibmi.dataarea.write` rejected `*DEC` and `*LGL` data areas when a client filled in `startPosition: 1`.
- `ibmi.search.members` with more than 1000 member names dropped every hit.
- `ibmi.qsys.members.list` `changedSince` was off by the time-zone offset.
- `ibmi.libl.add` and `ibmi.libl.remove` on a connection with no saved list replaced the job's list with one library. They start from the list the job really has.
- `ibmi.deploy.sync` and `ibmi.deploy.compare` skip `.git`, `.svn` and `.hg` on both sides, so a sync neither uploads them nor deletes them as remote extras. A link in the local folder is followed only to a file inside that folder.
- `ibmi.deploy.uploadDirectory` answered OK when files failed. It reports them.
- A `ibmi.deploy.sync` dry run needed approval and was refused on a read-only connection, though it changes nothing.
- `ibmi.ifs.delete` asked the person before it checked the path, so an approved delete could then be refused.
- `ibmi.ifs.list` returned an empty list for a path that does not exist, and a wrong path for a single file.
- `ibmi.search.ifs` and `ibmi.find.ifs` had no limit. They take `maxResults` and `timeoutMs` and say when the result was cut.
- `ibmi.cl.run`: an ILE command that worked returns the job's messages; a `qsh` or `pase` command that runs past its time returns a result instead of an error.
- `ibmi.debug.status` and `ibmi.debug.ready` disagreed on an IPv6 listener.
- A saved action with the name of a built-in one never ran.
- A library-list profile that left a field out wiped that setting on connect.
- A library delete and a receiver delete asked twice.
- `ibmi.tn5250.disconnect` ended the leftover job even on a read-only connection.
- `MCP_FOR_I_SESSION_IDLE_MS`, `MCP_FOR_I_SESSION_PING_MS` and `MCP_FOR_I_SESSION_RECONNECT_ATTEMPTS` had no effect. They apply when the matching setting is left at its default.
- `privateKeyPath` may start with `~`.
- The npm package carries the skills. "Update skills" no longer replaces the skills folder of a source checkout.

### For agents

- Every tool parameter has a description in the schema an agent reads (458 had none). They come from the documentation: `npm run docs:help`.
- `approve` is described as it works: it counts only when the connection's `approvalMode` is `agent`.
- Tool labels: opening an SQL job and setting its trace are no longer marked destructive.

### Documentation

- The older pages under `docs/` and the skills are corrected where they described tools or behaviour that does not exist.

## 0.8.1

- The README and the package now link to the documentation site, https://ashishthomas2202.github.io/mcp-for-i/. No change to the tools.

## 0.8.0

- `ibmi.sql.explain` shows how Db2 for i would run one read-only statement (Visual Explain): the plan as a tree and the indexes the database advises. With `run: true` the statement is run so the plan carries actual figures. Needs the persistent SQL job (Mapepire).

- `ibmi.sql.cancel` stops the SQL this server is running on a connection right now, including calls waiting for their turn in the SQL job.

- `ibmi.sql.execute` takes `single: true` for one statement that holds semicolons of its own: a procedure, function or trigger with a `BEGIN ... END` body, or a compound statement. The text is sent to the database whole. Without it the text is cut at every semicolon, as before, so such a statement failed with a syntax error at its first inner semicolon.

- SQL jobs of your own. `ibmi.sql.jobs.open` opens a job beside the connection's own, under a name, with its own `naming` (`system` or `sql`), `libraries`, `isolation` and `autoCommit`; `ibmi.sql.jobs.list` and `ibmi.sql.jobs.close` show and end them (eight at most per connection). `ibmi.sql.query`, `ibmi.sql.execute` and `ibmi.sql.explain` take `job` to run there. Such a job starts on the system with its first statement, has its own library list and QTEMP, and is ended when the connection is closed. With `autoCommit: false` its changes wait for `COMMIT` or `ROLLBACK`, which needs the files to be journaled.

- `ibmi.sql.trace` sets what the SQL server writes down of a job's requests (`OFF`, `ON`, `ERRORS`, `DATASTREAM`) and returns the trace gathered so far. A Mapepire server that runs as a shared service does not give its trace out; the tool says so.

- A statement that ran out of time is reported as timed out, not as cancelled.

- Documentation site: guides for every area and a reference of every tool and parameter, built from the tools the server registers and published at https://ashishthomas2202.github.io/mcp-for-i/. `npm run docs:build` builds it; `npm run docs:check` fails when a tool or a parameter has no description.

- MIT licence.

## 0.7.0

- 5250: a connection can have more than one session. Every `ibmi.tn5250.*` tool takes an optional `session`. A connection's first session has no name, as before. `ibmi.tn5250.connect` with `session: "new"` opens one more under the first free name (`2`, `3` ...), or with a name of your own (up to 16 letters, digits, `-` or `_`); the result's `session` is the name to pass to the other tools, and `sessionKey` (`CONNECTION#name`) is what the live view's `s` parameter and `ibmi.tn5250.disconnect`'s result carry. Each session has its own live page. A device name saved for the connection (`tn5250DeviceName`) is used by its first session only. Without `session` every tool behaves as it did.

## 0.6.1

- `ibmi.qsys.sourcefiles.list` lists every source file of a library, with its description. It told a source file by its name (one that ends in `SRC`), so a library's other source files (`QRPGLEBKP`, `QSQLPROCS`, `SOURCE` and the like) were left out. The system catalogue is asked which files are source files; the earlier way remains for when it cannot be asked.

## 0.6.0

- New `ibmi.jobs.find`: jobs in any state (active, on a job queue, ended with output), with how each ended.
- New `ibmi.jobs.log`: the job log of any job with every column (type, second-level text, the programs, modules, procedures and statements a message went from and to), filters, and `after` to follow a running job. A job whose log was already printed is read from its `QPJOBLOG` spooled file and returned in the same shape.
- New `ibmi.jobs.diagnose`: why a job failed or is stuck, in one call: verdict, the message that ended it, the messages that led to it, the program of the site's own nearest the cause with its statement and source line, and the call stack of a job that is still active.
- New `ibmi.jobs.stack`: a job's call stack.
- New `ibmi.joblog.parse`: the same reading for job log text that was saved or pasted.
- New `ibmi.source.locateStatement`: from a program and a statement number to the source member and line, with how sure the line is.
- New `ibmi.debug.ready`: whether the system can be debugged from this computer (Debug Service installed, level, running; certificate in date and issued for the host name; debug port reachable; stored password; debug data of a program), with what to do about each thing that is not.
- New `ibmi.workbench.open`: a link to a local page (127.0.0.1, keyed) that shows jobs, job logs with their diagnosis and the readiness check to the person, whatever agent they use. The page can call only tools that read.
- All of the above only read. See [tools](docs/tools.md) and [debugging](docs/debugging.md).

## 0.5.0

- New `ibmi.jobs.runTest`: run a CL command as a watched batch job. The job is submitted with `INQMSGRPY(*DFT)`, looked at until it ends, and ended if it asked a question or is still running or queued when its time is up (default 120 s). A watch that is lost ends the job too. The result says how it ended, and what is not known. The job's command is held to the connection's policy as if it were run directly. See [tools](docs/tools.md) for the outcomes and the limits.
- New `ibmi.jobs.waiting`: the jobs working for the connection's user that wait on a message, including database server jobs running under another user on its behalf.
- `ibmi.cl.run` adds `waitingJobs` and `waitingJobsNote` to its result when such a job exists, after a command that calls a program or submits a job, or that failed. So do `ibmi.jobs.runTest` and a failed `ibmi.sql.execute` `CALL`. `watchWaitingJobs: false` switches the look off for a connection.
- When `ibmi.cl.run` (ILE), `ibmi.sql.execute` or the submit of `ibmi.jobs.runTest` times out and the connection's own job is waiting on a question it asked during the call, the result says so (`stuckJob`, `stuckJobNote`), looked at from a new job. Before, the connection let go of the job and nothing said that it kept waiting on the operator's queue. With `stuckConnectionJob: "end"` the job is ended as well; the default reports. A job that is only slow, that waits on a message queue without such a question, or that now works for another user is left alone.
- Jobs the server ends by itself are recorded in the audit record of the tool call (`serverEndedJobs`).
- `ibmi.cl.run` returns `submittedJob` for an `SBMJOB` when the job can be identified (persistent SQL job, ILE environment). In host mode a job submitted from this server is ended as `jobs.endOwn`, which is routine; ending any other job still asks. Add `jobs.endOwn` to `alwaysConfirm` to be asked for those too. `prompt` and `agent` mode are unchanged.
- New connection settings `testJobTimeoutSeconds`, `testJobOnInquiry`, `testJobOnTimeout`, `watchWaitingJobs` and `stuckConnectionJob`.

## 0.4.1

- Fix `ibmi.sql.query` and the SQL source reader returning 2,000 rows as a complete result on Mapepire connections. The adapter stopped paging after the first two pages (1,000 + 1,000 rows) because continuation responses omit `has_results`; paging now follows `is_done`.
- `ibmi.sql.query` reports `truncated`, `totalRows` and the cursor only from what the transport proved, repeats them on every cursor page, and returns a `completenessProof` in its metadata. When completion cannot be proven it returns an error, never partial rows.
- `ibmi.qsys.members.read` checks the lines it read against the member's record count on both its SQL and its stream-file route, and fails on a mismatch.
- QZDFMDB2 results are trusted only when the closing `N RECORD(S) SELECTED.` line arrives and matches the rows read, the command exited cleanly and neither output stream carries an SQL diagnostic. A value that contains a line break, or a data mapping error that prints a wrong value, now fails with the reason instead of returning wrong rows. A timeout closes the command's SSH channel.
- On QZDFMDB2 the row limit is added at the end of the statement, before a trailing isolation or read-only clause. A statement with its own larger row limit is cut at `maxRows` and reported truncated.
- Host mode no longer asks for two CL commands that write no library: `CHGJOB` on the caller's own job (no `JOB`, or `JOB(*)`) that sets only `INQMSGRPY`, `LOG` or `LOGCLPGM`, and the `OBJ` entries of `ADDBNDDIRE` (the binding directory in `BNDDIR` is still checked). Any other `CHGJOB` still asks, and `RMVBNDDIRE` stays in `confirmClCommands`.

## 0.4.0

- New `approvalMode: "host"` for MCP clients that run their own approval layer. Routine guarded operations run without a prompt and without `approve`. Critical ones still ask the person every time, with an empty form: operations in the new `alwaysConfirm` list, CL commands in `confirmClCommands`, SQL statements in `confirmSqlVerbs`, and, when `trustedLibraries` is set, writes to any other library or to a library that cannot be determined. All other policy checks still apply. `"prompt"` stays the default, and `"prompt"` and `"agent"` behave as before.
- Delete, rename, move and end tools have their own operation names (`members.delete`, `members.rename`, `objects.delete`, `objects.move`, `objects.rename`, `jobs.end`, `subsystems.end`, `spool.delete`, `spool.move`, `journal.end`, `debug.end`, `dataqueue.remove`). `requireApprovalFor` and the prompt text still know them as `qsys.write`.
- Every confirmation prompt carries `_meta` (`mcp-for-i/operation`, `mcp-for-i/tool`, `mcp-for-i/connection`, `mcp-for-i/libraries`, `mcp-for-i/critical`, `mcp-for-i/reason`).
- Audit records carry `approvedBy` (`"host"` or `"person"`) in host mode, and the CSV export has an `approvedBy` column.
- The control plane refuses invalid policies, and saving a connection in the web UI no longer drops policy settings it does not show (such as `approvalMode`).
- The `approve` parameter descriptions say it is ignored in host mode.

## 0.3.1

- Fix `ibmi.cl.run` in the ILE environment on Mapepire connections failing with "query.execute is not a function" under `@ibm/mapepire-js` 1.1.0, where `SQLJob.clcommand` returns the result instead of a query. Both library shapes are handled, and job log messages are read from both the 1.1.0 (`id`, `type`, `text`) and the older (`MESSAGE_ID`, `MESSAGE_TYPE`, `MESSAGE_TEXT`) field names.
- `ibmi.spool.read` and compile listings fall back to `SYSTOOLS.SPOOLED_FILE_DATA` when `QSYS2.DISPLAY_SPOOLED_FILE_DATA` does not exist on the system (SQLSTATE 42704 or 42884).
- `ibmi.cl.run` in the qsh environment now sets the connection's current library and library list in the same job before the command, so compiles resolve `/COPY` members and other `*LIBL` lookups the way the connection says.
