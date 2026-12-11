---
title: Source members
summary: Browse libraries, source files and members, read source safely in whole or in part, and write it back without overwriting someone else's change.
---

Your agent can browse your libraries and source files, read members (all of a member, some lines, or only the facts about it), change source, and create, copy, rename and delete members and source files. Reading is always allowed. Every change goes through the connection's policy, and under the default policy you are asked before anything is written.

## Finding your way around

Start from what you know. Some plain requests and what the agent calls for them:

| You ask | The agent calls |
| --- | --- |
| "Which libraries start with APP?" | [ibmi.qsys.libraries.list](tool:ibmi.qsys.libraries.list) with `filter: "APP*"` |
| "What source files are in MYLIB?" | [ibmi.qsys.sourcefiles.list](tool:ibmi.qsys.sourcefiles.list) |
| "List the RPG members in MYLIB/QRPGLESRC that start with ORD" | [ibmi.qsys.members.list](tool:ibmi.qsys.members.list) with `memberPrefix` and `sourceTypes` |
| "What changed in QRPGLESRC since Monday?" | [ibmi.qsys.members.list](tool:ibmi.qsys.members.list) with `changedSince` |
| "Which source file holds ORDERS?" | [ibmi.source.resolve](tool:ibmi.source.resolve) |
| "How big is ORDERS and when was it last changed?" | [ibmi.members.describe](tool:ibmi.members.describe) |

`ibmi.qsys.sourcefiles.list` asks the database catalogue which files are source files, so a source file called `PRODSOURCE` is found as well as `QRPGLESRC`.

`ibmi.qsys.members.list` has two shapes. Called with only `library` and `sourceFile`, it returns every member as a plain array. Add any filter or `limit` and it returns one page at a time, sorted by name:

```json
{
  "library": "MYLIB",
  "sourceFile": "QRPGLESRC",
  "memberPrefix": "ORD",
  "sourceTypes": ["RPGLE", "SQLRPGLE"],
  "limit": 50
}
```

The page carries `hasMore` and `nextCursor`; pass `cursor: nextCursor` to get the next page. A page holds at most 500 members.

`changedSince` takes a date and time, for example `2026-12-07T08:00:00Z`. The instant is converted to the system's own clock time before it is compared with each member's last change, so the time zone of your PC does not shift the answer.

> **Tip** If you know a member's name but not its source file (for example from a program name), use `ibmi.source.resolve`. It looks across all the library's source files in one query instead of listing each file.

## Reading a member

[ibmi.qsys.members.read](tool:ibmi.qsys.members.read) gives back the source in one of two forms.

### Whole member as text

With only `library`, `sourceFile` and `member`, you get the source text and nothing else:

```json
{ "library": "MYLIB", "sourceFile": "QRPGLESRC", "member": "ORDERS" }
```

### Structured: ranges, metadata and a version

Ask for `responseFormat: "structured"`, or use any line or version option, and the reply is a JSON envelope:

```json
{
  "library": "MYLIB",
  "sourceFile": "QRPGLESRC",
  "member": "ORDERS",
  "ranges": [ { "start": 1, "end": 40 }, { "start": 200, "end": 230 } ],
  "after": 5
}
```

The envelope holds the member's `identity`, catalogue `metadata`, `lineCount`, a `version` and `sha256`, and the lines you asked for as numbered `ranges`.

| Option | What it does |
| --- | --- |
| `startLine`, `endLine` | One range. `startLine` alone reads to the end. |
| `ranges` | Up to 8 ranges; overlapping ones are merged. |
| `before`, `after` | Context lines around each range (up to 200). |
| `metadataOnly` | Catalogue data only. Nothing is downloaded. |
| `forceFresh` | Skip the cache and read from the system. |
| `expectedVersion`, `expectedSha256` | Fail with `VERSION_CONFLICT` if the member has changed. |

A range reply holds at most 2,000 lines. When it is cut it says `truncated: true` and `nextLine`, so the agent knows where to carry on.

### Size caps

A full read of a big member could fill the agent's context. Two connection settings cap it: `sourceReadMaxBytes` (default 2,000,000) and `sourceReadMaxLines` (default 50,000). A larger member returns a `SOURCE_TOO_LARGE` error that tells the agent to read ranges, search, or ask for metadata instead. Setting either cap to 0 turns it off. Ranges and searches are not affected by the caps.

### How the source is read

When the connection setting `enableSourceDates` is on (the default), the member is read with SQL through an alias in QTEMP. This also captures each line's source date, which a later write uses. If the SQL read fails, the member is copied to a temporary IFS file with `CPYTOSTMF` and the record count is checked, so a partial read is never returned. The reply's `transport` says which path was used (`sql-member` or `cpytostmf`).

Both paths give the same text: LF line endings and trailing blanks removed from every line. Sequence numbers and source dates are not part of the text.

### Versions and the cache

Every structured read carries:

- `sha256`: a hash of the text.
- `version`: the member's last source change time plus the start of the hash, for example `2026-11-30 14:02:11.000000:9f2c41d07a6be311`.

Structured reads are cached in the server for 2 minutes (up to 32 members). Before a cached copy is used, the server checks the member's last change time and record count on the system. If either moved, the member is read again. So an edit made in SEU, RDi or another tool is seen at once. `cacheStatus` in the reply says `hit`, `miss` or `coalesced` (another call was already reading it).

`metadataOnly: true` never downloads the text. It returns `version` and `sha256` only when a still-valid cached copy exists; otherwise it returns the catalogue data and a change marker.

## Writing safely

[ibmi.qsys.members.write](tool:ibmi.qsys.members.write) replaces the whole text of a member. The safe pattern is read, edit, write with a version check:

1. Read the member structured and keep its `version`.
2. Change the text.
3. Write it back with `expectedVersion` set to that version.

```json
{
  "library": "MYLIB",
  "sourceFile": "QRPGLESRC",
  "member": "ORDERS",
  "content": "**free\nctl-opt dftactgrp(*no);\n...",
  "expectedVersion": "2026-11-30 14:02:11.000000:9f2c41d07a6be311"
}
```

Just before writing, the server reads the member again. If someone changed it since your read, nothing is written and the reply is a `VERSION_CONFLICT` error with the current version. The agent should then read again, redo its change and retry.

A successful write reads the member back and returns the new `version`, `sha256` and `lineCount`. Use that version for the next edit, so a chain of edits never overwrites a change made in between.

> **Note** The check and the write are two steps on the system. A change made in the instant between them is not caught.

### Source dates

With `enableSourceDates` on (the default):

- The new text is compared line by line with the text last read. Lines you did not change keep their SRCDAT; new and changed lines get today's date.
- Sequence numbers are renumbered from 1 (in steps of 0.01 when the member has 10,000 lines or more).
- Lines longer than the source file's record length are cut.
- The write runs as an SQL script: the new records go into a QTEMP copy, the member is cleared with `CLRPFM`, and the records are inserted.

If that fails, or source dates are off, the text is copied in with `CPYFRMSTMF ... MBROPT(*REPLACE)` and source dates are not kept.

### Approval

Every write is checked against the connection before it runs:

- **Read-only mode** (the connection setting) or the **read-only** policy profile: refused.
- **Guarded** profile (the default): writes are checked as `qsys.write`, which the default policy lists in `requireApprovalFor`. With the default `approvalMode` you are asked to approve in your MCP client, and you can allow it for the rest of the session (renames and deletes still ask every time). With `approvalMode: "agent"` the agent passes `approve: true` instead. With `"host"` your client's own approval covers routine writes.
- **Power-user** profile: no approval step.

Writing, creating, renaming and deleting members, and creating a source file, are refused in IBM system libraries (`QSYS` and every name starting with `QSYS` or `#`, `QUSRSYS`, `SYSIBM` and similar), under every profile.

Library and command allow/deny lists in the policy apply in every profile. See [Safety](guide:safety) for the policy profiles and approval modes.

## Creating, copying, renaming and deleting

| You ask | The agent calls | Runs on the system |
| --- | --- | --- |
| "Create a library APPTEST" | [ibmi.qsys.libraries.create](tool:ibmi.qsys.libraries.create) | `CRTLIB` |
| "Create a QSQLSRC source file in MYLIB" | [ibmi.qsys.sourcefiles.create](tool:ibmi.qsys.sourcefiles.create) | `CRTSRCPF ... RCDLEN(112)` |
| "Add an RPGLE member ORDHIST" | [ibmi.qsys.members.create](tool:ibmi.qsys.members.create) | `ADDPFM ... SRCTYPE(RPGLE)` |
| "Copy ORDERS to ORDERSBK" | [ibmi.qsys.members.copy](tool:ibmi.qsys.members.copy) | `CPYSRCF`, then `CHGPFM` |
| "Rename ORDHIST to ORDHIST2" | [ibmi.qsys.members.rename](tool:ibmi.qsys.members.rename) | `RNMM` |
| "Delete ORDOLD" | [ibmi.qsys.members.delete](tool:ibmi.qsys.members.delete) | `RMVM` |
| "Change the text of ORDERS" | [ibmi.qsys.members.changeText](tool:ibmi.qsys.members.changeText) | `CHGPFM TEXT(...)` |
| "Make ORDERS an SQLRPGLE member" | [ibmi.qsys.members.changeType](tool:ibmi.qsys.members.changeType) | `CHGPFM SRCTYPE(...)` |

Some details worth knowing:

- `ibmi.qsys.sourcefiles.create` takes `rcdlen` (13 to 32766, default 112). The record length includes 12 bytes of sequence number and date, so 112 gives 100 characters of source per line.
- `ibmi.qsys.libraries.create` refuses names reserved for the system: any name starting with `Q` or `#`, and the SQL catalogue libraries such as `SYSIBM`.
- `ibmi.qsys.members.create` defaults the source type to `*NONE`. To make a new member with text, create it first, then write it.
- `ibmi.qsys.members.copy` copies within a file, to another file or to another library. `CPYSRCF` does not carry the source type and text, so the tool copies them with `CHGPFM` afterwards. An existing target member is only replaced when you say `replace: true`. Copying into an IBM system library is refused.
- `changeText` takes up to 50 characters; empty text sets `*BLANK`.
- Copy, changeText and changeType check the built command against the command policy and every library against the library policy.

All of these change the system and follow the same approval rules as a write. Rename and delete are checked as `members.rename` and `members.delete`. Those two are in the default `alwaysConfirm` list, so you are asked every time: in `prompt` mode "allow for this session" does not cover them, and with `approvalMode: "host"` they ask even though your client approves routine writes.

> **Warning** `ibmi.qsys.members.delete` removes the member and its text. There is no undo. Ask the agent to copy it first if you might need it.

## A worked example

You ask: "In MYLIB, find the ORDERS member, fix the misspelled CREDITLIMT on line 212 and save it."

1. [ibmi.source.resolve](tool:ibmi.source.resolve) finds `MYLIB/QRPGLESRC(ORDERS)`.
2. [ibmi.qsys.members.read](tool:ibmi.qsys.members.read) with `startLine: 205, endLine: 220` shows the lines and returns the `version`.
3. The agent reads the whole member structured (it is under the size cap), changes line 212 in its copy of the text.
4. [ibmi.qsys.members.write](tool:ibmi.qsys.members.write) with `expectedVersion` writes it. You see an approval prompt naming the library, file and member; you approve.
5. The reply gives the new version. Line 212 has today's date; every other line keeps its old date.

To check the result, the agent can compare the member with a backup copy using [ibmi.compare.text](tool:ibmi.compare.text). See [Search and inspect](guide:search-and-inspect).

## Related guides

- [Search and inspect](guide:search-and-inspect): find code before you read it.
- [Working in a local folder](guide:local-workflow): edit many members on your own computer.
- [Compiling](guide:compile): build what you changed and read the errors.
