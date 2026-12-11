---
title: Running SQL
summary: Query and change Db2 for i data from your agent, page through large results, explain and stop statements, and use SQL jobs of your own.
---

Your agent can read and change Db2 for i data with plain-language requests. Reading goes through one tool that is always safe to run; changing goes through another that follows the connection's policy and asks you first when the policy says so.

| You ask | The agent calls |
|---|---|
| "How many open orders does APPLIB have?" | [ibmi.sql.query](tool:ibmi.sql.query) |
| "Show me the next page." | [ibmi.sql.query](tool:ibmi.sql.query) with the `cursor` it got back |
| "Mark order 10001 as shipped." | [ibmi.sql.execute](tool:ibmi.sql.execute) |
| "Create this stored procedure." | [ibmi.sql.execute](tool:ibmi.sql.execute) with `single: true` |
| "Why is this query slow?" | [ibmi.sql.explain](tool:ibmi.sql.explain) |
| "Stop that query." | [ibmi.sql.cancel](tool:ibmi.sql.cancel) |
| "Open a job with commitment control so I can roll back." | [ibmi.sql.jobs.open](tool:ibmi.sql.jobs.open) |
| "Trace the SQL errors of my connection." | [ibmi.sql.trace](tool:ibmi.sql.trace) |

## How SQL reaches the IBM i

Every SQL call goes through one of two transports. Which one is in use decides what lasts between calls, so it is worth knowing.

### The persistent SQL job (Mapepire)

When [Mapepire](https://mapepire-ibmi.github.io/) is available on the IBM i, the server keeps one long-lived database job per connection and runs every statement in it, one at a time. It is opened on the first SQL call of a session, not at connect time, and it ends when you disconnect.

Because it is one job:

- Library list changes, the current library, QTEMP objects and overrides made in one call are still there in the next.
- [ibmi.joblog.get](tool:ibmi.joblog.get) reads this job's log, so it shows the messages of earlier calls.
- [ibmi.cl.run](tool:ibmi.cl.run) in the `ile` environment runs in the same job, so CL and SQL see the same library list.
- Unqualified names resolve through the library list (system naming), as in a 5250 session.
- Commitment control is off (isolation `none`), so files that are not journaled can be changed.

Mapepire is reached in one of two ways, set by `mapepireMode`:

- `daemon`: the server connects to the Mapepire service on the IBM i (port `mapepirePort`, default 8076) over TLS, with the connection's user and password. It needs a password; a key-only connection cannot use it.
- `ssh`: the server starts `mapepire-server.jar` in single-user mode over the connection's own SSH session. It needs no open port or running service, only the JAR and Java on the IBM i, and works with key-based logins. The server then switches the job to Mapepire's TCP technique (a database host server job, `QZDASOINIT`) so that system naming and the library list work as in `daemon` mode. If that switch fails, the CLI technique is kept: CL still keeps its library list changes, but SQL naming applies.
- `auto` (default): `daemon` when the connection has a password, otherwise `ssh`; if the daemon cannot be reached, `ssh` is tried.

The daemon's TLS certificate is checked before any credentials are sent. A certificate from a public CA is checked the normal way. Otherwise (Mapepire's own self-signed certificate, or a private CA) the root certificate is pinned on first use in `known_hosts.json` and must match on every later connection, like an SSH host key. A changed certificate is refused; certificate errors are never ignored.

When a statement reaches its time limit, or you cancel it, the server asks the IBM i to cancel it with `QSYS2.CANCEL_SQL`, run from a separate job. If it is still running 5 seconds later, the job is ended and the next call opens a new one: QTEMP and changes made to the job are lost, and the connection's library list is applied again. If the job ends for another reason (a network drop, a server restart), the next call opens a new one; a read-only statement that was interrupted this way is retried once, a change is not.

### The QZDFMDB2 fallback

Without Mapepire, each SQL call starts a new job over SSH that runs `QSYS/QZDFMDB2` and reads the result as text. The connection's library list and current library are set at the start of each batch with a `CHGLIBL`, so they are in effect, but:

- Nothing lasts between calls: QTEMP objects, library list changes made with CL, and the job log are gone by the next call.
- SQL naming applies: unqualified table names resolve to the current schema (normally the user profile name), not the library list. Qualify them.
- A value that holds a line break cannot be carried; a query that returns one fails rather than return wrong rows.

### Choosing the transport

`sqlTransport` on the connection decides:

| Value | What happens |
|---|---|
| `auto` (default) | Mapepire when it can be reached, otherwise QZDFMDB2. A failure to open the job is remembered for the session, so later calls go straight to QZDFMDB2; reconnect to try again. A call does not wait more than 10 seconds for the job to open: it uses QZDFMDB2 while the job keeps opening. |
| `mapepire` | Always Mapepire. SQL fails, with the reason, when the job cannot be opened. |
| `qzdfmdb2` | Never Mapepire. |

[ibmi.session.status](tool:ibmi.session.status) shows which transport a connection is using in its `sqlJob` field (`active`, `mode`, `technique`, `jobName`, and `unavailableReason` when Mapepire could not be used).

Only the persistent job can do these:

- [ibmi.sql.explain](tool:ibmi.sql.explain)
- [ibmi.sql.trace](tool:ibmi.sql.trace)
- [ibmi.sql.jobs.open](tool:ibmi.sql.jobs.open) and everything run in those jobs
- `single: true` in [ibmi.sql.execute](tool:ibmi.sql.execute)
- Library list, QTEMP and job log that carry over between calls

## Reading data

[ibmi.sql.query](tool:ibmi.sql.query) runs exactly one `SELECT`, `WITH` or `VALUES` statement. It never asks for approval, and it works on read-only connections and under the read-only policy. Anything that could change the system is refused before it is sent: a second statement, a line starting with `@`, any `QCMDEXC`, or a data-change reference such as `FINAL TABLE (INSERT ...)`.

```json
{
  "sql": "SELECT ORDNO, CUSTNO, STATUS FROM APPLIB.ORDERS WHERE STATUS = 'O' ORDER BY ORDNO",
  "pageSize": 100,
  "maxRows": 5000,
  "connectionName": "DEV400"
}
```

### Paging with a cursor

Three numbers shape the result:

- `maxRows` (default 1000, at most 20000): how many rows the server keeps. It asks the IBM i for one more row than this, by adding `FETCH FIRST maxRows + 1 ROWS ONLY` to the statement. If that extra row arrives, the result is cut, `truncated` is true and `truncationNote` says so.
- `pageSize` (default 200, at most 5000): how many rows come back in each answer.
- `timeoutMs` (default 45000, from 1000 to 300000): the time limit for the statement.

The first answer holds the first page and, when more kept rows remain, a `cursor`. The agent passes the cursor back to get the next page:

```json
{ "cursor": "3f0c2a9e-7d41-4f7e-9c55-0b8e2c1f6a10", "connectionName": "DEV400" }
```

Cursor pages come from the server's memory; the IBM i is not queried again, so the rows do not change between pages. The last page has no `cursor`. A cursor expires 5 minutes after its last use.

> **Note** `totalRows` counts the rows the server kept, not every row that matches in the database. When `truncated` is true there are more; raise `maxRows` or narrow the query.

### Metadata

With `includeMetadata: true` the answer adds a `metadata` object: the statement type, the column names, whether the row cap was added to the SQL, the transport used, timings, and `completenessProof`. That proof says how the server knows it has every row: Mapepire's continuation protocol, or for QZDFMDB2 the closing "RECORD(S) SELECTED" count matched against the rows read. When the transport cannot prove the result is complete, the call fails instead of returning partial rows.

A statement the database rejects (an unknown column, bad syntax) comes back with the database's own message and SQLSTATE. It does not end the persistent job, so QTEMP and session settings are kept.

## Changing data

[ibmi.sql.execute](tool:ibmi.sql.execute) runs anything: `INSERT`, `UPDATE`, `DELETE`, `MERGE`, DDL, `CALL`, and CL.

### How the text is cut into statements

The text is cut at semicolons. Semicolons inside strings, delimited identifiers and comments do not count. A line that starts with `@` is a CL command and is a statement of its own:

```sql
@CHGCURLIB CURLIB(MYLIB)
CREATE TABLE ORDHIST (ORDNO DEC(9, 0), SHIPPED DATE);
INSERT INTO ORDHIST SELECT ORDNO, CURRENT DATE FROM APPLIB.ORDERS WHERE STATUS = 'S';
```

In the persistent job the statements run in order and stop at the first that fails. The statements before it are not undone, because the connection's job runs without commitment control. `@` lines and literal `CALL QSYS2.QCMDEXC('...')` statements are sent as CL requests, so a library list change they make lasts for later calls.

### One statement with semicolons inside: `single: true`

A `CREATE PROCEDURE`, `CREATE FUNCTION` or `CREATE TRIGGER` with a `BEGIN ... END` body, or a compound statement, holds semicolons of its own. Cut at those it would fail. Pass `single: true` and the text is sent whole, without its comments and its own last semicolon:

```json
{
  "sql": "CREATE OR REPLACE PROCEDURE MYLIB.CLOSE_ORDER (IN P_ORDNO DEC(9, 0))\nLANGUAGE SQL\nBEGIN\n  UPDATE APPLIB.ORDERS SET STATUS = 'C' WHERE ORDNO = P_ORDNO;\n  INSERT INTO MYLIB.ORDHIST VALUES (P_ORDNO, CURRENT DATE);\nEND",
  "single": true,
  "connectionName": "DEV400"
}
```

`single` needs the persistent SQL job (Mapepire). Without it the text would be cut at its semicolons, so `single: true` with text that contains semicolons is refused with an error that says so, and nothing runs. A single statement without semicolons inside still runs under QZDFMDB2.

### What comes back

On success: `ok`, `statementType` (the first keyword of the first statement, or `CL`), `affectedRows`, `returnedRows`, `rows`, `timeoutMs` and `executionMs`. `affectedRows` is the sum of the update counts the transport reported, or `null` when it reported none; the persistent job reports them, QZDFMDB2 does not. Rows returned by any of the statements are listed together.

On failure the call returns an error with `type` (`sql_error`, `timeout`, `connection_error`, `policy_error` or `unknown_error`), the `message`, `sqlState` and `code`. Two extra looks are added when they apply:

- After a failed `CALL`: jobs working for your user that now wait on a message, as `waitingJobs` and `waitingJobsNote`.
- After a timeout: whether the connection's own job is stuck on a question it asked during the call, as `stuckJob` and `stuckJobNote`. By default it is reported, not ended.

### Approval

`ibmi.sql.execute` is the `sql.write` operation, whatever the SQL is; even a `SELECT` sent through it counts as a change. Use `ibmi.sql.query` to read. Policies and approval modes are described in [Safety](guide:safety).

- On a read-only connection (`readOnlyMode`) and under the `read-only` policy it is refused.
- CL inside the text (`@` lines and `QCMDEXC` with a literal command) is held to the connection's `denyCommands` and `allowCommands`. When either list is set, a `QCMDEXC` whose command is built at run time is refused, because it cannot be checked.
- Under the `guarded` policy with approval mode `prompt` (the default), you are asked before it runs and can allow `sql.write` for the rest of the session. That allowance does not cover statements that destroy (the `confirmSqlVerbs` list below: `DELETE`, `DROP TABLE`, `ALTER`, `CALL` and so on); those ask every time. CL that starts a shell is always asked about.
- With approval mode `agent`, the agent must pass `approve: true`.
- With approval mode `host`, your MCP client's own approval covers routine statements, and you are asked only for critical ones: the verbs in `confirmSqlVerbs` (by default `DELETE`, `TRUNCATE`, `DROP TABLE`, `DROP SCHEMA`, `DROP COLLECTION`, `ALTER`, `GRANT`, `REVOKE`, `CALL` and `RENAME`), `BEGIN`, `EXECUTE`, `PREPARE` and `DECLARE` statements, and writes outside `trustedLibraries` when that list is set.
- Under `power-user` it runs without asking.

> **Warning** A program called with SQL `CALL` runs in the connection's shared job. If it sends an inquiry message, that job waits and the call times out. Try new programs as a batch job with [ibmi.jobs.runTest](tool:ibmi.jobs.runTest).

## Explaining a statement

[ibmi.sql.explain](tool:ibmi.sql.explain) asks Db2 for i how it would run one read-only statement (Visual Explain). By default the plan is only worked out. With `run: true` the statement is run, so the plan carries actual figures; it takes as long as the query does.

```json
{ "sql": "SELECT * FROM APPLIB.ORDERS WHERE CUSTNO = 4711", "connectionName": "DEV400" }
```

The answer has `plan`, a tree of steps (each with a `title` such as a table scan or an index probe, the `object` it reads, its `attributes` and its `children`), and `advisedIndexes`, the indexes the database suggests. A typical next request is "create the index it advises", which goes through `ibmi.sql.execute` and its approval.

## Stopping a running statement

[ibmi.sql.cancel](tool:ibmi.sql.cancel) stops every SQL call this server is running on the connection, and every one waiting for its turn: queries, changes, explains, statements in your own SQL jobs, and `ibmi.cl.run` in the `ile` environment, which runs through SQL. Each of those calls ends with a cancelled error, and the answer says how many were stopped.

In the persistent job the statement is cancelled on the IBM i with `QSYS2.CANCEL_SQL`. If it does not stop within 5 seconds, the job is ended and reopened on the next call, so QTEMP is lost. Under QZDFMDB2 the SSH channel that runs it is closed.

> **Note** A change that was cancelled part way may be partly done: the connection's job has no commitment control to roll it back.

The same cancel happens by itself when a call reaches its `timeoutMs`.

## SQL jobs of your own

The connection's own job suits most work. When you need different settings, open an SQL job beside it with [ibmi.sql.jobs.open](tool:ibmi.sql.jobs.open) and pass its name as `job` to `ibmi.sql.query`, `ibmi.sql.execute`, `ibmi.sql.explain` or `ibmi.sql.trace`.

```json
{
  "name": "trial",
  "naming": "system",
  "libraries": ["APPLIB", "MYLIB"],
  "isolation": "read committed",
  "autoCommit": false,
  "connectionName": "DEV400"
}
```

The settings:

- `naming`: `system` (default) means `LIB/FILE` and unqualified names resolve through the library list. `sql` means `SCHEMA.TABLE` and one default schema.
- `libraries`: with system naming, the job's library list; with SQL naming, its default schema comes first. The job does not use the connection's library list.
- `isolation`: `none` (default), `read uncommitted`, `read committed`, `repeatable read` or `serializable`.
- `autoCommit`: default true. With `false`, changes wait for a `COMMIT` or `ROLLBACK`. With isolation `none` it is always true.

A worked example, trying an update and then undoing it:

1. "Open an SQL job called trial with read committed isolation and no auto-commit." The agent calls `ibmi.sql.jobs.open` as above.
2. "In trial, close every open order of customer 4711." The agent calls `ibmi.sql.execute` with `job: "trial"`. Approval applies as usual.
3. "In trial, how many open orders does 4711 have now?" `ibmi.sql.query` with `job: "trial"` sees the uncommitted change.
4. "Roll it back." `ibmi.sql.execute` with `"sql": "ROLLBACK"` and `job: "trial"`.
5. "Close trial." [ibmi.sql.jobs.close](tool:ibmi.sql.jobs.close). Anything still uncommitted is rolled back.

> **Warning** Under commitment control Db2 for i can only change a file that is journaled. Changing a file that is not journaled in a job with an isolation other than `none` fails. Start journaling the file first, or use the connection's own job.

Limits and behaviour:

- At most eight such jobs per connection. Names are 1 to 40 letters, digits, spaces, dots, dashes or underscores, and must be unique.
- The job starts on the IBM i with its first statement. It always uses Mapepire: there is no QZDFMDB2 stand-in, so that first statement fails when Mapepire cannot be reached.
- Each job has its own QTEMP.
- [ibmi.sql.jobs.list](tool:ibmi.sql.jobs.list) shows each job's settings, whether it has started, its IBM i job name and whether a statement is running in it.
- All of them end when you disconnect.
- Opening, listing and closing do not ask for approval; the statements you run in a job go through the checks of the tool that runs them.

## Tracing

[ibmi.sql.trace](tool:ibmi.sql.trace) sets what the Mapepire server traces of a job and returns the trace gathered so far. `level` is `OFF`, `ON` (every request), `ERRORS` (failed requests) or `DATASTREAM` (requests with the data sent). Without `level` the trace is only read. The newest 200000 characters are returned; `truncated` says when the front was cut.

```json
{ "level": "ERRORS", "connectionName": "DEV400" }
```

> **Note** A Mapepire server that runs as a service shared by every user (`daemon` mode) does not give out its trace; the call fails and says so. The trace can be read when the connection starts its own server over SSH: set `mapepireMode` to `ssh` in the connection's settings. Tracing needs the persistent SQL job in any case.

## Limits worth knowing

- Every SQL call on a connection runs one at a time in the same job. A long statement holds up the next call until it finishes or times out.
- Time limits are from 1 to 300 seconds per call (default 45).
- `sqlTransport` and `mapepireMode` are connection settings, set in `config.json`. An agent cannot change either of them through the connection tools.
- See [Library list](guide:library-list) for how the library list is applied to the SQL job, [CL commands](guide:cl-commands) for running CL, and [Job logs](guide:job-logs) for reading what the job logged.
