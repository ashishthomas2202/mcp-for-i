---
title: Search and inspect source
summary: Find code across members, find lines changed in a date range, get from a program or a job log statement to its source, look inside one member, and compare two texts.
---

Before the agent reads or changes a member, it usually has to find the right place. These tools do that without downloading whole source files: they search on the system, return only the matching lines, and keep every reply small. All of them only read, so they work under every policy, including read-only.

## Which tool for which question

| You want to know | Use |
| --- | --- |
| Where a field, file or procedure name appears in a source file | [ibmi.search.members](tool:ibmi.search.members) |
| Which lines were changed between two dates | [ibmi.search.changedLines](tool:ibmi.search.changedLines) |
| Which source file holds a member of a given name | [ibmi.source.resolve](tool:ibmi.source.resolve) |
| The structure of one member, or several look-ups in it at once | [ibmi.source.inspect](tool:ibmi.source.inspect) |
| Which source line a job log statement number points to | [ibmi.source.locateStatement](tool:ibmi.source.locateStatement) |
| What is different between two members or files | [ibmi.compare.text](tool:ibmi.compare.text) |

To find which programs use an object (rather than which source mentions it), see `ibmi.objects.whereUsed` in [Objects](guide:objects).

## Searching members

"Where is CUSTMAST used in MYLIB/QRPGLESRC?"

```json
{ "library": "MYLIB", "sourceFile": "QRPGLESRC", "term": "CUSTMAST", "after": 2 }
```

[ibmi.search.members](tool:ibmi.search.members) runs `pfgrep` if it is installed on the system, otherwise `grep`, over the members of the source file in the IFS (`/QSYS.LIB/MYLIB.LIB/QRPGLESRC.FILE`). The reply lists each member that matched, with numbered lines. Lines are marked `kind: "match"` or `kind: "context"`.

What to know:

- **Literal text.** Terms are matched as plain text, not regular expressions. They are sent on standard input, never through the shell, so any characters are safe.
- **Several terms.** `terms` takes up to 20 texts in one pass; a line matching any of them is returned.
- **Case.** Case-insensitive unless `caseSensitive: true`.
- **Which members.** `members` takes a name, a generic name such as `ORD*`, or a list of names. Default: all. A list can be long: more than 1,000 names work.
- **Context.** `before` and `after` add up to 50 lines around each match. pfgrep cannot give lines before a match; the reply has a warning when you asked for them.
- **Limit.** At most `maxMatches` matching lines (default 100, maximum 1,000). The limit is applied on the system while the search runs. When there are more, `truncated` is true.

> **Tip** When a search is truncated, narrow it (fewer members, a more specific term) rather than raising the limit. A thousand matches is rarely what the agent needs.

## Finding lines changed in a date range

"What lines changed in the ORD* members since November 1?"

```json
{ "library": "MYLIB", "sourceFile": "QRPGLESRC", "member": "ORD*", "from": "2026-11-01" }
```

[ibmi.search.changedLines](tool:ibmi.search.changedLines) reads each member's SRCDAT column with SQL and returns the lines dated between `from` and `to` (default today), with member, line number, sequence number, date and text.

- SRCDAT holds a two-digit year. 40 to 99 are read as 1940 to 1999, 00 to 39 as 2000 to 2039. Lines with no date are never returned.
- `member` takes a name or a generic name (`ORD*`, `*ALL`). `memberType` narrows a generic search to one source type.
- `maxLines` (default 500) and `maxMembers` (default 50) cap the work; the reply says when either was hit.

The dates are only as good as the tools that wrote them. A member replaced without source dates (for example by `CPYFRMSTMF`) has the same date on every line. Writes through [ibmi.qsys.members.write](tool:ibmi.qsys.members.write) keep the dates of lines that did not change.

## From a name to a member

"Show me the source of ORDERS in MYLIB." The agent may not know the source file. [ibmi.source.resolve](tool:ibmi.source.resolve) looks the member up across all source files in the library in one query:

```json
{ "connectionName": "DEV400", "library": "MYLIB", "member": "ORDERS" }
```

The reply's `status` is `found` (one match), `ambiguous` (several, all listed in `candidates`) or `not-found`. `candidateSourceFiles` limits the search and sets the order of preference: `["QRPGLESRC", "QSQLSRC"]` puts QRPGLESRC matches first.

For a compiled program, [ibmi.objects.describe](tool:ibmi.objects.describe) or [ibmi.programs.info](tool:ibmi.programs.info) tell you the source member it was created from, when the system recorded it.

## Looking inside one member

[ibmi.source.inspect](tool:ibmi.source.inspect) reads a member once and runs up to 8 look-ups on that one copy, so every answer refers to the same version of the source.

"Give me an outline of ORDERS, where it uses CUSTMAST, and lines 1 to 30."

```json
{
  "connectionName": "DEV400",
  "library": "MYLIB",
  "member": "ORDERS",
  "operations": [
    { "operation": "outline" },
    { "operation": "search", "query": "CUSTMAST", "after": 1 },
    { "operation": "read_ranges", "ranges": [ { "start": 1, "end": 30 } ] }
  ]
}
```

The operations:

| Operation | Returns |
| --- | --- |
| `metadata` | The member's catalogue data. |
| `outline` | Symbols with their line: procedures, subroutines, prototypes, data structures, files, labels, record formats and fields. |
| `search` | Lines containing `query` or any of `terms`, case-insensitive, with context. |
| `read_ranges` | Numbered lines for `ranges`, as with members.read. |
| `dependencies` | What the source refers to: called programs and procedures, files, copy members, SQL tables. |

The outline and dependencies follow the member's source type: RPG (free, fixed and mixed), CL, SQL, DDS (PF, LF, DSPF, PRTF), COBOL and C. The reply gives the detected `language`. The parsers work line by line and prefer being right to being complete: a call to a program whose name is in a variable cannot be followed.

If you leave out `sourceFile`, the member is found first as with `ibmi.source.resolve`. When that gives no match or several, inspect returns the candidates and runs no operations, so the agent can pick one.

The reply carries the member's `version`. Pass it on to [ibmi.qsys.members.write](tool:ibmi.qsys.members.write) as `expectedVersion` when the inspection leads to a change. See [Source members](guide:source-members).

## From a job log to the source line

A job log or call stack says something like "ORDERS failed at statement 21200". [ibmi.source.locateStatement](tool:ibmi.source.locateStatement) takes the program and the statement and finds the line:

```json
{ "library": "MYLIB", "program": "ORDERS", "statement": "21200" }
```

How it works:

1. It reads the program and its modules from `QSYS2.PROGRAM_INFO` and `QSYS2.BOUND_MODULE_INFO`. For a program with several modules, give the module the message names (`From module` or `To module`); otherwise the entry module is assumed and a note says so.
2. It takes the member (or stream file) the module was compiled from and checks whether the member has changed since the compile.
3. It looks for the line whose sequence number matches the statement. Statement 21200 is sequence number 0212.00.

The reply's `confidence`:

- `exact`: a CL program. CL statement numbers are sequence numbers.
- `probable`: one line matches. This is the right line when the module was compiled with `OPTION(*SRCSTMT)`.
- `unknown`: the line could not be told. The `notes` say why: the member was changed or renumbered, it does not exist any more, the module was compiled without `*SRCSTMT` (the number then counts lines of the compile listing), or the statement is a hexadecimal machine instruction number.

When the number counts listing lines, read the listing with [ibmi.compile.listing](tool:ibmi.compile.listing).

## Comparing two texts

[ibmi.compare.text](tool:ibmi.compare.text) compares any two of: a source member, an IFS stream file, a local file on your computer. It returns a unified diff and counts of added and removed lines.

"What is different between ORDERS in APPLIB and in MYLIB?"

```json
{
  "left":  { "type": "member", "library": "APPLIB", "sourceFile": "QRPGLESRC", "member": "ORDERS" },
  "right": { "type": "member", "library": "MYLIB",  "sourceFile": "QRPGLESRC", "member": "ORDERS" }
}
```

- Members are compared as source text only. Sequence numbers and dates never show up as changes, and trailing blanks are ignored.
- Each side can name its own `connectionName`, so you can compare the same member on two systems, for example a test and a production partition.
- An IFS side is `{ "type": "ifs", "path": "/home/DEVUSER/project/orders.rpgle" }`. A local side is `{ "type": "local", "path": "..." }` and must be inside the allowed local roots. Both must be UTF-8 text.
- `context` (default 3) sets the unchanged lines around each change. `maxDiffLines` (default 2,000) cuts long diffs; the counts always cover the whole diff.
- Each side is refused above `maxBytes` (default 2 MB, maximum 16 MB).

Typical uses: check a fix against the copy you saved before editing; see what differs between a development and a production library; compare a member with the stream file version kept in Git on the IFS.

## Putting it together

You ask: "Customer 1234's order failed with a decimal data error. Find out where."

1. The agent reads the job log (see the jobs tools) and finds `MCH1202` in `ORDERS`, statement `21200`.
2. [ibmi.source.locateStatement](tool:ibmi.source.locateStatement) gives `MYLIB/QRPGLESRC(ORDERS)` line 212, `probable`, source not changed since compile.
3. [ibmi.source.inspect](tool:ibmi.source.inspect) with `read_ranges` around line 212 and `search` for the field on that line shows where it is set.
4. [ibmi.search.members](tool:ibmi.search.members) for the same field across QRPGLESRC shows the other programs that fill it.
5. [ibmi.search.changedLines](tool:ibmi.search.changedLines) shows whether any of those lines changed recently.

None of this changes anything on the system.
