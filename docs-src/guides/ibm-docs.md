---
title: IBM documentation lookup
summary: Let the agent look things up in official IBM i documentation for your release, with a local cache and clear signals when coverage is thin.
---

The agent can look up official IBM i documentation and read pages from it, for the release your system runs. Pages come only from `https://www.ibm.com/docs/`, are cached on your computer, and come back as Markdown with their address, a content version and the time they were read. This keeps answers about CL commands, APIs, SQL services and RPG tied to IBM's own text rather than to memory.

## What you can ask for

| You ask | The agent calls |
|---|---|
| "Find IBM's page on the CL command finder for 7.5." | [ibmi.docs.search](tool:ibmi.docs.search) with `releases: ["7.5"]` |
| "What does IBM say about the IBM i Services catalog on DEV400's release?" | [ibmi.docs.search](tool:ibmi.docs.search) with `connectionName` |
| "Open that page." | [ibmi.docs.open](tool:ibmi.docs.open) with the `ref` from the search |
| "Read IBM's page for this URL." | [ibmi.docs.open](tool:ibmi.docs.open) with `url` |
| "Get the latest version of that page, not the cached one." | [ibmi.docs.open](tool:ibmi.docs.open) with `requireLive: true` |
| "Just the Parameters section." | [ibmi.docs.open](tool:ibmi.docs.open) with `section` |

## Worked example

The person asks: "What are the parameters of CHGJOB on 7.5? Use IBM's docs."

1. Search, limited to the release:

```json
{ "tool": "ibmi.docs.search", "arguments": { "query": "CL command finder", "releases": ["7.5"], "categories": ["cl"] } }
```

```json
{
  "query": "CL command finder",
  "results": [{
    "ref": "ibmi-docs:aHR0cHM6Ly93d3cuaWJtLmNvbS9kb2NzL2VuL2kvNy41LjA_dG9waWM9bGFuZ3VhZ2UtY2wtY29tbWFuZC1maW5kZXI",
    "title": "IBM i 7.5 CL command finder",
    "release": "7.5",
    "canonicalUrl": "https://www.ibm.com/docs/en/i/7.5.0?topic=language-cl-command-finder",
    "freshness": "catalog"
  }],
  "coverage": { "sufficient": false, "searchedSeeds": 40, "cachedDocuments": 0 },
  "warnings": ["Search used the curated official catalog; open a result to cache and search its full content."]
}
```

2. Open the result, or, when the agent knows the address of the command's own page on `www.ibm.com/docs`, open that URL directly:

```json
{ "tool": "ibmi.docs.open", "arguments": { "ref": "ibmi-docs:aHR0cHM6Ly93d3cuaWJtLmNvbS9kb2NzL2VuL2kvNy41LjA_dG9waWM9bGFuZ3VhZ2UtY2wtY29tbWFuZC1maW5kZXI" } }
```

3. Read only the part that matters with `section`, or `startLine` and `endLine`, so a long page does not flood the conversation.

The answer then quotes the page's `canonicalUrl` and `observedAt`, so you can check it yourself.

## How search works

[ibmi.docs.search](tool:ibmi.docs.search) does not search IBM's whole site. It searches:

1. A built-in catalog of official entry pages, per release: the documentation overview, PDF files and manuals, the CL command finder, the APIs overview and the ILE RPG reference; for 7.4, 7.5 and 7.6 also the site map, the IBM i Services catalog, the security reference, the database query optimizer and the IFS CL commands.
2. The full text of every page already in the cache, including pages opened by URL that are not in the catalog.

So the more pages are opened, the more search finds. Each result says where its match came from: `freshness` is `catalog` (only the catalog entry matched; the page has not been read yet), `cached` (the page's text was searched) or `stale` (the cached copy is past its expiry).

When no result has cached content, the result says so in `warnings` and adds `webFallback`: a suggested web query and the IBM domains to prefer. The agent should then open a result, or search the web, rather than treat the catalog as complete. `coverage.sufficient` is true only when at least one returned result was searched in full.

Query words with digits, dots or symbols (command names, `QSYS2.SERVICES_INFO`, `7.5`) weigh more than plain words, and title matches weigh more than body matches. Results are paged: `limit` (default 10, at most 50), then `nextCursor` for the next page.

## Releases

IBM Docs has collections for IBM i 7.2, 7.3, 7.4, 7.5 and 7.6. Releases 7.1 and earlier were retired from IBM Docs; asking for them gives a warning that older manuals may exist only as PDFs or Redbooks.

- `releases: ["7.5"]` limits the search. `7.5.0` is accepted too.
- With no `releases` and a `connectionName`, the tool reads the release of that system (`SYSIBMADM.ENV_SYS_INFO`) and searches for it. This is the only thing the docs tools read on the IBM i.
- With neither, all releases are searched, newest first among equal scores.

A page opened by URL takes its release from the address (`/docs/en/i/7.5.0` is 7.5). A page outside the covered releases gets a `releaseNote`.

## Categories

`categories` keeps only catalog entries in at least one of the given categories. The built-in catalog uses: `overview`, `programming`, `database`, `systems-management`, `manuals`, `cl`, `commands`, `apis`, `rpg`, `ile`, `catalog`, `security`, `sql`, `services`, `performance` and `ifs`. Pages opened by URL have no categories, so a category filter leaves them out.

## Freshness and the cache

| Where | Setting | Default |
|---|---|---|
| Cache folder | `MCP_FOR_I_IBM_DOCS_CACHE_DIR` | `ibm-docs` in the mcp-for-i config folder |
| How long a page stays fresh | `MCP_FOR_I_IBM_DOCS_CACHE_TTL_DAYS` | 7 days |
| Extra catalog entries | `MCP_FOR_I_IBM_DOCS_SEEDS` (JSON array of `title`, `url`, `release`, `categories`, `keywords`) | none |

The mcp-for-i config folder is `%APPDATA%\mcp-for-i` on Windows, `~/Library/Application Support/mcp-for-i` on macOS and `~/.config/mcp-for-i` on Linux.

Search:

- `freshness: "indexed"` (the default) uses the catalog and the cache only. Nothing is fetched.
- `freshness: "prefer-live"` first fetches the best matching catalog pages (at most 5) and caches them, then searches. A page that cannot be fetched is named in `warnings`.

Open:

- A cached page younger than the expiry is returned as it is (`cacheStatus: "hit"`).
- An expired page is fetched again (`refreshed`). If that fetch fails, the old copy is returned with `cacheStatus: "stale"` and a warning, rather than nothing.
- A page not in the cache is fetched (`miss`).

## What requireLive does

`requireLive: true` on [ibmi.docs.open](tool:ibmi.docs.open), or `freshness: "require-live"`, which means the same, skips the cache completely: the page is always fetched from `www.ibm.com`, and the fresh copy replaces the cached one. If the fetch fails, the call fails. It does not fall back to a cached or stale copy. Use it when the answer must reflect IBM's page as it is now.

`expectedVersion` is for checking that a page has not changed. Every page has a `version` (a SHA-256 of its content). Pass the version you saw before: if the content is different now, the call returns `status: "version-conflict"` with `actualVersion` and no content.

## What may be opened

[ibmi.docs.open](tool:ibmi.docs.open) accepts a `ref` from search or a URL that:

- uses `https`;
- has exactly the host `www.ibm.com`, with no port and no user information;
- has a path under `/docs/`.

Anything else is refused. Redirects are followed only within `https://www.ibm.com/docs/`, at most 3. A fetch times out after 15 seconds, and pages over 12 MiB are refused. The HTML is turned into Markdown: headings, lists, code blocks and tables are kept.

Long pages: `maxCharacters` (default 50000, between 1000 and 200000) caps the content; `complete: false` and `truncatedReason` say when it was cut. `section` picks one section by a case-insensitive part of its heading path (for example `Parameters`); `startLine` and `endLine` pick lines, within the section when one is chosen.

## Resources

The same catalog and pages are also published as MCP resources, for clients that read resources rather than call tools:

- `ibmi-docs://catalog`: the catalog as JSON.
- `ibmi-docs://topic/{ref}`: one page as Markdown.

## Safety

Both tools only read. They are allowed on read-only connections and are not subject to the library or path policy, since they touch nothing on the IBM i. Their only network access is to `www.ibm.com`, and the cache is plain files in your config folder.

## Limits

- Search finds what is in the catalog and the cache, not every IBM page. Use `webFallback`, or open a known URL, when coverage is thin.
- Only IBM i content under `www.ibm.com/docs` is covered; Redbooks, support pages and PDFs are not opened.
- The Markdown conversion is simple. Complex layouts may lose some structure.
