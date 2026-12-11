# MCP-for-i Capabilities (Current)

This document summarizes what `mcp-for-i` can do today across the MCP server and local control-plane workflow.

Version context: `0.2.0`.

## 1) Platform Capabilities

### 1.1 Secure Onboarding and Connection Management
- Local control plane for adding/updating/deleting saved IBM i connections.
- Credential handling via OS keychain flow (no plaintext password arguments in MCP connection tools).
- Connection policies per profile (`read-only`, `guarded`, `power-user`).
- Connection profiles for per-user/per-context library and variable settings.

### 1.2 Runtime Safety and Policy Guardrails
- Strict tool input schemas (`additionalProperties: false`) with runtime validation.
- Guarded approval model: the user confirms sensitive operations in the MCP client.
- Read-only mode enforcement.
- Validation for critical identifiers (QSYS names, journaling object names, etc.).

### 1.3 Session Lifecycle
- Multi-session tracking.
- Session status/list/keepalive/terminate operations.
- One-call session bootstrap with release, library-list, policy, transports, and supported fast-path capabilities.
- Sliding inactivity timeout.
- Heartbeat and reconnect behavior.
- Persistent SQL job per connection (Mapepire, when installed on the IBM i): SQL, SQL-run CL, library list changes and the job log share one job across calls; falls back to a new QZDFMDB2 job per call when Mapepire is not available. Timed-out statements are cancelled on the IBM i. See [configuration](configuration.md#persistent-sql-job-mapepire) for `sqlTransport` and how to install Mapepire.

### 1.4 Agent-Safe Structured Results
- Tool responses expose structured payloads for automation.
- SQL/CL/diagnostic outputs normalized where applicable.
- TN5250 screens are returned as text rows plus machine-readable fields (position, label, protected/hidden flags); hidden field contents are never returned.

### 1.5 Auditing and Compliance Foundations
- Tamper-evident hash-chain audit record for tool calls.
- Audit verification, export, and retention purge controls.
- Compliance report generation with optional signed evidence bundle.

### 1.6 IBM i Operations Control (Phase 7)
- Spool lifecycle controls (hold/release/delete/move by job/file/number).
- Job lifecycle controls (list/hold/release/end).
- Subsystem lifecycle controls (list/status/start/end).
- Message queue operations (read/send/reply).
- Preflight operational visibility (lock contention + object authority lookup).
- Data queue and data area operations for integration and runbook workflows.

## 2) Complete MCP Tool Catalog

### Connection and Session
- `ibmi.connect`
- `ibmi.disconnect`
- `ibmi.session.list`
- `ibmi.session.status`
- `ibmi.session.keepalive`
- `ibmi.session.terminate`
- `ibmi.session.bootstrap`
- `ibmi.connections.list`
- `ibmi.connections.add`
- `ibmi.connections.update`
- `ibmi.connections.delete`

### QSYS and Source Management
- `ibmi.qsys.libraries.list`
- `ibmi.qsys.objects.list`
- `ibmi.qsys.sourcefiles.list`
- `ibmi.qsys.members.list`
- `ibmi.qsys.members.read`
- `ibmi.qsys.members.write`
- `ibmi.qsys.members.create`
- `ibmi.qsys.members.rename`
- `ibmi.qsys.members.delete`
- `ibmi.qsys.members.copy`
- `ibmi.qsys.members.changeText`
- `ibmi.qsys.members.changeType`
- `ibmi.qsys.sourcefiles.create`
- `ibmi.qsys.libraries.create`
- `ibmi.objects.copy`, `ibmi.objects.move`, `ibmi.objects.rename`, `ibmi.objects.delete`, `ibmi.objects.changeDescription`
- `ibmi.libraries.copy`
- Legacy-compatible member list/read responses plus opt-in filtered paging, ranged reads, metadata, version/hash checks, caching, and complete fallback reads.

### IFS Operations
- `ibmi.ifs.list`
- `ibmi.ifs.read`
- `ibmi.ifs.write`
- `ibmi.ifs.mkdir`
- `ibmi.ifs.delete`
- `ibmi.ifs.copy`
- `ibmi.ifs.move`
- `ibmi.ifs.upload`
- `ibmi.ifs.download`

### Search and Resolution
- `ibmi.search.members`
- `ibmi.source.resolve`
- `ibmi.source.inspect`
- `ibmi.search.ifs`
- `ibmi.find.ifs`
- `ibmi.search.changedLines`
- `ibmi.resolve.path`

### System Information
- `ibmi.system.info`

### Official IBM i Documentation
- `ibmi.docs.search`
- `ibmi.docs.open` (any `https://www.ibm.com/docs/` page)
- MCP resources at `ibmi-docs://catalog` and `ibmi-docs://topic/{ref}`

### Actions, Filters, Profiles, Library List
- `ibmi.actions.list`
- `ibmi.actions.run` (compiles members or streamfiles and returns EVFEVENT errors by file; see docs/tools.md "Compile and errors")
- `ibmi.actions.save`
- `ibmi.actions.delete`
- `ibmi.filters.list`
- `ibmi.filters.save`
- `ibmi.filters.delete`
- `ibmi.profiles.list`
- `ibmi.profiles.save`
- `ibmi.profiles.delete`
- `ibmi.profiles.activate`
- `ibmi.libl.get`
- `ibmi.libl.set`
- `ibmi.libl.add`
- `ibmi.libl.remove`
- `ibmi.libl.setCurrent`
- `ibmi.libl.validate`
- `ibmi.libl.move`
- `ibmi.libl.prune`
- `ibmi.libl.runProfileCommand`
- `ibmi.ifs.shortcuts.list`
- `ibmi.ifs.shortcuts.add`
- `ibmi.ifs.shortcuts.delete`

### Compare and Inspection
- `ibmi.compare.text`
- `ibmi.objects.describe`
- `ibmi.members.describe`
- `ibmi.ifs.stat`
- `ibmi.programs.info`
- `ibmi.objects.whereUsed`
- `ibmi.tables.describe`
- `ibmi.routines.describe`

### Deploy and File Sync
- `ibmi.deploy.compare`
- `ibmi.deploy.sync`
- `ibmi.deploy.uploadDirectory`
- `ibmi.deploy.uploadFiles`
- `ibmi.deploy.setCcsid`
- `ibmi.deploy.sync` methods: `all`, `changed` (SHA-256), `gitChanged`, `selection`

### Bulk Source Members
- `ibmi.members.downloadAll`
- `ibmi.members.uploadChanged`

### SQL, CL, Diagnostics, Spool, Debug
- `ibmi.sql.query`
- `ibmi.sql.execute`
- `ibmi.cl.run`
- `ibmi.diagnostics.parseEvfevent`
- `ibmi.compile.listing`
- `ibmi.joblog.get`
- `ibmi.spool.list`
- `ibmi.spool.read`
- `ibmi.spool.hold`
- `ibmi.spool.release`
- `ibmi.spool.delete`
- `ibmi.spool.move`
- `ibmi.jobs.list`
- `ibmi.jobs.hold`
- `ibmi.jobs.release`
- `ibmi.jobs.end`
- `ibmi.jobs.runTest`
- `ibmi.jobs.waiting`
- `ibmi.jobs.find`
- `ibmi.jobs.log`
- `ibmi.jobs.diagnose`
- `ibmi.jobs.stack`
- `ibmi.joblog.parse`
- `ibmi.source.locateStatement`
- `ibmi.workbench.open`
- `ibmi.subsystems.list`
- `ibmi.subsystems.status`
- `ibmi.subsystems.start`
- `ibmi.subsystems.end`
- `ibmi.msgq.read`
- `ibmi.msgq.send`
- `ibmi.msgq.reply`
- `ibmi.locks.list`
- `ibmi.authority.object.get`
- `ibmi.dataqueue.send`
- `ibmi.dataqueue.receive`
- `ibmi.dataarea.read`
- `ibmi.dataarea.write`
- `ibmi.debug.status`
- `ibmi.debug.startService`
- `ibmi.debug.stopService`
- `ibmi.debug.ready`

### Audit and Compliance
- `ibmi.audit.list`
- `ibmi.audit.verify`
- `ibmi.audit.export`
- `ibmi.audit.purge`
- `ibmi.compliance.report.generate`

### Journaling
- `ibmi.journal.objects.list`
- `ibmi.journal.entries.query`
- `ibmi.qaudjrn.events.query`
- `ibmi.journal.receiver.create`
- `ibmi.journal.create`
- `ibmi.journal.receiver.change`
- `ibmi.journal.startPf`
- `ibmi.journal.endPf`
- `ibmi.journal.startIfs`
- `ibmi.journal.endIfs`
- `ibmi.journal.receivers.retention`

### TN5250 (5250 green-screen sessions)
A real TN5250 client: connects to the saved connection's host on port 23 (or 992 with TLS), reads the actual screen and fields, fills fields and presses keys (Enter, F1-F24, PageUp/PageDown, Clear, Help, Attn/Esc, SysReq/Shift+Esc, plus local keys such as Field+/-, Dup, Insert and the arrows) and clicks like an emulator mouse. Supports 21 single-byte code pages. A live view on localhost (and an in-chat screen in MCP Apps clients) shows the session the agent drives, and the person can type and click in it at the same time. Optional sign-on uses the stored credentials. AID keys go through the write gate: read-only connections cannot press them, and text on a `===>` command line is checked against the command policy. See [tools](tools.md#tn5250-notes) for details and limits.

- `ibmi.tn5250.connect`
- `ibmi.tn5250.readScreen`
- `ibmi.tn5250.setField`
- `ibmi.tn5250.sendKeys`
- `ibmi.tn5250.click`
- `ibmi.tn5250.waitFor`
- `ibmi.tn5250.snapshot`
- `ibmi.tn5250.disconnect`

## 3) High-Value Behaviors Users Often Miss

### 3.1 Guarded Approvals
- In guarded policy, risky operations wait for the user to confirm them in the MCP client; the agent cannot approve them itself. By default these are SQL writes, CL commands, deploy syncs, IFS writes and deletes, and member and object changes.
- "Allow for this session" covers routine work only. Deletes, ends, renames and moves, and CL or SQL that destroys (`DLTLIB`, `CLRPFM`, `DROP TABLE` ...), ask every time.
- With `approvalMode: "agent"` (for clients without prompts), `approve=true` from the agent is accepted instead.

### 3.2 Audit Data Lifecycle
- Verify chain integrity with `ibmi.audit.verify`.
- Export evidence using `ibmi.audit.export` (`jsonl`, `json`, `csv`).
- Use `ibmi.audit.purge` for retention cleanup (`dryRun` supported).

### 3.3 Journaling and QAUDJRN
- PF and IFS journaling lifecycle operations are supported.
- `ibmi.journal.entries.query` supports advanced filters (`journalCode`, `entryType`, `userName`, `jobName`, `programName`).
- `ibmi.qaudjrn.events.query` provides normalized QAUDJRN security/compliance event access.

### 3.4 Compliance Report Bundles
- `ibmi.compliance.report.generate` can return in-memory report payload or write to `outputPath`.
- Optional signing creates:
  - `<outputPath>.sig`
  - `<outputPath>.sha256`
- Set the signing key in the server environment variable `MCP_FOR_I_EVIDENCE_SIGNING_KEY`. A key passed as the `signingKey` argument is seen by the agent.
- `preset` only labels the report; every preset collects the same data.

### 3.5 Saved but not used by the server
- Object filters (`ibmi.filters.*`) and their `protected` flag are stored for clients that show them. The server does not apply them to any tool call.
- The action field `runOnProtected` is stored but not checked.
- The settings `tempLibrary` and `autoClearTempData` are accepted but not used.

## 4) Useful Local Paths and Env Knobs

### 4.1 Config and Audit Storage
- Config base directory: `%APPDATA%\mcp-for-i` on Windows, `~/Library/Application Support/mcp-for-i` on macOS, `$XDG_CONFIG_HOME/mcp-for-i` or `~/.config/mcp-for-i` on Linux.
- Default audit log path:
  - `<configDir>/audit/tool-audit.jsonl`

### 4.2 Audit Environment Variables
- `MCP_FOR_I_AUDIT_ENABLED=0` disables audit append.
- `MCP_FOR_I_AUDIT_LOG_PATH=<path>` overrides default audit file location.

### 4.3 Logging Environment Variables
- `MCP_FOR_I_LOG_ENABLED`
- `MCP_FOR_I_LOG_LEVEL`
- `MCP_FOR_I_LOG`
- `MCP_FOR_I_LOG_STDERR`

## 5) Current Scope Boundary

Implemented through Phase 7.  
Next roadmap items begin at Phase 8 (reliability/recovery/change assurance), then autonomy/distribution phases.
