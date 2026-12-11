---
title: Compiling and reading errors
summary: Compile a member or stream file through an action or a CL command, read the compile listing, and turn the compiler's EVFEVENT records into a list of problems with line numbers.
---

After a change, your agent can compile the source, find out whether it worked, and if not, get a list of the errors with the file, line, column and message id of each, so it can go straight to the line and fix it. There are two ways to compile and two ways to read the result:

| Step | Tool |
| --- | --- |
| Compile with a saved action (recommended) | [ibmi.actions.run](tool:ibmi.actions.run) |
| Compile with a CL command you write | [ibmi.cl.run](tool:ibmi.cl.run) |
| Read the compile listing from the spool | [ibmi.compile.listing](tool:ibmi.compile.listing) |
| Turn EVFEVENT records into a list of errors | [ibmi.diagnostics.parseEvfevent](tool:ibmi.diagnostics.parseEvfevent) |

The actions and CL tools are described in their own reference pages. This guide covers how the pieces fit together and how to read what comes back.

## Compiling through an action

An action is a saved compile (or build) command with variables, in the style of Code for IBM i. The server has built-in actions for members, for example `Create Bound RPG Program (CRTBNDRPG)` and `Create SQL ILE RPG Program (CRTSQLRPGI)`, and you can add your own. [ibmi.actions.list](tool:ibmi.actions.list) shows them; [ibmi.actions.save](tool:ibmi.actions.save) adds or changes one.

"Compile MYLIB/QRPGLESRC(ORDERS)."

```json
{
  "actionName": "Create SQL ILE RPG Program (CRTSQLRPGI)",
  "targetType": "member",
  "targetPath": "MYLIB/QRPGLESRC/ORDERS",
  "includeListing": true
}
```

For a member target the action gets the variables `&OPENLIB`, `&OPENSPF`, `&OPENMBR`, `&EXT` and others, so the built-in action above becomes:

```text
CRTSQLRPGI OBJ(MYLIB/ORDERS) SRCFILE(MYLIB/QRPGLESRC) SRCMBR(ORDERS) CLOSQLCSR(*ENDMOD) OPTION(*EVENTF) DBGVIEW(*SOURCE) CVTCCSID(*JOB)
```

What makes an action the better choice:

- **Errors come back parsed.** When the command uses `OPTION(*EVENTF)`, the action reads the EVFEVENT member the compiler wrote and returns `errors` (grouped by source file) and `errorSummary`. You do not need to read or parse anything yourself.
- **The listing can come with it.** `includeListing: true` adds the compile listing, taken from the spool and limited to listings created after the compile started.
- **Library list.** The command runs with the connection's library list and current library, so `/COPY` and `/INCLUDE` members and files resolve the way you expect.
- **Stream files too.** For source in the IFS, use `targetType: "streamfile"` with the IFS path; actions can also push a local folder first and download build output afterwards.

Running an action changes the system (it creates objects), so it goes through the write check: refused in read-only mode and under the read-only policy, and under the default guarded policy you are asked to approve. The expanded command is also checked against the command policy.

### Where the EVFEVENT records come from

With `OPTION(*EVENTF)` the compiler writes its events to a member of the file `EVFEVENT`. The action finds it in the library of the object the command creates (from `PGM(...)`, `MODULE(...)`, `OBJ(...)`, `SRVPGM(...)`, `CMD(...)`, `FILE(...)` and similar), in the member named after that object. `*CURLIB` and `*LIBL` are read as the connection's current library. `evfeventLibrary` and `evfeventMember` override the location.

The file is CCSID 65535; the action reads it with SQL through a QTEMP alias and converts each record to text before parsing.

## Compiling with a CL command

When no action fits, the agent can run the compile command itself with [ibmi.cl.run](tool:ibmi.cl.run):

```json
{ "command": "CRTBNDRPG PGM(MYLIB/ORDERS) SRCFILE(MYLIB/QRPGLESRC) SRCMBR(ORDERS) OPTION(*EVENTF) DBGVIEW(*SOURCE)" }
```

This is checked as `cl.run`: under the default guarded policy you are asked to approve every CL command (unless you allowed `cl.run` for the session), and the command must pass the connection's command allow and deny lists. The command runs with a time limit (45 seconds by default, up to 300 seconds with `timeoutMs`); a long compile needs a larger limit.

`ibmi.cl.run` returns the command's outcome and messages, but it does not read EVFEVENT for you. To get the errors after a CL compile, read the compile listing (below), or run the same compile through an action.

## Reading the compile listing

[ibmi.compile.listing](tool:ibmi.compile.listing) finds the compile listing in the spool and returns its lines.

"Show me the compile listing for ORDERS."

```json
{ "objectName": "ORDERS", "since": "2026-12-11-09.20.00", "maxLines": 3000 }
```

It looks for spooled files owned by you (or `userName`):

1. the newest one named after the object, for example `ORDERS`;
2. if there is none, the newest `QSYSPRT`;
3. if there is none, the newest `QPJOBLOG`.

With `since`, only spooled files created at or after that time count. Pass the time the compile started, so an older listing of the same name is never mistaken for this one. The reply has the spooled file's job, name, number and creation time, the `lines`, and `truncated` when there were more than `maxLines` (default 2,000, maximum 20,000).

The listing is the place to look when:

- the compile failed before writing any events (for example the source member was not found);
- you want the full message text, the cross-reference or the expanded `/COPY` source;
- a job log gave a statement number and the module was not compiled with `OPTION(*SRCSTMT)`, so the number counts listing lines. See [ibmi.source.locateStatement](tool:ibmi.source.locateStatement).

## Parsing EVFEVENT records

[ibmi.diagnostics.parseEvfevent](tool:ibmi.diagnostics.parseEvfevent) takes EVFEVENT records as text and returns a structured list of problems. Actions already do this for you; use the tool directly when you have the records some other way, for example a `.evfevent` file from a make or build tool.

```json
{
  "content": "TIMESTAMP  0 20261211092103\nPROCESSOR  0 000 1\nFILEID     0 001 000000 023 MYLIB/QRPGLESRC(ORDERS) 20261211092045 0\nERROR      0 001 1 000212 000212 007 000212 015 RNF7030 S 30 048 The name or indicator CREDITLIMT is not defined.\nFILEEND    0 001 001843"
}
```

The reply:

```json
{
  "files": [
    {
      "file": "MYLIB/QRPGLESRC(ORDERS)",
      "library": "MYLIB",
      "sourceFile": "QRPGLESRC",
      "member": "ORDERS",
      "errors": [
        { "line": 212, "column": 7, "endLine": 212, "endColumn": 15, "msgid": "RNF7030",
          "severity": "ERROR", "severityLevel": 30,
          "text": "The name or indicator CREDITLIMT is not defined." }
      ],
      "counts": { "errors": 1, "warnings": 0, "infos": 0 }
    }
  ],
  "summary": { "total": 1, "errors": 1, "warnings": 0, "infos": 0, "highestSeverity": 30 }
}
```

How to read it:

- **files**: one entry per source file that has problems. The main member and each `/COPY` member are separate entries, so the agent knows which member to open. Member names are split into `library`, `sourceFile` and `member`; IFS sources have `path`.
- **errors**: sorted by line. `line` and `column` are where the problem starts, `endLine` and `endColumn` where it ends, and `statementLine` the statement it belongs to.
- **severity**: `I` is `INFO`, `W` is `WARN`, and `E`, `S`, `T`, `U` and `C` are `ERROR`. `severityLevel` is the compiler's number (00 to 99).
- **summary.highestSeverity**: the worst level found. A compile with only warnings has no `ERROR` entries.
- **diagnostics**: the same errors in one flat list, if that is easier to work through.
- **unparsedLines**: records the parser did not recognise; normally 0.

### SQL precompiler errors

For SQLRPGLE and other SQL source, the SQL precompiler first writes a temporary source (such as `QTEMP/QSQLTEMP1`) and the language compiler then compiles that. Errors from the second pass point at lines of the temporary file, which you cannot open. The parser maps them back to the line of your original member through the precompiler's EXPANSION records. `mappedFrom` on such an error keeps the temporary file and line, for reference. The same error reported by both passes is listed once.

## A worked example

You ask: "Compile ORDERS and fix any errors."

1. [ibmi.actions.run](tool:ibmi.actions.run) with `Create SQL ILE RPG Program (CRTSQLRPGI)` on `MYLIB/QRPGLESRC/ORDERS`. You approve. The compile fails: the reply is an error whose message names the first problem (`RNF7030` at line 212), and its `errors` list has the full entry with column 7.
2. [ibmi.qsys.members.read](tool:ibmi.qsys.members.read) with `startLine: 205, endLine: 220` shows the line and returns the `version`.
3. The agent sees `CREDITLIMT` should be `CREDITLIMIT`, fixes it, and writes the member with [ibmi.qsys.members.write](tool:ibmi.qsys.members.write) and `expectedVersion`. See [Source members](guide:source-members).
4. It runs the action again. `errorSummary.errors` is 0 and the program is created.

If the second compile still fails with no events (for example a missing file at compile time), the agent reads the listing with [ibmi.compile.listing](tool:ibmi.compile.listing) to find out why.
