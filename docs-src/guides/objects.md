---
title: Objects, programs and tables
summary: List and describe objects, programs, tables and SQL routines, find where an object is used, and copy, move, rename or delete objects and libraries.
---

Your agent can tell you what is in a library, describe any object, show how a program is built and what it uses, describe tables and SQL routines, and make changes: copy, move, rename and delete objects, change their text, and copy whole libraries. The describing tools only read. The changing tools check the connection's policy first and, under the default policy, ask you before they run.

## Looking at objects

| You ask | The agent calls |
| --- | --- |
| "What programs are in MYLIB?" | [ibmi.qsys.objects.list](tool:ibmi.qsys.objects.list) with `types: ["*PGM"]` |
| "Tell me about ORDERS. Who owns it, when was it last used?" | [ibmi.objects.describe](tool:ibmi.objects.describe) |
| "What modules and service programs is ORDERS built from?" | [ibmi.programs.info](tool:ibmi.programs.info) |
| "What does ORDERS use?" | [ibmi.objects.whereUsed](tool:ibmi.objects.whereUsed) with `direction: "uses"` |
| "Which programs in APPLIB use CUSTMAST?" | [ibmi.objects.whereUsed](tool:ibmi.objects.whereUsed) with `direction: "usedBy"` |
| "What columns and keys does CUSTMAST have?" | [ibmi.tables.describe](tool:ibmi.tables.describe) |
| "What parameters does the procedure GET_ORDER take?" | [ibmi.routines.describe](tool:ibmi.routines.describe) |

All of these use the IBM i SQL services and catalogue views, cap their queries, and validate every name before it reaches SQL.

### Describing an object

[ibmi.objects.describe](tool:ibmi.objects.describe) reads `QSYS2.OBJECT_STATISTICS`: type, attribute, owner, size, text, created, changed and last-used dates, days used, save and restore dates, and the source file and member the object was created from when the system recorded it. Without `objectType` it returns every object with that name (a `*PGM` and a `*FILE` called ORDERS both come back). `attributes` holds every other non-empty column the service returned.

### Describing a program

[ibmi.programs.info](tool:ibmi.programs.info) reads `QSYS2.PROGRAM_INFO` for a `*PGM` or `*SRVPGM`: program type, activation group, owner and adopted authority, target release and source. It adds:

- the bound modules (`QSYS2.BOUND_MODULE_INFO`), each with the member or stream file it was compiled from;
- the bound service programs (`QSYS2.BOUND_SRVPGM_INFO`);
- the exports and imports (`QSYS2.PROGRAM_EXPORT_IMPORT_INFO`).

For a service program it also writes binder source from the current exports:

```text
STRPGMEXP PGMLVL(*CURRENT) SIGNATURE(*GEN)
  EXPORT SYMBOL("GETCUSTOMER")
  EXPORT SYMBOL("GETORDER")
ENDPGMEXP
```

> **Warning** The exports come back in the order the system returns them. Check that order against `DSPSRVPGM DETAIL(*SIGNATURE)` before you bind with this source, or callers may break.

If one of these services is missing on your release, the reply has a warning for it and the rest is still returned.

### Tables and routines

[ibmi.tables.describe](tool:ibmi.tables.describe) accepts system names or SQL names. It returns the columns with their SQL types (for example `DECIMAL(7, 0)`), nullability, defaults, CCSID, text and headings; constraints with their key columns; and SQL indexes with their keys. Keys of DDS keyed physical files and logical files are not included.

[ibmi.routines.describe](tool:ibmi.routines.describe) returns every overload of a procedure or function with its parameters and a readable signature line, such as `APPLIB.GET_ORDER(IN ORDNO DECIMAL(9, 0))`. `includeDefinition: true` adds the SQL routine body, up to 64 KB.

## Where an object is used

[ibmi.objects.whereUsed](tool:ibmi.objects.whereUsed) uses the program cross-reference the compiler records. It runs `DSPPGMREF ... OUTPUT(*OUTFILE)` into a uniquely named file in QTEMP and reads it in the same SQL job, so nothing outside QTEMP is created.

"Which programs in APPLIB use the file CUSTMAST, and how?"

```json
{ "direction": "usedBy", "library": "APPLIB", "object": "CUSTMAST", "objectType": "*FILE" }
```

This scans every program, service program and module in APPLIB (`DSPPGMREF PGM(APPLIB/*ALL)`) and keeps the references to CUSTMAST. Each reference says how a file is used (`input`, `output`, `update`) and which record format. `programs` lists each referencing program once. Add `objectLibrary` to match references to one library's CUSTMAST; references through `*LIBL` also match.

`direction: "uses"` goes the other way: everything one program references.

What the cross-reference cannot show:

- a call to a program whose name is held in a variable;
- tables used only through dynamic SQL;
- programs in other libraries (scan each library you care about).

For those, search the source with [ibmi.search.members](tool:ibmi.search.members). See [Search and inspect](guide:search-and-inspect).

> **Note** A `usedBy` scan of a library with thousands of programs can take a while.

## Changing objects

| You ask | The agent calls | Runs on the system |
| --- | --- | --- |
| "Copy CUSTMAST from APPLIB to MYLIB with its data" | [ibmi.objects.copy](tool:ibmi.objects.copy) | `CRTDUPOBJ ... DATA(*YES)` |
| "Move ORDTEST to APPTEST" | [ibmi.objects.move](tool:ibmi.objects.move) | `MOVOBJ` |
| "Rename ORDTEST to ORDTEST2" | [ibmi.objects.rename](tool:ibmi.objects.rename) | `RNMOBJ` |
| "Delete the program ORDTEST2" | [ibmi.objects.delete](tool:ibmi.objects.delete) | `DLTPGM` (the delete command for the type) |
| "Set the text of ORDERS" | [ibmi.objects.changeDescription](tool:ibmi.objects.changeDescription) | `CHGOBJD TEXT(...)` |
| "Copy APPLIB to APPTEST" | [ibmi.libraries.copy](tool:ibmi.libraries.copy) | `CPYLIB` |
| "Delete the library APPTEST" | [ibmi.objects.delete](tool:ibmi.objects.delete) with `objectType: "*LIB"` | `DLTLIB` |

These tools work on `*PGM`, `*SRVPGM`, `*MODULE`, `*FILE`, `*DTAARA`, `*DTAQ`, `*CMD`, `*MSGF`, `*MENU`, `*PNLGRP`, `*BNDDIR`, `*JOBD`, `*OUTQ`, `*USRSPC`, `*USRIDX`, `*USRQ`, `*SQLPKG`, `*QRYDFN`, `*JRN`, `*JRNRCV`, `*SBSD`, `*CLS` and `*TBL`.

### Guard rails that always apply

- **System libraries.** Objects in IBM system libraries are never changed, moved, deleted or copied into: `QSYS` and every name starting with `QSYS`, `QUSRSYS`, `QRECOVERY`, `QSPL`, `QRPLOBJ`, `QHLPSYS`, `QDOC`, `QSRV`, `SYSIBM`, `SYSIBMADM`, `SYSPROC`, `SYSTOOLS`, `SYSCAT`, `SYSFUN`, `SYSSTAT`, and every name starting with `#`.
- **Whole libraries.** Deleting a library, and copying a library into a target, also refuse every name starting with `Q` (including `QGPL` and `QTEMP`).
- **Names and text.** Names are checked and upper-cased. Text is at most 50 characters, without control characters, and is quoted for CL; empty text sets `*BLANK`.
- **Policy lists.** The built CL command is checked against the connection's `allowCommands` and `denyCommands`, and every library involved against `allowLibraries` and `denyLibraries`.
- **Errors.** A command that fails comes back as an error that names the command and the IBM i message.

### Deleting a library

Deleting a library takes three things:

```json
{ "library": "APPTEST", "objectType": "*LIB", "confirmName": "APPTEST" }
```

- `objectType: "*LIB"` with the library in `library` and no `object`.
- `confirmName` repeating the library name exactly.
- Under the guarded profile, your approval for this delete on its own, every time. You are asked once per delete, and it is never covered by "allow for this session". Under the power-user profile the agent must also pass `approve: true`.

`DLTLIB` is given up to 10 minutes.

### What asks first

Every change is refused when the connection is in read-only mode or uses the read-only policy profile. Otherwise:

| Tool | Checked as | Default guarded policy | Host approval mode (default lists) |
| --- | --- | --- | --- |
| objects.copy, objects.changeDescription, libraries.copy | `qsys.write` | You are asked; can allow for the session | Runs, unless the target library is outside `trustedLibraries` |
| objects.move | `objects.move` | You are asked every time | You are asked every time |
| objects.rename | `objects.rename` | You are asked every time | You are asked every time |
| objects.delete | `objects.delete` | You are asked every time | You are asked every time |
| objects.delete with `*LIB` | `qsys.deleteLibrary` | You are asked once, every time | You are asked every time |

In `requireApprovalFor`, move, rename and delete count as `qsys.write`, the same as other writes. An "allow for this session" on `qsys.write` does not cover them: they ask every time. With `approvalMode: "agent"`, `approve: true` from the agent stands in for your answer. The power-user profile has no approval step except for deleting a library.

For copies, only the target library counts as written; the source library only has to pass the library allow/deny lists. See [Safety](guide:safety) for the policy profiles and approval modes.

## A worked example

You ask: "We don't use the CUSTOLD file any more. Check nothing uses it, then delete it from APPLIB."

1. [ibmi.objects.describe](tool:ibmi.objects.describe) confirms `APPLIB/CUSTOLD *FILE` exists and shows when it was last used.
2. [ibmi.objects.whereUsed](tool:ibmi.objects.whereUsed) with `direction: "usedBy"`, `library: "APPLIB"`, `object: "CUSTOLD"` returns no programs.
3. [ibmi.search.members](tool:ibmi.search.members) for `CUSTOLD` in the source files finds nothing either (it would catch dynamic SQL and CL that the cross-reference misses).
4. [ibmi.objects.copy](tool:ibmi.objects.copy) to a backup library with `data: true`, if you want a safety copy.
5. [ibmi.objects.delete](tool:ibmi.objects.delete) with `objectType: "*FILE"`. You are asked to approve; the reply shows `DLTF FILE(APPLIB/CUSTOLD)`.
