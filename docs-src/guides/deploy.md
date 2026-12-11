---
title: Deploying a local project
summary: Get a project folder from your PC onto the IFS, keep it in step as you work, and know exactly what is uploaded, skipped or deleted.
---

When your source lives in a git checkout on your PC and builds on the IBM i, the deploy tools copy the project into an IFS directory. You can see what differs before anything moves, push only what changed, and tag the files with the right CCSID afterwards.

## What you can ask for

| You ask | The agent calls |
| --- | --- |
| "What is different between my project and /home/DEVUSER/project?" | [ibmi.deploy.compare](tool:ibmi.deploy.compare) |
| "Show me what a deploy would upload, but don't do it." | [ibmi.deploy.sync](tool:ibmi.deploy.sync) with `dryRun: true` |
| "Push the files I changed." | [ibmi.deploy.sync](tool:ibmi.deploy.sync) with `method: "changed"` or `"gitChanged"` |
| "Upload just these three files, keeping their folders." | [ibmi.deploy.sync](tool:ibmi.deploy.sync) with `method: "selection"` |
| "Copy my whole project folder up." | [ibmi.deploy.uploadDirectory](tool:ibmi.deploy.uploadDirectory) |
| "Put these files in /home/DEVUSER/project/qrpglesrc." | [ibmi.deploy.uploadFiles](tool:ibmi.deploy.uploadFiles) |
| "Tag the project as UTF-8." | [ibmi.deploy.setCcsid](tool:ibmi.deploy.setCcsid) |

For single files and general IFS work, see [Working with the IFS](guide:ifs).

## The tools at a glance

| Tool | Compares first | Keeps folders | Skips dot files | Can delete remote files | Reports per file |
| --- | --- | --- | --- | --- | --- |
| `ibmi.deploy.compare` | Yes (it only compares) | n/a | Only `.git`, `.svn`, `.hg` | No | Yes |
| `ibmi.deploy.sync` | Depends on method | Yes | Only `.git`, `.svn`, `.hg` | With `deleteExtraRemote` | Yes |
| `ibmi.deploy.uploadDirectory` | No | Yes | Yes | No | Only the files that failed |
| `ibmi.deploy.uploadFiles` | No | No, file names only | n/a | No | No, returns `OK` |
| `ibmi.deploy.setCcsid` | n/a | n/a | n/a | No | No, returns `OK` |

All of them copy files byte for byte over SFTP. None converts between ASCII, UTF-8 and EBCDIC.

## Comparing first

[ibmi.deploy.compare](tool:ibmi.deploy.compare) lists every file under the local folder and the remote directory, matches them by relative path, and sorts them into:

- `onlyLocal`: on your PC, not on the IBM i;
- `onlyRemote`: on the IBM i, not on your PC;
- `identical`;
- `changed`: present on both sides but different;
- `unresolved`: present on both sides, but the server could not tell.

It changes nothing, needs no approval, and works under the `read-only` profile. A remote directory that does not exist yet counts as empty, so on a first deploy everything is `onlyLocal`.

## How changes are detected

The `method` argument decides. It is shared by `ibmi.deploy.compare` (`all` and `changed` only) and `ibmi.deploy.sync` (all four).

### all: by size

The default. The remote side is listed with `find` and each file's size read with `stat`. Files of equal size are identical; different sizes are `changed` with reason `size_mismatch`. If the IBM i has no `stat` command, sizes are unknown and those files are `unresolved` with reason `unknown_size`.

An edit that keeps the file the same length is not seen. This method is fast but coarse.

### changed: by content

Every file present on both sides is hashed with SHA-256: on your PC by the server itself, on the IBM i with `sha256sum` (or `openssl dgst -sha256` if there is no `sha256sum`), in batches of up to 200 files per command. Equal hashes are identical; different hashes are `changed` with reason `content_mismatch`. A remote file that could not be hashed is `unresolved` with reason `hash_unavailable`.

If the IBM i has neither `sha256sum` nor `openssl`, the call fails and tells you to use `all`.

### gitChanged: by git status

Only for `ibmi.deploy.sync`. The server runs `git status --porcelain -z --untracked-files=all` in `localPath` on your PC (git must be installed and `localPath` must be inside a work tree). Every staged, unstaged or untracked file under `localPath` that still exists is uploaded. Files git reports as deleted are listed in `planned.gitDeleted` and are never removed from the IBM i.

Nothing on the IBM i is compared. "Changed" means changed since your last commit, not "different from the IBM i". A file you committed before deploying it is no longer in the list.

### selection: an explicit list

Only for `ibmi.deploy.sync`. You give `files`, paths relative to `localPath`. Absolute paths, drive letters, `..`, and anything that resolves outside `localPath` are refused. Each refused or missing file is reported in `errors`; the others still upload.

## What sync uploads and what it skips

[ibmi.deploy.sync](tool:ibmi.deploy.sync) turns the method into a plan:

| Method | Uploaded | Listed as skipped |
| --- | --- | --- |
| `all` | `onlyLocal` files | `changed` (as `skippedChanged`) and `unresolved` files |
| `all` with `overwrite: true` | `onlyLocal`, `changed` and `unresolved` files | nothing |
| `changed` | `onlyLocal`, `changed` and `unresolved` files | nothing |
| `gitChanged` | changed and untracked files under `localPath` | deleted files (as `gitDeleted`) |
| `selection` | the listed files | nothing; bad entries go to `errors` |

Each file goes to the same relative path under `remotePath`. The server runs `mkdir -p` for each remote directory before the first file in it, then copies the file, replacing what is there.

With `deleteExtraRemote: true` (methods `all` and `changed` only), every `onlyRemote` file is removed with `rm -f`. Directories are left in place, even if they end up empty.

The result has `planned` (what it meant to do), `applied` (what it did), `errors`, and a `summary` with `planned`, `uploaded`, `unchanged`, `skipped`, `deleted` and `failed` counts. A failed file does not stop the others. If any failed, the call returns an error that still carries the full result, so you can see what did go up.

Version-control folders (`.git`, `.svn`, `.hg`) are skipped on both sides, at any depth: they are never uploaded, never compared, and never deleted as remote extras. The same holds for `ibmi.deploy.compare`.

> **Warning** Methods `all` and `changed` look at every other file under `localPath`, including dot files and anything such as `node_modules` or build output that happens to be there. Point `localPath` at the folder that holds the source (for example `~/work/project/src`), or use `gitChanged` or `selection`. Be especially careful with `deleteExtraRemote`: anything on the IBM i that is not in the local folder, such as build output written there, is deleted.

### uploadDirectory and uploadFiles

[ibmi.deploy.uploadDirectory](tool:ibmi.deploy.uploadDirectory) copies the whole folder, five files at a time, without comparing. It skips every file and folder whose name starts with a dot, so `.git`, `.vscode` and `.env` stay on your PC. When every file went up it returns `OK`. When any file failed, the call returns an error with `uploaded` (how many files went up) and `failed` (each failed file's `path` and `message`).

[ibmi.deploy.uploadFiles](tool:ibmi.deploy.uploadFiles) puts each file you list directly in `remoteDirectory`, using only its file name. Two files with the same name from different folders overwrite each other. The first failure stops the call. Use `ibmi.deploy.sync` with `method: "selection"` when folders matter.

## Approval and safety

- Every deploy tool except `ibmi.deploy.compare` uses the policy operation `deploy.sync`. Under the default `guarded` profile you are asked before it runs, every time: `deploy.sync` is one of the operations that "allow for this session" does not cover (see [Safety](guide:safety)).
- `ibmi.deploy.sync` with `dryRun: true` changes nothing, so it does not ask and is not refused on a read-only connection or under the `read-only` profile.
- In `host` approval mode, `deploy.sync` is in the default `alwaysConfirm` list, so every deploy asks you.
- `remotePath` and `remoteDirectory` are checked against the connection's `allowPaths` and `denyPaths`.
- `localPath` and every path in `localFiles` must be inside the allowed local roots and outside protected locations such as `~/.ssh`. See [local path rules](guide:ifs).
- For `ibmi.deploy.sync` and `ibmi.deploy.compare`, a symbolic link inside `localPath` is followed only when it leads to a file inside that folder. A link that leads outside it, and a linked folder, are left out.
- `ibmi.deploy.uploadDirectory` checks only the folder you name against the local roots and reads the files in it as they are found. Keep links to other locations out of folders you upload with it.

## Worked example: from a git checkout to /home/DEVUSER/project

You have a checkout at `~/work/project` with RPG source in `qrpglesrc`, SQL in `qsqlsrc` and a `Rules.mk`. You want it in `/home/DEVUSER/project` on `DEV400`, tagged as UTF-8.

### 1. Look before you copy

```text
You:   Compare ~/work/project with /home/DEVUSER/project on DEV400.
Agent: ibmi.deploy.compare
```

```json
{ "localPath": "~/work/project", "remotePath": "/home/DEVUSER/project", "connectionName": "DEV400" }
```

The directory does not exist yet, so every file is in `onlyLocal`. The files under `.git` are not listed.

### 2. First upload

For the first copy of a checkout, `ibmi.deploy.uploadDirectory` is the simplest choice. It leaves `.git` and every other dot file behind.

```text
You:   Upload the project to /home/DEVUSER/project.
Agent: ibmi.deploy.uploadDirectory
       (you are asked to approve deploy.sync)
```

```json
{ "localPath": "~/work/project", "remotePath": "/home/DEVUSER/project", "connectionName": "DEV400" }
```

### 3. Set the CCSID

```text
You:   Tag everything in /home/DEVUSER/project as UTF-8, then check orders.rpgle.
Agent: ibmi.deploy.setCcsid { "remotePath": "/home/DEVUSER/project", "ccsid": "1208" }
       ibmi.ifs.stat { "path": "/home/DEVUSER/project/qrpglesrc/orders.rpgle" }
```

`setccsid -R` changes the tag on every file under the directory. New files you upload later get whatever tag the SSH server gives new files, so run it again after deploys that add files.

### 4. Day to day: push what you changed

You edit `qrpglesrc/orders.rpgle` and add `qrpglesrc/invoice.rpgle`, and have not committed yet.

```text
You:   Push my uncommitted changes. Show me the plan first.
Agent: ibmi.deploy.sync
```

```json
{ "localPath": "~/work/project", "remotePath": "/home/DEVUSER/project", "method": "gitChanged", "dryRun": true, "connectionName": "DEV400" }
```

```json
{
  "ok": true,
  "mode": { "method": "gitChanged", "overwrite": false, "deleteExtraRemote": false, "dryRun": true },
  "comparison": null,
  "planned": { "upload": ["qrpglesrc/invoice.rpgle", "qrpglesrc/orders.rpgle"], "delete": [], "skippedChanged": [], "unresolved": [], "gitDeleted": [] },
  "applied": { "uploaded": [], "deleted": [] },
  "summary": { "planned": 2, "uploaded": 0, "unchanged": 0, "skipped": 0, "deleted": 0, "failed": 0 },
  "errors": []
}
```

The plan looks right, so the agent runs the same call without `dryRun`. `applied.uploaded` then lists both files.

### 5. After a pull or a branch switch

`git pull` brings in commits, so `gitChanged` sees nothing. Compare by content instead, from the source folders only so that nothing else in the checkout is involved:

```json
{ "localPath": "~/work/project/qrpglesrc", "remotePath": "/home/DEVUSER/project/qrpglesrc", "method": "changed", "dryRun": true }
```

Then run it without `dryRun`. Add `deleteExtraRemote: true` only if you want files that were removed in git to disappear from the IBM i as well, and you are sure nothing else writes to that directory.

## Deploys started by actions

An action with `deployFirst` set, run through `ibmi.actions.run` with `localWorkspace` and `remoteWorkspace`, calls `ibmi.deploy.sync` before its command with method `all` and `overwrite: true`. That uploads missing files and files whose size changed, and it is subject to the same `deploy.sync` approval. If the deploy fails, the action's command is not run.

## Limits

- No deploy tool has a time limit of its own; each runs until the transfer finishes. Large trees take as long as SFTP needs.
- `ibmi.deploy.sync` uploads one file at a time; `ibmi.deploy.uploadDirectory` uploads five at a time.
- Method `changed` hashes every shared file on both sides on each call, which reads every byte. On a large tree, narrow `localPath` and `remotePath` to the folders you work in.
- File names containing line breaks are not hashed remotely and show as `unresolved`.
