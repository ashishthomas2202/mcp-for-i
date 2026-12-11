---
title: How these docs are built
summary: mcp-for-i is open source. This page says where the documentation lives, how it stays in step with each release, and how to change it.
---

## Where everything lives

The code, the documentation and the changelog are in one public repository. There is no separate docs project to keep in step.

| What | Where in the repository |
|---|---|
| The guides (pages like this one) | `docs-src/guides/*.md` |
| The words about each tool and parameter | `docs-src/tools/*.json` |
| The look of the site | `docs-src/theme/` |
| What changed in each version | `CHANGELOG.md` |
| The builder | `scripts/build-docs.mjs` |

The built site is not kept in the repository. It is made fresh each time.

## Why the tool reference cannot fall behind

The list of tools on these pages is not written by hand. The builder asks the server itself which tools it registers, with their parameters, types, defaults and whether each one reads, changes or destroys. The words in `docs-src/tools/*.json` are then laid over that list.

So a new tool shows up in the reference the moment it exists in the code, even before anyone has written about it. And the check below fails the build when a tool or a parameter has no description, so a gap is caught before a release.

## How the site is published

A GitHub Actions workflow (`.github/workflows/docs.yml`) builds the site and publishes it to GitHub Pages:

- on every push to `main` that touches the code, the docs or the changelog,
- so on every release too, because a release pushes its version commit to `main`,
- and by hand from the Actions tab.

Hosting on GitHub Pages is free for a public repository. Nothing else is needed.

## The changelog

`CHANGELOG.md` is the one place a change is written down. Add a line under `## Unreleased` with the change. When a version is released, that heading becomes the version number and a new `## Unreleased` starts.

The [Changelog](changelog.html) page turns that file into one card per version, newest first, with the date the version was tagged and links to it on npm and in the source. Changes not yet released show under "Coming next".

## Build and check on your own computer

```bash
npm install
npm run docs:build
```

This writes the site into `site/`. Open `site/index.html` in a browser; no server is needed.

```bash
npm run docs:check
```

The check builds the site and fails when:

- a tool has no description,
- a parameter has no description,
- the words describe a parameter the tool does not have,
- an example leaves out a required parameter or passes one that does not exist,
- a link points to a tool or a guide that does not exist.

## Changing a page

Every page ends with an "Improve this page on GitHub" link that opens its source file for editing.

A guide is a Markdown file with a short header:

```text
---
title: Short title
summary: One sentence shown under the title and in search.
---
```

Inside a guide, link to a tool's reference with `[ibmi.sql.query](tool:ibmi.sql.query)` and to another guide with `[Safety](guide:safety)`. The check fails on a link that leads nowhere, so a renamed tool cannot leave a dead link behind.

A note that should stand out is a quoted line that starts with a bold word:

```text
> **Warning** This deletes the member.
```

`Note`, `Tip` and `Warning` are understood.

## Adding a new tool

1. Write the tool in the code.
2. Add its entry to the right file in `docs-src/tools/`: a one-sentence summary, a description of every parameter, what comes back, and one example with a plain-language request.
3. Add a line to `CHANGELOG.md` under `## Unreleased`.
4. Run `npm run docs:check`.

Use generic names in every example: connection `DEV400`, library `MYLIB`, user `DEVUSER`. Never a real system, company or person, and never a password.
