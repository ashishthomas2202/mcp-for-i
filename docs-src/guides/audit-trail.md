---
title: Audit trail
summary: The tamper-evident log of every tool call that mcp-for-i keeps on your PC, and how to read, verify, export and purge it.
---

mcp-for-i writes one record for every tool call the agent makes, on every connection, whether the call ran, failed, was refused by the policy or was declined by you. The log lives on your PC, not on the IBM i. Each record is chained to the one before it and signed, so edits, deletions and truncation can be detected.

You can ask your agent things like:

- "What did you run on DEV400 today?" calls [ibmi.audit.list](tool:ibmi.audit.list) with `connectionName` and `since`.
- "Show me the calls that were refused or failed." calls [ibmi.audit.list](tool:ibmi.audit.list) with `status: "error"`.
- "Check that the audit log has not been tampered with." calls [ibmi.audit.verify](tool:ibmi.audit.verify).
- "Export this month's audit records to a CSV." calls [ibmi.audit.export](tool:ibmi.audit.export).
- "How many records older than June are there?" calls [ibmi.audit.purge](tool:ibmi.audit.purge) with `dryRun: true`.

For the IBM i's own security audit journal (QAUDJRN), see [Journaling and compliance](guide:journaling).

## What is recorded

One JSON line per tool call, written after the call finishes:

| Field | Content |
|---|---|
| `version`, `seq` | Record format (2 for current records) and a sequence number that goes up by one per record |
| `id`, `at` | A random record ID and the time (UTC) the record was written |
| `tool` | Tool name, for example `ibmi.cl.run` |
| `status` | `ok`, or `error` when the call failed, was refused by the policy or was declined |
| `connectionName` | The `connectionName` argument, or the active connection |
| `approve` | Whether the agent passed `approve: true` |
| `approvedBy` | In host approval mode: `host` when the client's approval was enough, `person` when you confirmed |
| `durationMs` | How long the call took |
| `correlationId` | One ID per call, also in the server's own log |
| `args` | The arguments, after secret redaction |
| `argsHash` | SHA-256 of the redacted arguments |
| `error` | The error message, redacted, for failed calls |
| `resultSummary` | A short summary of the result: whether it was an error, how many content parts, and for 5250 calls the screen's first line. Jobs that mcp-for-i ended by itself during the call (a test job, a stuck connection job) are listed here. |
| `keyId`, `prevHash`, `hash` | The signing key's ID, the previous record's hash, and this record's signature |

The result data itself (rows, source text, file contents) is not stored.

Arguments go through the same redaction as the server log: values under keys like `password`, `token`, `secret`, `signingKey` become `***REDACTED***`, and passwords inside CL commands (`PASSWORD(...)`, `PWD(...)`), SQL (`PASSWORD '...'`) and command lines are masked. Text typed into hidden 5250 fields is masked too. See [Safety](guide:safety).

A declined approval looks like this:

```json
{
  "version": 2, "seq": 412, "at": "2026-12-11T09:14:02.511Z",
  "tool": "ibmi.cl.run", "status": "error", "connectionName": "DEV400",
  "approve": false, "durationMs": 8312,
  "args": { "command": "DLTF FILE(APPLIB/ORDWORK)" },
  "error": "Operation 'cl.run' was not confirmed by the user, so it did not run.",
  "prevHash": "9c1e...", "hash": "40ab..."
}
```

## Where it is stored

The log is in the `audit` folder of the mcp-for-i config directory:

| Platform | Folder |
|---|---|
| Windows | `%APPDATA%\mcp-for-i\audit` |
| macOS | `~/Library/Application Support/mcp-for-i/audit` |
| Linux | `$XDG_CONFIG_HOME/mcp-for-i/audit` or `~/.config/mcp-for-i/audit` |

| File | Purpose |
|---|---|
| `tool-audit.jsonl` | The records, one per line |
| `tool-audit.key` | The per-install signing key, created on first use, owner-only permissions |
| `tool-audit.anchor.json` | Signed checkpoint: first record hash, last sequence number, last hash, record count, last purge |
| `tool-audit.head` | Last record hash, kept for older versions |
| `tool-audit.lock` | Held briefly while writing, purging or verifying |

Environment variables:

- `MCP_FOR_I_AUDIT_LOG_PATH` puts the log somewhere else; the other files go next to it.
- `MCP_FOR_I_AUDIT_KEY_PATH` keeps the key somewhere else, for example on storage the agent's user cannot write.
- `MCP_FOR_I_AUDIT_ENABLED=0` turns the audit log off. Do not set it on systems you care about.

Several MCP server processes on the same PC write to the same chain: each append reads the current end of the log under the lock. If an append fails (for example the disk is full), the server logs a warning and the tool call still returns its result.

## The hash chain and how verify detects tampering

Each record is signed with HMAC-SHA256, using the install key, over the previous record's hash and the record itself. Changing any field of a record changes its signature; removing or reordering records breaks the links and the sequence. Without the key, nobody can produce valid signatures for edited records.

The anchor file is signed with the same key. It records where the chain starts and ends, so that cutting records off the beginning or the end, which would leave an internally consistent chain, is also detected.

[ibmi.audit.verify](tool:ibmi.audit.verify) checks the whole log and reports each problem it finds:

| Reason | What it means |
|---|---|
| `hash mismatch` | A record was edited |
| `prevHash mismatch` | A record was removed, inserted or moved |
| `sequence gap (expected N, found M)` | Records are missing in the middle |
| `first record does not match the anchor` | Records were removed from the start |
| `last record does not match the anchor`, `record count does not match the anchor` | Records were removed from or added to the end |
| `unparseable line` | A line is not a valid record |
| `anchor signature mismatch`, `anchor file is missing` | The anchor was changed or deleted |
| `anchor was rebuilt at ...` | The anchor had to be recreated; this keeps being reported |
| `audit key file is missing`, `record was signed with a different audit key` | The key was removed or replaced |
| `legacy (unkeyed) record after keyed records` | An old-format record was inserted |

A clean log returns `ok: true`:

```json
{
  "ok": true, "records": 1288, "failures": 0, "details": [],
  "keyedRecords": 1288, "legacyRecords": 0, "unparseableLines": 0,
  "segments": [{ "type": "keyed", "records": 1288, "failures": 0 }],
  "anchor": { "records": 1288, "firstSeq": 1, "lastSeq": 1288, "lastPurge": null }
}
```

Records written by older versions (version 1, without a key) are checked with the old SHA-256 chain and reported as a `legacy` segment.

> **Warning** The key protects against anyone who cannot read it. A local user or process that can read `tool-audit.key` can rewrite the log and sign it again. For evidence that must hold up, export the log regularly to storage that user cannot change, or keep the key elsewhere with `MCP_FOR_I_AUDIT_KEY_PATH`.

## Exporting

[ibmi.audit.export](tool:ibmi.audit.export) writes the records you select to a file on your PC, oldest first, with the same filters as [ibmi.audit.list](tool:ibmi.audit.list):

```json
{
  "outputPath": "C:/Users/devuser/project/audit-2026-12.jsonl",
  "format": "jsonl",
  "since": "2026-12-01T00:00:00Z"
}
```

| Format | Content |
|---|---|
| `jsonl` (default) | One full record per line, exactly as in the log |
| `json` | A JSON array of full records |
| `csv` | `id, at, tool, status, connectionName, approve, durationMs, correlationId, argsHash, prevHash, hash, error, approvedBy`. No arguments, only their hash. Cells that start with `=`, `+`, `-` or `@` get a leading `'` so spreadsheets do not run them. |

Limits:

- At most 5000 records per export. Use `since` to export in parts.
- `since` must be a date and time, such as `2026-12-01T00:00:00Z`. Anything else is an error, in [ibmi.audit.list](tool:ibmi.audit.list) too.
- The file must be inside the allowed local roots (by default the working directory and your home directory). The mcp-for-i config directory is refused, so you cannot export into the audit folder itself.
- An existing file is overwritten.

## Purge and retention

The log grows by one line per call. mcp-for-i never deletes records on its own; there is no automatic retention. When you want to trim it:

1. Export what you are about to remove, if you need to keep it.
2. Preview the purge:

   ```json
   { "before": "2026-06-01T00:00:00Z", "dryRun": true }
   ```

   The result shows `total`, `purged` and `remaining`.
3. Run it without `dryRun`. Note that `dryRun` defaults to `false` for this tool.

A purge removes every record strictly older than `before`. Records that stay are not changed or signed again; the anchor is moved to the new first record and keeps a `lastPurge` entry (when, which cutoff, how many), so verify still passes and shows that a purge happened. Unparseable lines are kept as evidence. The purge call itself is recorded as the next record.

Approval for a real purge depends on the active connection's policy:

| Policy | What is needed |
|---|---|
| `guarded`, prompt mode (default, also when no connection is active) | You confirm, every time |
| `guarded`, agent mode | `approve: true` |
| `guarded`, host mode | You confirm (`audit.purge` is in the default `alwaysConfirm`) |
| `power-user` | `approve: true` |
| `read-only` | Refused |

A `dryRun` purge is allowed under every policy.

## Related

- [Safety, policy and approvals](guide:safety)
- [Journaling and compliance](guide:journaling), including the compliance report, which includes an audit verification and counts by tool and status.
