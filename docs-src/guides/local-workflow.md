---
title: Working on source in a local folder
summary: Download a library's source members to a folder on your computer, edit them there with any tool, and upload only what you changed, with conflicts caught.
---

Sometimes it is easier to work on many members at once in a folder on your own computer: edit them in your editor, run local tools over them, keep them in Git, or let the agent make a large change across files. Two tools support that round trip:

- [ibmi.members.downloadAll](tool:ibmi.members.downloadAll) copies members from the IBM i into a folder tree.
- [ibmi.members.uploadChanged](tool:ibmi.members.uploadChanged) sends back only the members you changed, and refuses to overwrite a member someone changed on the IBM i in the meantime.

## The folder layout

Members are written as `LIBRARY/SOURCEFILE/MEMBER.ext` under the folder you choose. The extension is the member's source type in lower case, or `mbr` when the type is blank:

```text
~/work/mylib/
  .mcp-for-i-members.json
  MYLIB/
    QRPGLESRC/
      ORDERS.sqlrpgle
      ORDPRT.rpgle
    QCLSRC/
      ORDJOB.clle
```

The file `.mcp-for-i-members.json` is the manifest. For each member it records the source type, text, `version`, `sha256` and last change time as they were when the member was downloaded. The upload uses it to tell what changed where. Keep it with the files.

The folder must be inside the allowed local roots of the server (the `allowedLocalRoots` setting or the `MCP_FOR_I_ALLOWED_LOCAL_ROOTS` environment variable). A path outside them is refused.

## Downloading

"Download all the source in MYLIB to ~/work/mylib."

```json
{ "localPath": "~/work/mylib", "library": "MYLIB" }
```

Without `sourceFile` or `sourceFiles`, every source file in the library is downloaded. To narrow it:

| Option | Effect |
| --- | --- |
| `sourceFile` | One source file. |
| `sourceFiles` | Several source files. |
| `memberPrefix` | Only members whose name starts with this text. |
| `sourceTypes` | Only these source types, for example `["RPGLE", "SQLRPGLE"]`. |
| `maxMembers` | Cap across all files. Default 500, maximum 5,000. The reply says `truncated` when hit. |

Each member is read fresh from the system (not from the cache), the same way as [ibmi.qsys.members.read](tool:ibmi.qsys.members.read): LF line endings, trailing blanks removed, no sequence numbers or dates.

Running the download again is safe:

- A local file that already holds the same text as the member is left alone (`unchanged`).
- A local file you edited since the last download is **kept**, and listed in `skipped` with the reason. So is a file that exists but is not in the manifest.
- `overwrite: true` replaces those files with the IBM i version.

The download only writes on your computer. It changes nothing on the IBM i, so it works on a read-only connection too.

## Editing

Edit the files however you like. Line endings do not matter: CRLF and LF are treated the same. Some things to keep in mind:

- Each line must fit the source file's record length. Longer lines are cut when uploaded.
- A new file in the right place (`MYLIB/QRPGLESRC/ORDHIST.rpgle`) becomes a new member on upload, with the extension as its source type.
- Deleting a local file does nothing on the IBM i. Use [ibmi.qsys.members.delete](tool:ibmi.qsys.members.delete) for that.
- Folder and file names must be valid IBM i names; anything else is skipped with a reason.

## Uploading what changed

First ask for a dry run: "What would be uploaded from ~/work/mylib? Don't write anything yet."

```json
{ "localPath": "~/work/mylib", "dryRun": true }
```

Then upload: "Upload my changes."

```json
{ "localPath": "~/work/mylib" }
```

`library`, `sourceFile` and `members` limit the upload to part of the tree. `maxMembers` (default 500) caps one run.

## How changes are detected

For every file in the tree, the upload decides in this order:

1. **Unchanged locally.** The file's text hash equals the hash in the manifest. Skipped, without contacting the IBM i.
2. **Member does not exist on the IBM i.** Created with `ADDPFM`, using the source type from the manifest or the file extension, then uploaded. With `createMissing: false` it is skipped instead.
3. **Member not changed on the IBM i.** Its last change time is still the one in the manifest. Uploaded.
4. **Member changed on the IBM i.** Its text is read and compared:
   - same text as your file: nothing to do, recorded as `alreadyInSync`;
   - different text: a **conflict**. Not uploaded.
5. **Member exists but is not in the manifest**, and its text differs from your file: also a conflict.

Each upload works like [ibmi.qsys.members.write](tool:ibmi.qsys.members.write): with source dates on (the default), lines you did not change keep their dates and changed lines get today's date. After each upload the member is read back and its new version goes into the manifest, so the next run sees it as unchanged.

The reply lists `planned`, `uploaded`, `conflicts`, `skipped`, `failed`, `unchanged` and `alreadyInSync`, with a `summary` of counts. When there is any conflict or failure, the reply is an error, but everything else in the run was still done and is listed.

## Handling conflicts

A conflict means someone (or something) changed the member on the IBM i after you downloaded it. You have three ways out:

- **Look first.** Compare your file with the member: [ibmi.compare.text](tool:ibmi.compare.text) with a `local` side and a `member` side shows exactly what differs.
- **Take theirs and redo your change.** Download that member again with `overwrite: true`, then reapply your edit. The download has no single-member option: narrow it with `sourceFile` and `memberPrefix`, and remember that `overwrite` replaces every edited file the download covers.
- **Keep yours.** Upload again with `force: true`. This overwrites their change.

```json
{ "localPath": "~/work/mylib", "members": ["ORDPRT"], "force": true }
```

> **Warning** `force: true` overwrites changes made on the IBM i since your download. Use `members` to limit it to the members you have checked.

## Approval and policy

- `dryRun` needs no approval and writes nothing.
- A real upload is refused in read-only mode and under the read-only policy. Under the default guarded policy it is checked once as `qsys.write` for the whole run, so you approve the run, not each member.
- Libraries blocked by the connection's `allowLibraries` or `denyLibraries` are skipped and listed with the reason.

## A worked example

You ask: "Rename the field CUSTNO to CUSTID in every RPG member in MYLIB/QRPGLESRC."

1. [ibmi.members.downloadAll](tool:ibmi.members.downloadAll) with `sourceFile: "QRPGLESRC"` puts 42 members in `~/work/mylib`.
2. The agent edits the local files.
3. [ibmi.members.uploadChanged](tool:ibmi.members.uploadChanged) with `dryRun: true` reports 17 members to update and 1 conflict: ORDPRT was changed on the IBM i this morning.
4. The agent shows you the difference with [ibmi.compare.text](tool:ibmi.compare.text). You decide to keep the IBM i change; the agent downloads it again (`sourceFile: "QRPGLESRC"`, `memberPrefix: "ORDPRT"`, `overwrite: true`) and repeats the rename in it.
5. The upload runs for real. You approve once. 18 members are written; the manifest now holds their new versions.
6. Compile the changed members. See [Compiling](guide:compile).
