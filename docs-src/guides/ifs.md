---
title: Working with the IFS
summary: Browse, read, write, copy, move, delete, search and transfer IFS stream files, and what the server checks before each change.
---

The IFS tools let your agent work with stream files the way you would in a QShell or PASE session: list a directory, read a file, write one, copy files between your PC and the IBM i, and search. Every tool runs over the connection's SSH session as your IBM i user, so the system's own object authority applies on top of the checks described here.

## What you can ask for

| You ask | The agent calls |
| --- | --- |
| "What is in /home/DEVUSER/project?" | [ibmi.ifs.list](tool:ibmi.ifs.list) |
| "Show me Rules.mk." | [ibmi.ifs.read](tool:ibmi.ifs.read) |
| "What CCSID is orders.rpgle? Who owns it?" | [ibmi.ifs.stat](tool:ibmi.ifs.stat) |
| "Create a README in the project folder." | [ibmi.ifs.write](tool:ibmi.ifs.write) |
| "Make a build folder." | [ibmi.ifs.mkdir](tool:ibmi.ifs.mkdir) |
| "Copy qrpglesrc to qrpglesrc.bak." | [ibmi.ifs.copy](tool:ibmi.ifs.copy) |
| "Rename old-notes.txt to notes.txt." | [ibmi.ifs.move](tool:ibmi.ifs.move) |
| "Delete the build folder." | [ibmi.ifs.delete](tool:ibmi.ifs.delete) |
| "Upload this file from my PC." | [ibmi.ifs.upload](tool:ibmi.ifs.upload) |
| "Download the build log to my work folder." | [ibmi.ifs.download](tool:ibmi.ifs.download) |
| "Which files mention CUSTMAST?" | [ibmi.search.ifs](tool:ibmi.search.ifs) |
| "Find files with 'orders' in the name." | [ibmi.find.ifs](tool:ibmi.find.ifs) |
| "Remember /home/DEVUSER/project." | [ibmi.ifs.shortcuts.add](tool:ibmi.ifs.shortcuts.add) |

To put a whole local project on the system, see [Deploying a local project](guide:deploy).

## Browsing and reading

[ibmi.ifs.list](tool:ibmi.ifs.list) runs `ls -la` on a directory and returns each entry's `type` (`directory` or `streamfile`), `name`, `path` and `size`. Hidden files are included. Two things to know:

- A path that does not exist, or cannot be read, is an error (`Cannot list <path>: ...`), not an empty list.
- Given the path of a file, it returns that one file, with its own path.
- Symbolic links show as `streamfile`, with `-> target` in the name.

[ibmi.ifs.stat](tool:ibmi.ifs.stat) describes one object from `QSYS2.IFS_OBJECT_STATISTICS`: object type, CCSID, code page, owner, group, size and the created, accessed and changed dates. On a release without that service it falls back to `ls -ldL`, which has no CCSID, and says so in `warnings`.

[ibmi.ifs.read](tool:ibmi.ifs.read) returns a file's contents.

```json
{ "path": "/home/DEVUSER/project/Rules.mk" }
```

- Files up to 1 MiB are read by default. Raise `maxBytes` to read up to 16 MiB. A larger file is refused with its size in the error, never cut short; use [ibmi.ifs.download](tool:ibmi.ifs.download) for those.
- Text that is valid UTF-8 comes back as text. Anything else comes back as base64 in a JSON object with `path`, `size`, `encoding` and `content`.

## Encodings and CCSID

The IFS tools move bytes. They do not convert between EBCDIC and ASCII or UTF-8, in either direction.

- **Reading.** `ibmi.ifs.read` decides between text and base64 by looking at the bytes. A file stored in an EBCDIC CCSID such as 37 is not valid UTF-8, so it comes back as base64 even though it is text on the IBM i. Pass `encoding: "utf8"` if you want an error instead of base64; pass `encoding: "base64"` to always get base64.
- **Writing.** `ibmi.ifs.write` writes the text you give as UTF-8 bytes. It does not set the file's CCSID tag.
- **Uploading and downloading.** `ibmi.ifs.upload`, `ibmi.ifs.download` and the deploy tools copy the file byte for byte over SFTP.
- **Copying.** `ibmi.ifs.copy` runs `cp`, which keeps the bytes.

The CCSID tag a new file gets depends on how the SSH server on your system creates files. If an IBM i program, a compiler or CPYFRMSTMF has to read the file as text, check the tag:

```text
You:   What CCSID is /home/DEVUSER/project/qrpglesrc/orders.rpgle?
Agent: ibmi.ifs.stat { "path": "/home/DEVUSER/project/qrpglesrc/orders.rpgle" }
       ccsid 819
You:   Tag the whole project folder as UTF-8.
Agent: ibmi.deploy.setCcsid { "remotePath": "/home/DEVUSER/project", "ccsid": "1208" }
```

[ibmi.deploy.setCcsid](tool:ibmi.deploy.setCcsid) runs `setccsid -R`, which changes the tag on every file under the path. It does not rewrite the bytes, so only use it to correct a tag that does not match what is in the files. It needs the `setccsid` open-source package in `/QOpenSys/pkgs/bin`.

## Writing files and directories

[ibmi.ifs.write](tool:ibmi.ifs.write) creates a file or replaces all of it. There is no append and no warning before an existing file is overwritten. Missing parent directories are created.

[ibmi.ifs.mkdir](tool:ibmi.ifs.mkdir) runs `mkdir -p`, so parents are created and an existing directory is fine.

Both use the policy operation `ifs.write`, which is in the default `requireApprovalFor` list, so under the `guarded` profile you are asked first. A path under `/QSYS.LIB/` uses `qsys.write` instead, because it changes objects in a library.

## Uploading and downloading

[ibmi.ifs.upload](tool:ibmi.ifs.upload) copies one file from your PC to an IFS path, replacing a file that is there and creating missing directories. [ibmi.ifs.download](tool:ibmi.ifs.download) copies one IFS file to your PC, replacing a local file that is there. Neither has a size limit.

```json
{ "localPath": "~/work/project/qrpglesrc/orders.rpgle", "remotePath": "/home/DEVUSER/project/qrpglesrc/orders.rpgle" }
```

### Local path rules

Every tool that reads or writes a file on your PC (`ibmi.ifs.upload`, `ibmi.ifs.download` and the `ibmi.deploy.*` tools) checks the local path first:

1. A leading `~` is expanded to your home directory, the path is made absolute, and symbolic links are resolved for the part of the path that exists. A link that points outside the allowed roots is therefore refused.
2. These locations are always refused, even inside an allowed root: `.ssh`, `.aws`, `.gnupg`, `.azure`, `.kube`, `.docker`, `.netrc`, `.git-credentials`, `.pgpass`, `.npmrc`, `.pypirc`, `.config/gcloud` and `.config/gh` in your home directory; any file or folder named `credentials` (or `credentials.<something>`) under `~/.config`; the mcp-for-i config directory; on Windows `%APPDATA%` and everything in `%LOCALAPPDATA%` except its temp folder; on macOS `~/Library/Keychains`.
3. The path must then be inside an allowed root. The roots are, first match wins:
   - `MCP_FOR_I_ALLOWED_LOCAL_ROOTS`, a list separated by `;` on Windows and `:` elsewhere;
   - `allowedLocalRoots` in the global settings of `config.json`;
   - otherwise the server's working directory and your home directory. A working directory that is the root of a drive is skipped, so it does not allow the whole disk.

A refused path gives an error such as `Local path refused (read): ... is outside the allowed local roots`.

> **Note** `ibmi.ifs.download` changes nothing on the IBM i, so it is allowed under the `read-only` profile. It can overwrite a file on your PC, which is why MCP clients see it marked as destructive.

## Copy, move and delete

[ibmi.ifs.copy](tool:ibmi.ifs.copy) runs `cp` (or `cp -R` with `recursive: true`). [ibmi.ifs.move](tool:ibmi.ifs.move) runs `mv`. Both refuse a destination that already exists unless you pass `overwrite: true`; an existing directory then receives the copied or moved entry inside it. Neither lets the destination be the source or sit inside it.

[ibmi.ifs.delete](tool:ibmi.ifs.delete) runs `rm -f`, or `rm -rf` with `recursive: true`. A path that does not exist reports OK.

### The path guard

Before a delete, a move (both paths), a recursive copy (both paths) or any copy destination, the path is checked. For [ibmi.ifs.delete](tool:ibmi.ifs.delete) the check comes before the approval prompt, so you are never asked about a delete that would be refused. These are refused:

- an empty or relative path, or one with `..`, control characters or wildcards (`*`, `?`, `[`, `]`);
- `/` and any top-level directory, such as `/home` or `/tmp`;
- a user home directory such as `/home/DEVUSER` (a folder inside it, such as `/home/DEVUSER/project`, is fine);
- a library through the IFS, such as `/QSYS.LIB/MYLIB.LIB` (objects inside it are not refused by this rule);
- second-level directories under `/QOpenSys` and `/QIBM`, such as `/QOpenSys/pkgs`;
- `/QIBM/ProdData`, `/QOpenSys/QIBM/ProdData` and everything in the QSYS, QSYS2, QUSRSYS and QGPL libraries.

The source of a plain (non-recursive) copy is only read, so it just has to be absolute, without `..` or wildcards, and not `/`.

### Recursive deletes

A recursive delete needs two more things:

- a path at least three levels deep, such as `/home/DEVUSER/project`;
- `confirmPath` set to the same path. A trailing slash is ignored; anything else must match exactly.

```json
{ "path": "/home/DEVUSER/project/build", "recursive": true, "confirmPath": "/home/DEVUSER/project/build" }
```

> **Warning** There is no recycle bin. A deleted stream file is gone. Ask the agent to list the directory first if you are not sure what is in it.

## Approval and policy

The connection's policy decides whether a change runs, asks you first, or is refused. With the default `guarded` profile and the default `prompt` approval mode:

| Tool | Policy operation | Asks you first? |
| --- | --- | --- |
| `ibmi.ifs.write`, `ibmi.ifs.mkdir`, `ibmi.ifs.upload`, `ibmi.ifs.copy` | `ifs.write` | Yes |
| The same tools with a path under `/QSYS.LIB/` | `qsys.write` | Yes |
| `ibmi.ifs.move` | `ifs.write` and `ifs.delete` | Yes |
| `ibmi.ifs.delete` | `ifs.delete` | Yes, every time |
| `ibmi.deploy.uploadDirectory`, `uploadFiles`, `setCcsid`, `sync` | `deploy.sync` | Yes |
| `ibmi.ifs.list`, `read`, `stat`, `download`, `ibmi.search.ifs`, `ibmi.find.ifs`, `ibmi.deploy.compare`, shortcuts | none | No |

- When the prompt offers to remember your answer for the session, later calls with the same operation run without asking. A delete never offers that.
- In `agent` approval mode, there is no prompt: the agent must pass `approve: true`.
- In `host` approval mode, your MCP client approves routine calls. `ifs.delete` and `deploy.sync` are in the default `alwaysConfirm` list, so a delete, a move and every deploy tool still ask you.
- A read-only connection, or the `read-only` profile, refuses every tool in the table that has a policy operation. The rows with none keep working.
- `allowPaths` and `denyPaths` apply to every IFS tool, read-only ones included. For copy and move both paths are checked.

See [Safety](guide:safety) for the policy settings themselves.

## Searching contents versus finding by name

Two different tools, often confused:

- [ibmi.search.ifs](tool:ibmi.search.ifs) looks **inside** files. It runs `grep -inr -F` under the path: recursive, case-insensitive, and a literal match, so regular-expression characters are matched as themselves. It returns each matching file with its line numbers and text. Binary files are skipped.
- [ibmi.find.ifs](tool:ibmi.find.ifs) looks at **file names**. It runs `find -type f -iname '*term*'`: recursive, case-insensitive, files only. `*` and `?` in the term act as wildcards.

```text
You:   Which files under /home/DEVUSER/project call the CUSTMAST file?
Agent: ibmi.search.ifs { "path": "/home/DEVUSER/project", "term": "CUSTMAST" }

You:   Is there a copybook with "custmast" in its name?
Agent: ibmi.find.ifs { "path": "/home/DEVUSER/project", "term": "custmast" }
```

Both stop at `maxResults` matching lines or file names (default 2000, at most 20000). The output is cut on the IBM i, and the result has `truncated: true` when there was more. Both give up after `timeoutMs` (default 60000, at most 600000).

Both keep going past unreadable files and directories and return the messages in `warnings` (at most 50 lines), together with the command's `exitCode`. For `grep`, exit code 1 means nothing matched and 2 means something could not be read.

> **Tip** `grep` compares bytes, so text in files tagged with an EBCDIC CCSID may not match a search typed in ASCII. To search source members rather than stream files, use [ibmi.search.members](tool:ibmi.search.members).

## Shortcuts

Shortcuts are favourite IFS paths saved in the connection's settings in your local mcp-for-i config. They are a convenience for you and the agent; nothing is stored on the IBM i.

- [ibmi.ifs.shortcuts.add](tool:ibmi.ifs.shortcuts.add) saves a path exactly as given. It is not checked for existence. Saving the same text twice keeps one copy.
- [ibmi.ifs.shortcuts.list](tool:ibmi.ifs.shortcuts.list) returns the saved paths.
- [ibmi.ifs.shortcuts.delete](tool:ibmi.ifs.shortcuts.delete) removes a path, matched exactly (case and trailing slash count).

```text
You:   Remember /home/DEVUSER/project as a shortcut on DEV400.
Agent: ibmi.ifs.shortcuts.add { "connectionName": "DEV400", "path": "/home/DEVUSER/project" }
```

## Limits and timeouts

| Item | Limit |
| --- | --- |
| `ibmi.ifs.read` | 1 MiB by default, 16 MiB at most (`maxBytes`). Larger files are refused. |
| `ibmi.ifs.upload`, `ibmi.ifs.download` | No size limit. |
| `ibmi.search.ifs`, `ibmi.find.ifs` | `maxResults` matching lines or files: 2000 by default, 20000 at most. `timeoutMs`: 60000 by default, 600000 at most. At most 50 warning lines. |
| `ibmi.ifs.list` | The whole directory listing. |

Apart from search and find, none of these tools has a time limit of its own: each runs until its shell command or SFTP transfer finishes. A content search from a high-level directory such as `/home` can take a long time, so start from the narrowest directory you can. When a search or find runs out of time the call fails and tells you to use a narrower path.

Search and find need `grep` and `find` on the IBM i. The server looks for them in `/QOpenSys/pkgs/bin` first, then in `/usr/bin`, when it connects. If neither is there, the tool fails with a message saying which one must be installed.
