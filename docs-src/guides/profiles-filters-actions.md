---
title: Profiles, filters and actions
summary: Save library-list profiles and switch between them, keep named object filters, and run built-in or your own compile and build actions.
---

Three kinds of saved setup make repeated work quicker:

- **Profiles**: a named current library, library list and set of variables per connection, so you can switch between applications in one step.
- **Filters**: named selections of libraries, objects and members, so you and the agent can refer to "the order entry RPG source" by name.
- **Actions**: compile and build commands with variables, run against a member or an IFS file, with the compile errors returned in a form the agent can fix.

All three live in `config.json`. Saving or deleting them changes only that file, so it never asks for approval and works under a read-only policy. Using them on the system (activating a profile, running an action) follows the connection's policy.

## Library-list profiles

### What you can ask

| Ask | What the agent uses |
| --- | --- |
| "Save a profile 'orders' on DEV400: current library MYLIB, list MYLIB then APPLIB." | [ibmi.profiles.save](tool:ibmi.profiles.save) |
| "What profiles do I have on DEV400?" | [ibmi.profiles.list](tool:ibmi.profiles.list) |
| "Switch DEV400 to the orders profile." | [ibmi.profiles.activate](tool:ibmi.profiles.activate) |
| "Delete the billing profile." | [ibmi.profiles.delete](tool:ibmi.profiles.delete) |
| "Show me the library list I am working with now." | [ibmi.libl.get](tool:ibmi.libl.get) |

### What a profile holds

```json
{
  "name": "orders",
  "currentLibrary": "MYLIB",
  "libraryList": ["MYLIB", "APPLIB"],
  "customVariables": [{ "name": "BUILDLIB", "value": "MYLIB" }],
  "setLibraryListCommand": "APPLIB/SETORDLIBL"
}
```

| Field | Meaning |
| --- | --- |
| `name` | The profile name. Required. |
| `currentLibrary` | Current library while the profile is active. |
| `libraryList` | User part of the library list, first entry searched first. |
| `customVariables` | Values available to actions as `&NAME`. |
| `setLibraryListCommand` | Optional: one CL command your shop already uses to build the list (for example a program that runs `CHGLIBL`). |

### Activating a profile

Activating does three things:

1. Marks the profile as the connection's `currentProfile` in `config.json`.
2. Copies its current library, library list and variables into the connection's settings, so every later SQL statement, CL command and action uses them. The open session picks them up at once.
3. With `applyToJob: true`, puts the list into effect in the open job immediately (the persistent SQL job runs `CHGLIBL`). Libraries that do not exist are left out and named in a warning.

When the connection is opened later, the active profile's values are applied over the connection settings.

> **Note** Give every profile both a current library and a library list. A value the profile leaves out is not taken from the connection settings when the connection opens; the user profile's own default is used instead.

Activation changes the job, so it follows the policy as operation `qsys.write`: refused under `readOnlyMode` or the `read-only` profile, and under `guarded` your client asks you first. You can allow it until the server restarts.

### Profiles built by a command

Many shops set the library list with a command or program rather than a fixed list. Put that command in `setLibraryListCommand` and ask:

```text
Run the orders profile's library list command on DEV400 and save the result into the profile.
```

The agent calls [ibmi.libl.runProfileCommand](tool:ibmi.libl.runProfileCommand) with `saveToProfile: true`. It runs the command in the SQL job, reads the resulting list back from `QSYS2.LIBRARY_LIST_INFO`, stores it as the connection's library list and, with `saveToProfile`, in the profile too. The command must be a single CL command without prompting. It is checked as `cl.run` and `qsys.write`, so under `guarded` you are asked.

## Object filters

A filter is a named selection that is stored on the connection:

```json
{
  "name": "orders-rpg",
  "library": "MYLIB",
  "object": "QRPGLESRC",
  "types": ["*FILE"],
  "member": "ORD*",
  "memberType": "RPGLE",
  "filterType": "simple"
}
```

| Ask | What the agent uses |
| --- | --- |
| "Save a filter 'orders-rpg' for the RPGLE members starting with ORD in MYLIB/QRPGLESRC." | [ibmi.filters.save](tool:ibmi.filters.save) |
| "What filters do I have?" | [ibmi.filters.list](tool:ibmi.filters.list) |
| "Use my orders-rpg filter and list the members." | [ibmi.filters.list](tool:ibmi.filters.list), then [ibmi.qsys.members.list](tool:ibmi.qsys.members.list) |
| "Delete the orders-rpg filter." | [ibmi.filters.delete](tool:ibmi.filters.delete) |

Filters are stored for clients: the server does not apply them itself. The agent reads a filter and passes its library, file and member pattern to the listing tools. `protected` and `filterType` are stored as given; the `protected` flag does not stop any write.

## Actions

An action is a command with `&` variables that runs against a target: a source member or an IFS stream file. Compiling is the main use.

### What you can ask

| Ask | What the agent uses |
| --- | --- |
| "Which actions can compile an RPGLE member?" | [ibmi.actions.list](tool:ibmi.actions.list) |
| "Compile MYLIB/QRPGLESRC/ORDERS and show me the errors." | [ibmi.actions.run](tool:ibmi.actions.run) |
| "Fix the errors and compile again." | [ibmi.qsys.members.write](tool:ibmi.qsys.members.write), then [ibmi.actions.run](tool:ibmi.actions.run) |
| "Save an action that compiles RPGLE into APPLIB with debug view *ALL." | [ibmi.actions.save](tool:ibmi.actions.save) |
| "Delete my APPLIB compile action." | [ibmi.actions.delete](tool:ibmi.actions.delete) |

### Built-in actions

The server comes with actions for the common compile commands:

- **Members**: `CRTBNDRPG`, `CRTRPGMOD`, `CRTSQLRPGI` (program and module), `CRTBNDCBL`, `CRTSQLCBLI`, `CRTBNDC`, `CRTBNDCL`, `CRTCLMOD`, `CRTCMD`, `CRTPF`, `CRTLF`, `CRTPRTF`, `CRTDSPF` and `RUNSQLSTM`.
- **Stream files**: the same compilers with `SRCSTMF`, `RUNSQLSTM` on a `.sql` file, `CRTSRVPGM`, and builds with `gmake`, TOBi (`makei`) or Source Orbit.

Each is tied to member types or file extensions (`RPGLE`, `SQLRPGLE`, `CLLE` and so on), and the compile commands use `OPTION(*EVENTF)` so errors come back in detail. `ibmi.actions.list` shows them all with their exact commands.

### Variables

| Variable | Member target | Stream file target |
| --- | --- | --- |
| `&OPENLIB`, `&OPENSPF`, `&OPENMBR` | library, source file, member | not set |
| `&NAME`, `&EXT` | member name, member type | file name without extension, extension |
| `&FULLPATH` | `/QSYS.LIB/...` path of the member | full IFS path |
| `&BASENAME` | member and type, for example `ORDERS.RPGLE` | file name |
| `&RELATIVEPATH`, `&FILEDIR`, `&PARENT` | not set | path relative to the working folder, folder, parent folder name |
| `&SRCLIB`, `&SRCPF`, `&SRCFILE` | library, source file, `LIB/FILE` | current library, `QTMPSRC`, `CURLIB/QTMPSRC` |
| `&CURLIB`, `&BUILDLIB` | current library of the connection | same |
| `&LIBLS` | the library list, space-separated | same |
| `&USERNAME`, `&HOST`, `&HOME`, `&WORKDIR` | user, host, home directory | same |
| `&<your variable>` | each custom variable of the connection or active profile | same |

Most variables also have a lower-case form ending in `L` (for example `&OPENMBRL`, `&NAMEL`, `&EXTL`). If a command still contains a variable the target cannot fill (for example `&OPENMBR` on a stream file), the action is refused before it runs.

### Environments

| `environment` | How the command runs |
| --- | --- |
| `ile` | Each line as a CL command, through `system` in a QShell job that first sets the connection's library list and current library. |
| `qsh` | As QShell text, after the same library-list setup. |
| `pase` | As a PASE shell command, with the variables also set as environment variables. |

### Worked example: your own compile action

Your shop compiles order entry programs into `APPLIB` with debug view `*ALL`. Save an action for it:

```text
Save an action called "Compile RPGLE into APPLIB" for RPGLE members that runs
CRTBNDRPG PGM(APPLIB/&OPENMBR) SRCFILE(&OPENLIB/&OPENSPF) SRCMBR(&OPENMBR) OPTION(*EVENTF) DBGVIEW(*ALL)
```

The agent calls [ibmi.actions.save](tool:ibmi.actions.save):

```json
{
  "action": {
    "name": "Compile RPGLE into APPLIB",
    "type": "member",
    "environment": "ile",
    "extensions": ["RPGLE"],
    "command": "CRTBNDRPG PGM(APPLIB/&OPENMBR) SRCFILE(&OPENLIB/&OPENSPF) SRCMBR(&OPENMBR) OPTION(*EVENTF) DBGVIEW(*ALL)"
  }
}
```

Then run it:

```text
Compile MYLIB/QRPGLESRC/ORDERS with "Compile RPGLE into APPLIB".
```

```json
{
  "actionName": "Compile RPGLE into APPLIB",
  "targetType": "member",
  "targetPath": "MYLIB/QRPGLESRC/ORDERS"
}
```

What happens:

1. The policy is checked. Under `guarded` your client asks you to confirm the run, showing the connection and the command.
2. The variables are filled in: `CRTBNDRPG PGM(APPLIB/ORDERS) SRCFILE(MYLIB/QRPGLESRC) SRCMBR(ORDERS) OPTION(*EVENTF) DBGVIEW(*ALL)`. The expanded command is checked against `denyCommands` and `allowCommands`.
3. The command runs with the connection's library list.
4. Because of `OPTION(*EVENTF)`, the compiler's EVFEVENT member is read from `APPLIB/EVFEVENT(ORDERS)`, and the errors come back grouped by source file, with line, column, severity, message id and text.

A failed compile returns an error result whose text names the first error, for example `Action "Compile RPGLE into APPLIB" failed (1 error(s); first: RNF7030 line 42: ...)`, plus the full list. The agent can read the lines, fix the member and run the action again. Ask for `includeListing: true` to get the compile listing too.

### Things to know

- A saved action wins over a built-in action of the same name: `ibmi.actions.run` looks at your saved actions first.
- Custom actions are global: every connection sees them.
- An action's `type` must match the target. Local-file actions (`targetType: "file"`) are not supported.
- `deployFirst` uploads a local folder to `remoteWorkspace` with `ibmi.deploy.sync` before running, which has its own approval. `postDownload` copies listed outputs back to your PC.
- Actions that run `qsh` or `pase` commands, or CL that starts a shell, are confirmed every time under `guarded`, and refused when the policy has an `allowCommands` list.
- `runOnProtected` is stored with the action, but the server does not check it.
