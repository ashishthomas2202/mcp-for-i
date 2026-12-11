---
title: Journaling and compliance
summary: Look at journals and their entries, set up and change journaling, manage receivers, query the security audit journal (QAUDJRN) and produce a compliance report.
---

mcp-for-i has tools for three related jobs:

- **Investigating**: which journals exist, and who changed what and when, from journal entries.
- **Setting up journaling**: create journals and receivers, start and end journaling for physical files and IFS objects, switch receivers and clean up old ones.
- **Compliance**: read the security audit journal `QSYS/QAUDJRN` and combine it with mcp-for-i's own [audit trail](guide:audit-trail) in a report.

The reading tools are read-only and run under every policy profile without asking. The tools that change journaling are writes: they are refused under the `read-only` profile and ask for approval under `guarded`. See [Safety](guide:safety).

## Looking at journals

| You ask | The agent calls |
|---|---|
| "Which journals are in APPLIB?" | [ibmi.journal.objects.list](tool:ibmi.journal.objects.list) with `library: "APPLIB"` |
| "Who deleted rows from APPLIB/ORDERS today?" | [ibmi.journal.entries.query](tool:ibmi.journal.entries.query) with the journal, `objectName: "ORDERS"`, `journalCode: "R"`, `entryType: "DL"` and `sinceTimestamp` |
| "What did DEVUSER change through APPJRN since sequence 88000?" | [ibmi.journal.entries.query](tool:ibmi.journal.entries.query) with `userName` and `sinceSequence` |

[ibmi.journal.objects.list](tool:ibmi.journal.objects.list) lists `*JRN` and `*JRNRCV` objects in a library by default, using `QSYS2.OBJECT_STATISTICS`.

[ibmi.journal.entries.query](tool:ibmi.journal.entries.query) reads entries with the `QSYS2.DISPLAY_JOURNAL` table function. A worked example:

```json
{
  "journalLibrary": "APPLIB",
  "journal": "APPJRN",
  "objectLibrary": "APPLIB",
  "objectName": "ORDERS",
  "journalCode": "R",
  "entryType": "DL",
  "sinceTimestamp": "2026-12-11 00:00:00",
  "limit": 100
}
```

```json
[
  {
    "source": "journal", "sequence": 88213, "timestamp": "2026-12-11 10:02:17.104532",
    "journalCode": "R", "entryType": "DL",
    "objectLibrary": "APPLIB", "objectName": "ORDERS", "objectType": "*QDDS",
    "jobName": "QPADEV0004", "userName": "DEVUSER", "programName": "ORD500"
  }
]
```

How the query behaves:

- **Filters run on the IBM i** before the row limit, so `limit` (default 200, at most 5000) never hides a matching entry. Results come back newest first.
- **Range**: without `sinceSequence` or `sinceTimestamp`, only the attached receiver is searched. With either, the search starts there and covers the whole receiver chain. Give `sinceTimestamp` when you want to look back past the last receiver change.
- **Timestamps**: a value with a zone (`2026-12-11T08:00:00Z`) is converted to system time; a value without a zone (`2026-12-11 08:00:00`) is taken as system local time.
- **Object filter**: `objectName` uses `objectLibrary`, or `*LIBL` when no library is given. `objectType` defaults to `*FILE` (all members).
- **Fallback**: if `DISPLAY_JOURNAL` fails, or you give `objectLibrary` without `objectName`, the tool runs `DSPJRN ... OUTPUT(*OUTFILE) OUTFILFMT(*TYPE5)` into a temporary file in `QTEMP` and filters that.
- **Fields**: every entry is reduced to sequence, timestamp, code, type, object, job, user and program. The entry data (the record images) is not returned. Use [ibmi.sql.query](tool:ibmi.sql.query) on `QSYS2.DISPLAY_JOURNAL` yourself when you need it.

The connection's user profile needs authority to the journal and its receivers. Without it the query fails with the IBM i message.

Common codes and types for database files:

| `journalCode` | `entryType` | Meaning |
|---|---|---|
| `R` | `PT`, `PX` | Record added |
| `R` | `UB`, `UP` | Record updated (before image, after image) |
| `R` | `DL` | Record deleted |
| `F` | `CR` | Member cleared |
| `C` | `SC`, `CM`, `RB` | Commit cycle started, committed, rolled back |

## Setting up journaling

A typical setup, as you might ask for it: "Create a journal APPJRN in APPLIB with a receiver, and start journaling ORDERS with before and after images." The agent calls:

1. [ibmi.journal.receiver.create](tool:ibmi.journal.receiver.create): `CRTJRNRCV JRNRCV(APPLIB/APPRCV0001) THRESHOLD(1000000)`.
2. [ibmi.journal.create](tool:ibmi.journal.create): `CRTJRN JRN(APPLIB/APPJRN) JRNRCV(APPLIB/APPRCV0001)`.
3. [ibmi.journal.startPf](tool:ibmi.journal.startPf): `STRJRNPF FILE(APPLIB/ORDERS) JRN(APPLIB/APPJRN) IMAGES(*BOTH)`.

Each tool runs one CL command through `QCMDEXC` with a 45 second timeout and returns `ok`, the `command` it ran and any error text:

```json
{ "ok": true, "command": "STRJRNPF FILE(APPLIB/ORDERS) JRN(APPLIB/APPJRN) IMAGES(*BOTH)", "code": 0, "stdout": "", "stderr": "" }
```

Names are checked as IBM i object names before anything runs, so special values such as `*GEN` or `*LIBL` are refused.

| Task | Tool | Command |
|---|---|---|
| Create a receiver | [ibmi.journal.receiver.create](tool:ibmi.journal.receiver.create) | `CRTJRNRCV JRNRCV(lib/rcv) THRESHOLD(n)`, default threshold 1000000 KB |
| Create a journal | [ibmi.journal.create](tool:ibmi.journal.create) | `CRTJRN JRN(lib/jrn) JRNRCV(lib/rcv)` |
| Attach a new receiver | [ibmi.journal.receiver.change](tool:ibmi.journal.receiver.change) | `CHGJRN JRN(lib/jrn) JRNRCV(lib/rcv)`; create the receiver first |
| Journal a physical file | [ibmi.journal.startPf](tool:ibmi.journal.startPf) | `STRJRNPF FILE(lib/file) JRN(lib/jrn) IMAGES(*BOTH or *AFTER)` |
| Stop journaling a file | [ibmi.journal.endPf](tool:ibmi.journal.endPf) | `ENDJRNPF FILE(lib/file)` |
| Journal an IFS object | [ibmi.journal.startIfs](tool:ibmi.journal.startIfs) | `STRJRN OBJ(('path')) JRN('/QSYS.LIB/lib.LIB/jrn.JRN')`, with `INHERIT(*YES)` for a `*DIR` |
| Stop journaling an IFS object | [ibmi.journal.endIfs](tool:ibmi.journal.endIfs) | `ENDJRN OBJ(('path'))` |

> **Note** For a directory (`objectType: "*DIR"`), [ibmi.journal.startIfs](tool:ibmi.journal.startIfs) journals the directory itself, and objects created in it later inherit journaling (`INHERIT(*YES)`). Objects already in it are not journaled by that call.

### What the policy does with these tools

- Creating journals and receivers, changing receivers and starting journaling are library writes (`qsys.write`). Under `guarded` in prompt mode you are asked; in agent mode the agent must pass `approve: true`; in host mode they run unless `trustedLibraries` is set and a library named in the call is outside it.
- Ending journaling (`journal.end`) asks every time in prompt mode and in host mode, because `journal.end` is in the default `alwaysConfirm`. "Allow for this session" does not cover it. Ending journaling can break commitment control, recovery or replication that depends on the journal.
- All of them are refused under `read-only` and with `readOnlyMode`.
- `allowLibraries`/`denyLibraries` apply to `library`, `journalLibrary` and `receiverLibrary`, and `allowPaths`/`denyPaths` to the IFS `path`.
- These commands are built by the tools. They are checked against `denyCommands`, so `denyCommands: ["ENDJRNPF"]` refuses [ibmi.journal.endPf](tool:ibmi.journal.endPf). They are not checked against `allowCommands`.

## Receiver retention

Detached receivers pile up. [ibmi.journal.receivers.retention](tool:ibmi.journal.receivers.retention) finds the ones detached longer than a number of days and can delete them.

It reads `QSYS2.JOURNAL_RECEIVER_INFO` for the journal. A receiver is a candidate when it has a detach timestamp at or before now minus `retentionDays`; the attached receiver never is. Only receivers that have been saved (they have a `saveTimestamp`) are listed and deleted. The ones that were never saved are returned in `skippedUnsaved` and left alone, unless the call passes `includeUnsaved: true`.

1. Ask "Which receivers of APPJRN have been detached more than 30 days?". The default is a dry run:

   ```json
   { "journalLibrary": "APPLIB", "journal": "APPJRN", "retentionDays": 30 }
   ```

   ```json
   {
     "ok": true, "dryRun": true, "retentionDays": 30, "maxDeletes": 50, "includeUnsaved": false, "totalCandidates": 1,
     "skippedUnsaved": [
       { "receiverLibrary": "APPLIB", "receiver": "APPRCV0002", "detachTimestamp": "2026-10-30 23:00:03.000000", "saveTimestamp": null }
     ],
     "candidates": [
       { "receiverLibrary": "APPLIB", "receiver": "APPRCV0001", "detachTimestamp": "2026-10-02 23:00:04.000000", "saveTimestamp": "2026-10-03 01:10:22.000000" }
     ]
   }
   ```

2. Save the receivers in `skippedUnsaved` if you want them deleted too, and run the dry run again.
3. Ask to delete them. The agent passes `dryRun: false`; each candidate, up to `maxDeletes` (default 50, at most 500), is deleted with `DLTJRNRCV JRNRCV(lib/rcv)`.

> **Warning** With `includeUnsaved: true`, receivers that were never saved become candidates too, and are deleted with `DLTOPT(*IGNINQMSG)`, which skips the inquiry message the system would send. Their journal entries are then lost for good.

A real delete always needs approval under `guarded`: in prompt mode you are asked once, every time; in host mode it is in `alwaysConfirm`. Under `guarded` agent mode and `power-user` it needs `approve: true`. Under `read-only`, and with `readOnlyMode`, it is refused. `DLTJRNRCV` in `denyCommands` refuses it too. The result lists each receiver with `ok` and any `error`. A receiver can live in another library than the journal, so each receiver's library is checked against `allowLibraries` and `denyLibraries`; one that is blocked is reported with `ok: false` and is not deleted.

## The security audit journal (QAUDJRN)

[ibmi.qaudjrn.events.query](tool:ibmi.qaudjrn.events.query) reads `QSYS/QAUDJRN` with the same query as above and adds a summary. Examples:

| You ask | Arguments |
|---|---|
| "Failed sign-on attempts since yesterday" | `{ "journalCode": "T", "entryType": "PW", "sinceTimestamp": "2026-12-10T00:00:00Z" }` |
| "Authority failures for DEVUSER this week" | `{ "entryType": "AF", "userName": "DEVUSER", "sinceTimestamp": "2026-12-07T00:00:00Z" }` |
| "User profile changes today" | `{ "entryType": "CP", "sinceTimestamp": "2026-12-11 00:00:00" }` |
| "Objects deleted by program ORD500" | `{ "entryType": "DO", "programName": "ORD500", "sinceTimestamp": "2026-12-01T00:00:00Z" }` |

```json
{
  "events": [
    { "sequence": 5541209, "timestamp": "2026-12-11 07:41:55.218840", "journalCode": "T", "entryType": "PW",
      "jobName": "QZSOSIGN", "userName": "QUSER", "programName": null }
  ],
  "summary": { "total": 1, "byCode": { "T": 1 }, "byEntryType": { "PW": 1 }, "byUser": { "QUSER": 1 } }
}
```

What you need on the IBM i:

- **Authority.** The connection's user profile needs authority to read `QSYS/QAUDJRN` and its receivers. Ordinary development profiles usually do not have it; ask your security officer. Without it the call fails with the IBM i message. A read-only reporting profile with just this authority is a good fit.
- **Auditing turned on.** The journal only holds the events the system is set to audit (system values `QAUDCTL` and `QAUDLVL`). An empty result can mean nothing happened, or that the event type is not audited.
- **A starting point.** Without `sinceTimestamp` or `sinceSequence`, only the attached receiver is searched.

The query is read-only and runs under every profile without asking.

## The compliance report

[ibmi.compliance.report.generate](tool:ibmi.compliance.report.generate) puts three things together for a period (default: the last 24 hours, or from `sinceTimestamp`):

| Section | Content |
|---|---|
| `audit.verify` | The full result of [ibmi.audit.verify](tool:ibmi.audit.verify) on mcp-for-i's local audit log |
| `audit` | Number of local audit records in the period (`total`, `returned`), counts `byStatus` (`ok`/`error`) and `byTool` |
| `qaudjrn` | Number of `QSYS/QAUDJRN` entries in the period (`returned`), counts `byCode`, `byEntryType` and `byUser` |
| `raw` | Only with `includeRaw: true`: the audit records and QAUDJRN entries themselves |

The report also carries `source`, `preset`, `generatedAt` and `sinceTimestamp`. The `preset` (`phase6_baseline`, `qaudjrn_daily` or `journal_retention`) only labels the report; the content is the same for each.

`auditLimit` and `qaudLimit` (default 1000 each) cap how many records are read; the local audit reader stops at 5000. Counts are over the records read, so raise the limits for a busy period.

Ask "Make today's compliance report for DEV400 and save it signed in my project folder", and the agent calls:

```json
{
  "outputPath": "C:/Users/devuser/project/compliance-2026-12-11.json",
  "sign": true,
  "connectionName": "DEV400"
}
```

- Without `outputPath` the report comes back in the answer.
- With `outputPath` it is written as JSON to that file, which must be inside the allowed local roots.
- With `sign: true`, two more files are written: `<outputPath>.sha256` with the SHA-256 digest of the report, and `<outputPath>.sig` with an HMAC-SHA256 signature made with your signing key. Anyone with the same key can recompute the signature to show the file was not changed.
- The signing key comes from `MCP_FOR_I_EVIDENCE_SIGNING_KEY` or from the `signingKey` argument. Prefer the environment variable, set in the MCP server's configuration, so the key never passes through the agent. A key passed as the argument is seen by the agent and its client; it is redacted in the audit log, but it has still been sent through the chat.

The QAUDJRN part needs the authority described above; if that query fails, no report is produced. The tool changes nothing on the IBM i and asks for no approval, under any profile.

## Related

- [Audit trail](guide:audit-trail): what mcp-for-i itself records.
- [Safety, policy and approvals](guide:safety).
