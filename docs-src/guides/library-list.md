---
title: The library list
summary: How a connection holds its library list and current library, how they reach the SQL job, and how to change, check and tidy them.
---

Unqualified names in SQL and CL, `*LIBL` lookups in compiles and `*CURLIB` defaults in create commands all depend on the library list. Your agent can show it, change it, check it and tidy it.

| You ask | The agent calls |
|---|---|
| "What is my library list?" | [ibmi.libl.get](tool:ibmi.libl.get) |
| "Set my library list to MYLIB, APPLIB, QGPL." | [ibmi.libl.set](tool:ibmi.libl.set) |
| "Add APPLIB to my library list." | [ibmi.libl.add](tool:ibmi.libl.add) |
| "Take OLDLIB off." | [ibmi.libl.remove](tool:ibmi.libl.remove) |
| "Make MYLIB my current library." | [ibmi.libl.setCurrent](tool:ibmi.libl.setCurrent) |
| "Put APPLIB first." | [ibmi.libl.move](tool:ibmi.libl.move) |
| "Do these libraries exist?" | [ibmi.libl.validate](tool:ibmi.libl.validate) |
| "Clean deleted libraries out of my list." | [ibmi.libl.prune](tool:ibmi.libl.prune) |
| "Set up my library list the way our DEV profile does." | [ibmi.libl.runProfileCommand](tool:ibmi.libl.runProfileCommand) |

## Where the library list lives

Each saved connection has two settings: `libraryList` (the user part of the list, in order) and `currentLibrary`. They are stored with the connection on your PC, not on the IBM i. The `ibmi.libl.*` tools change these settings.

When no list is stored, the session uses the user's default list, read when it connects: the user libraries and current library of a QShell job started by that user. Libraries in that list that do not exist are dropped.

The settings are what the server puts in effect for every SQL and CL call:

- **Persistent SQL job (Mapepire).** Before the first statement the server runs one `CHGLIBL LIBL(...) CURLIB(...)` in the connection's job (`CHGCURLIB` alone when the list is empty, so an empty setting does not wipe the job's list). It runs it again only when the setting changes. So a change you make with a CL command, such as `ADDLIBLE` through [ibmi.cl.run](tool:ibmi.cl.run), stays in effect until the setting next changes.
- **QZDFMDB2 fallback.** Each call is a new job, so the `CHGLIBL` is run at the start of every SQL batch, in the same job. A library list change made with CL lasts only for that call.
- **QShell.** `ibmi.cl.run` with `environment: "qsh"` sets the list with the `liblist` builtin first.

If a library in the setting does not exist, `CHGLIBL` fails as a whole. The server then applies the list without the missing libraries and keeps going; [ibmi.session.status](tool:ibmi.session.status) shows the reason in `sqlJob.libraryListWarning`. Names that are not valid library names are ignored the same way.

> **Note** SQL jobs you open yourself with [ibmi.sql.jobs.open](tool:ibmi.sql.jobs.open) do not use the connection's library list: they use the `libraries` you give them. See [Running SQL](guide:sql).

### `applyToJob`

Every tool that changes the list has `applyToJob`. Without it the setting is stored and the next SQL or CL call applies it. With `applyToJob: true` the list is applied now, and the answer reports libraries that were left out because they do not exist. Use it when you want to know at once that the list is good.

## Approval and policy

`ibmi.libl.get` and `ibmi.libl.validate` only read and never ask. The tools that change the list are the `qsys.write` operation:

- Refused on a read-only connection (`readOnlyMode`) and under the `read-only` policy.
- Every library named (`library`, `libraryList`, `currentLibrary`) is held to the connection's `allowLibraries` and `denyLibraries`.
- Under `guarded` with approval mode `prompt` (the default), you are asked before the change and can allow it for the rest of the session. With approval mode `agent` the agent passes `approve: true`. With approval mode `host` the change runs without asking, because it changes only the session's settings, unless `alwaysConfirm` lists `qsys.write`.
- `ibmi.libl.runProfileCommand` also runs a CL command, so it is checked as `cl.run` too.

## Reading the list

```json
{ "connectionName": "DEV400" }
```

[ibmi.libl.get](tool:ibmi.libl.get) answers:

```json
{ "currentLibrary": "MYLIB", "libraryList": ["MYLIB", "APPLIB", "QGPL", "QTEMP"] }
```

It shows the stored setting, or the session's list when none is stored. It does not ask the job, so a change made with a CL command since then is not shown. To see the job's real list, query it: `SELECT * FROM QSYS2.LIBRARY_LIST_INFO` with [ibmi.sql.query](tool:ibmi.sql.query).

## Setting the whole list

[ibmi.libl.set](tool:ibmi.libl.set) replaces the list, the current library, or both. Only what you pass changes.

```json
{
  "libraryList": ["MYLIB", "APPLIB", "QGPL"],
  "currentLibrary": "MYLIB",
  "applyToJob": true,
  "connectionName": "DEV400"
}
```

The answer is `OK`, or `OK. Warning: ...` naming libraries that were left out.

## Adding and removing one library

[ibmi.libl.add](tool:ibmi.libl.add) appends a library to the end of the stored list; a library already there is not added twice.

```json
{ "library": "APPLIB", "connectionName": "DEV400" }
```

[ibmi.libl.remove](tool:ibmi.libl.remove) takes one out. The current library is not changed.

When the connection has no stored library list, both start from the user part of the list the job really has (read from `QSYS2.LIBRARY_LIST_INFO`), so adding or removing one library keeps the rest of the job's list. The result is then stored as the connection's list.

```json
{ "library": "OLDLIB", "connectionName": "DEV400" }
```

> **Warning** `add` and `remove` start from the list stored in the connection's settings. If none has been stored yet (the session is using the user's own list), `add` makes a list of just that one library. Store the full list once with `ibmi.libl.set` (or activate a profile) before adding and removing.

To put a library somewhere other than the end, add it and then move it.

## Setting the current library

[ibmi.libl.setCurrent](tool:ibmi.libl.setCurrent) stores a new current library. Create commands that default to `*CURLIB` put their objects there.

```json
{ "library": "MYLIB", "applyToJob": true, "connectionName": "DEV400" }
```

## Moving a library

[ibmi.libl.move](tool:ibmi.libl.move) changes a library's place in the list. Give either `position` (1-based) or `direction` (`up`, `down`, `top`, `bottom`), with `steps` for `up` and `down` (default 1). A position past the end puts it last.

You ask: "Move APPLIB above MYLIB."

```json
{ "library": "APPLIB", "direction": "up", "connectionName": "DEV400" }
```

```json
{ "library": "APPLIB", "from": 2, "to": 1, "libraryList": ["APPLIB", "MYLIB", "QGPL"] }
```

## Checking and tidying

[ibmi.libl.validate](tool:ibmi.libl.validate) checks any list of names, for example one you are about to set. Each is checked for valid form and looked up in `QSYS2.SYSSCHEMAS`. Nothing changes.

```json
{ "libraryList": ["MYLIB", "APPLIB", "OLDLIB"], "connectionName": "DEV400" }
```

```json
{ "badLibraries": ["OLDLIB"] }
```

[ibmi.libl.prune](tool:ibmi.libl.prune) works on the connection's own list. It looks up every library, and the current library, with `QSYS2.OBJECT_STATISTICS` and removes those that are not found, along with names that are not valid library names. A missing current library is reported, not changed: set a new one with `ibmi.libl.setCurrent`.

Try it first with `dryRun: true`, which changes nothing and does not ask for approval:

```json
{ "dryRun": true, "connectionName": "DEV400" }
```

```json
{
  "dryRun": true,
  "removed": ["OLDLIB"],
  "libraryList": ["MYLIB", "OLDLIB", "APPLIB"],
  "wouldBecome": ["MYLIB", "APPLIB"],
  "currentLibrary": "MYLIB"
}
```

Then run it again without `dryRun` to store the result. Approval is asked only when something is about to be removed.

## Using a profile's library list command

Many sites set up a developer's library list with a command of their own, for example an environment-selection program. A library-list profile can hold that command as `setLibraryListCommand` (see [Profiles](guide:profiles-filters-actions); it is set with [ibmi.profiles.save](tool:ibmi.profiles.save)).

[ibmi.libl.runProfileCommand](tool:ibmi.libl.runProfileCommand) runs that command and keeps what it produces:

1. It takes the command of the profile you name, or of the active profile.
2. It runs it as `CALL QSYS2.QCMDEXC('...')` in the connection's SQL job, then reads the job's user libraries and current library from `QSYS2.LIBRARY_LIST_INFO` in the same job.
3. It stores them as the connection's `libraryList` and `currentLibrary`. With `saveToProfile: true` it also stores them in the profile, so activating the profile later gives the same list without running the command.

```json
{ "profileName": "DEV", "saveToProfile": true, "applyToJob": true, "connectionName": "DEV400" }
```

```json
{
  "profile": "DEV",
  "command": "APPLIB/SETENV ENV(DEV)",
  "libraryList": ["MYLIB", "APPLIB", "QGPL"],
  "currentLibrary": "MYLIB",
  "savedToProfile": true
}
```

The command must be a single CL command, with no `?` prompting and no line breaks. It is held to `denyCommands` and `allowCommands` like any CL command, and under the guarded policy you can be asked both to run it and to store the result. If the command runs but no library list can be read back, the call fails and nothing is stored.

## Library lists and profiles

A profile bundles a library list, a current library and other settings under a name. Activating a profile ([ibmi.profiles.activate](tool:ibmi.profiles.activate)) copies its list into the connection's settings, after which the SQL job applies it like any other change. Use profiles for lists you switch between often, and the `ibmi.libl.*` tools for small changes in a session. See [Profiles](guide:profiles-filters-actions).
