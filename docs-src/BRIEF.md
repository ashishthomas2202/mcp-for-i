# Writing brief for the mcp-for-i documentation

You are writing one area of the documentation for `mcp-for-i`, a local MCP server that lets an AI agent work on
an IBM i system (repo root: this folder's parent). A site generator turns your files into HTML. Do NOT edit anything
under `src/`, `dist/`, `test/`, `docs/` or any file another writer owns. Write only the files named in your task.
Do not run git commands that change anything. Do not connect to any IBM i system.

## Ground truth

Everything you write must be true of the code. Read it; do not guess.

- The tools as the server registers them: `node -e "import('./dist/mcp/tools.js').then(m=>console.log(JSON.stringify(m.getTools(),null,1)))"` after `npm run build`.
- `src/mcp/tools.ts` (`getTools()` holds the schemas; `handleTool` holds what each tool does) and `src/mcp/modules/*.ts`.
- `src/ibmi/*.ts`, `src/mcp/policy.ts`, `src/mcp/confirm.ts`, `src/mcp/hostApproval.ts`, `src/mcp/annotations.ts`,
  `src/config/*`, `src/controlplane/*`, `src/security/*`.
- Existing prose in `README.md`, `docs/*.md`, `CHANGELOG.md`: useful, but verify against code before repeating. If
  it describes something the code does not do, leave it out.

If you cannot establish something from the code, leave it out rather than invent it.

## Reader

A developer or operator who knows IBM i (libraries, members, CL, SQL, 5250) but may be new to MCP and AI agents.
They want to know what they can ask their agent to do, what happens on their system when they do, and what is safe.

## Style

- Plain, short sentences. Say what a thing does and when to use it. No marketing words, no filler, no emoji.
- Use generic names only: connection `DEV400`, host `dev400.example.com`, user `DEVUSER`, libraries `MYLIB`,
  `APPLIB`, source file `QRPGLESRC`, member `ORDERS`, IFS path `/home/DEVUSER/project`. Never a real company,
  person, host or library name.
- Never put a password, key or token in an example.
- Do not use the em dash. Use a comma, colon or full stop.

## File 1: tool reference, `docs-src/tools/<area>.json`

One JSON object, keyed by tool name, covering EVERY tool assigned to you:

```json
{
  "ibmi.example.tool": {
    "summary": "One plain sentence: what it does.",
    "details": "Optional Markdown (a few short paragraphs or a list): behaviour worth knowing, defaults, limits, what it does on the system (the command or service it runs), what it refuses.",
    "params": {
      "paramName": "What it is. Allowed values, default, limits. One or two sentences."
    },
    "returns": "What comes back, in one to three sentences. Name the important fields.",
    "example": {
      "ask": "What a person would type to their agent, in plain words.",
      "arguments": { "name": "DEV400" },
      "result": "Optional: a short realistic sample of the result (JSON or text), under 12 lines."
    },
    "notes": ["Optional gotchas, one sentence each."],
    "related": ["ibmi.other.tool"]
  }
}
```

Rules:
- `params` must have an entry for every property in the tool's inputSchema, with exactly the same names, and no
  others. Find the default and limits in the handler code.
- `example.arguments` must be valid against the schema (required properties present, real property names).
- Say in `details` when a tool asks the person to approve before it runs, and when it is refused under a read-only
  policy (see `src/mcp/policy.ts`, `annotations.ts`).
- The file must parse as JSON. Markdown inside strings uses `\n` for new lines.

## File 2: guides, `docs-src/guides/<slug>.md`

Each guide starts with this header, then Markdown:

```
---
title: Short title
summary: One sentence shown under the title and in search.
---
```

Supported Markdown: `##` and `###` headings, paragraphs, `-` and `1.` lists, fenced code blocks with a language
(`json`, `bash`, `sql`, `text`), tables, `**bold**`, `` `code` ``, `[links](url)`. A link to a tool's reference is
written `[ibmi.sql.query](tool:ibmi.sql.query)`; a link to another guide is `[Safety](guide:safety)`.
Callouts are a blockquote that starts with a bold word: `> **Note** text`, `> **Warning** text`, `> **Tip** text`.

A guide is task-led: start with what the reader can do, show the plain-language requests they can make and what the
agent calls for them, then the details and limits. Prefer a worked example to a list of options (the options live
in the tool reference). 150 to 400 lines of Markdown is typical; shorter is fine when the area is small.

## When you finish

Check your JSON parses (`node -e "JSON.parse(require('fs').readFileSync('<file>','utf8'))"`) and that every tool
assigned to you is in it with every parameter. Then reply with: the files you wrote, the number of tools covered,
and a short list of anything in the existing docs or tool descriptions that you found to be wrong, stale or
missing in the code (file and line where you can).
