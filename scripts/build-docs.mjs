#!/usr/bin/env node
/**
 * Builds the documentation site into `site/`: plain HTML, CSS and one script, no server and no dependencies.
 *
 *   npm run docs:build
 *
 * What it is made from:
 *  - the tools the server registers (dist/mcp/tools.js), so the reference can never miss one;
 *  - docs-src/tools/*.json: what each tool and each of its parameters is, in words, with an example;
 *  - docs-src/guides/*.md: the guides;
 *  - docs-src/theme: how it looks;
 *  - CHANGELOG.md.
 *
 * It ends with a report of what is not covered (a tool or a parameter with no words, a link that leads nowhere).
 * `--strict` makes that a failure.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "docs-src");
const out = path.join(root, "site");
const strict = process.argv.includes("--strict");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const REPO = String(pkg.repository?.url || pkg.repository || "").replace(/^git\+/, "").replace(/\.git$/, "").replace(/\/$/, "");
/** The branch the "edit this page" links open. */
const BRANCH = process.env.DOCS_BRANCH || "main";
const NPM = `https://www.npmjs.com/package/${pkg.name}`;

const problems = [];
const warn = text => problems.push(text);

// ---------------------------------------------------------------- what the site holds

/** The guides, in the order of the side list. A guide that is not written yet is left out, with a warning. */
const NAV = [
  { title: "Get started", guides: ["introduction", "install", "quick-start", "connect-your-agent"] },
  { title: "The basics", guides: ["connections", "safety", "control-plane", "configuration", "troubleshooting"] },
  { title: "Source and objects", guides: ["source-members", "search-and-inspect", "objects", "compile", "local-workflow"] },
  { title: "Files and deploy", guides: ["ifs", "deploy"] },
  { title: "SQL and commands", guides: ["sql", "cl-commands", "library-list", "job-logs", "profiles-filters-actions"] },
  { title: "Operations", guides: ["jobs", "spooled-files", "operations", "5250", "debugging"] },
  { title: "Audit", guides: ["audit-trail", "journaling"] },
  { title: "More", guides: ["ibm-docs", "skills"] },
  { title: "Open source", guides: ["contributing"] }
];

/** The reference, by area. A tool belongs to the area that lists the second part of its name. */
const AREAS = [
  { id: "connections", title: "Connections and setup", blurb: "Connect, keep sessions alive, and manage saved connections, profiles, filters and actions.", guide: "connections",
    families: ["connect", "disconnect", "session", "connections", "system", "profiles", "filters", "actions", "resolve"] },
  { id: "source", title: "Source and objects", blurb: "Libraries, source members, search, objects, programs, tables and compile results.", guide: "source-members",
    families: ["qsys", "members", "search", "source", "compare", "objects", "libraries", "programs", "tables", "routines", "compile", "diagnostics"] },
  { id: "ifs", title: "IFS and deploy", blurb: "Stream files in the IFS, and getting a local project onto the system.", guide: "ifs",
    families: ["ifs", "find", "deploy"] },
  { id: "sql", title: "SQL, CL and library list", blurb: "Run queries and changes, explain and stop statements, run CL, and manage the library list.", guide: "sql",
    families: ["sql", "cl", "libl", "joblog"] },
  { id: "operations", title: "Jobs and operations", blurb: "Jobs, spooled files, subsystems, message queues, locks, authority, data queues and data areas.", guide: "jobs",
    families: ["jobs", "spool", "subsystems", "msgq", "locks", "authority", "dataqueue", "dataarea"] },
  { id: "audit", title: "Audit and journaling", blurb: "The record of what the agent did, journals and receivers, the security audit journal, compliance reports.", guide: "audit-trail",
    families: ["audit", "journal", "qaudjrn", "compliance"] },
  { id: "screens", title: "5250, debug and IBM docs", blurb: "Green-screen sessions, the debug service, and IBM documentation lookup.", guide: "5250",
    families: ["tn5250", "debug", "workbench", "docs"] }
];
/** A tool whose name alone would put it in the wrong area. */
const AREA_OF = { "ibmi.search.ifs": "ifs" };

const FAMILY = {
  connect: "Connect", disconnect: "Disconnect", session: "Sessions", connections: "Saved connections", system: "System", profiles: "Library-list profiles",
  filters: "Saved filters", actions: "Saved actions", resolve: "Paths", qsys: "Libraries, source files and members", members: "Members in bulk",
  search: "Search", source: "Source lookup", compare: "Compare", objects: "Objects", libraries: "Libraries", programs: "Programs", tables: "Tables",
  routines: "Routines", compile: "Compile", diagnostics: "Compile errors", ifs: "Stream files", find: "Find", deploy: "Deploy", sql: "SQL", cl: "CL commands",
  libl: "Library list", joblog: "Job log", jobs: "Jobs", spool: "Spooled files", subsystems: "Subsystems", msgq: "Message queues", locks: "Locks",
  authority: "Authority", dataqueue: "Data queues", dataarea: "Data areas", audit: "Audit trail", journal: "Journals", qaudjrn: "Security audit journal",
  compliance: "Compliance", tn5250: "5250 sessions", debug: "Debug service", workbench: "Workbench", docs: "IBM documentation"
};

// ---------------------------------------------------------------- small helpers

const esc = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slug = text => String(text).toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "section";
const read = file => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const plain = html => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

const familyOf = name => name.split(".")[1];
const areaOf = name => AREA_OF[name] ?? AREAS.find(a => a.families.includes(familyOf(name)))?.id;
const toolUrl = name => `reference/${areaOf(name)}.html#${name}`;

// ---------------------------------------------------------------- code colouring (small, at build time)

function colour(code, lang) {
  const text = esc(code);
  if (lang === "json") {
    return text.replace(/(&quot;(?:[^&\\]|\\.|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?\b)/g, (m, str, colon, word, num) =>
      str ? (colon ? `<span class="t-key">${str}</span>${colon}` : `<span class="t-str">${str}</span>`) : word ? `<span class="t-word">${word}</span>` : `<span class="t-num">${num}</span>`);
  }
  if (lang === "sql") {
    return text.replace(/(--[^\n]*)|('(?:[^']|'')*')|\b(SELECT|FROM|WHERE|AND|OR|NOT|IN|AS|ORDER|GROUP|BY|HAVING|JOIN|LEFT|RIGHT|INNER|OUTER|ON|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|ALTER|DROP|TABLE|VIEW|INDEX|PROCEDURE|FUNCTION|TRIGGER|BEGIN|END|DECLARE|CALL|COMMIT|ROLLBACK|FETCH|FIRST|ROWS|ONLY|LIMIT|OFFSET|WITH|UNION|ALL|DISTINCT|CASE|WHEN|THEN|ELSE|NULL|IS|LIKE|BETWEEN|EXISTS|DESC|ASC|COUNT|SUM|MIN|MAX|AVG|LATERAL|REPLACE|RETURNS|LANGUAGE|IF|DO|FOR|HANDLER|SIGNAL|PREPARE|EXECUTE|IMMEDIATE)\b/gi, (m, note, str, word) =>
      note ? `<span class="t-note">${note}</span>` : str ? `<span class="t-str">${str}</span>` : `<span class="t-word">${word}</span>`);
  }
  if (lang === "bash" || lang === "sh" || lang === "shell" || lang === "powershell") {
    return text.replace(/(^|\n)(\s*#[^\n]*)/g, (m, lead, note) => `${lead}<span class="t-note">${note}</span>`);
  }
  return text;
}

const LANG = { json: "JSON", sql: "SQL", bash: "Shell", sh: "Shell", shell: "Shell", powershell: "PowerShell", text: "", toml: "TOML", yaml: "YAML", cl: "CL", js: "JavaScript", ts: "TypeScript" };
const codeBlock = (code, lang = "") => `<div class="code"><div class="code-bar"><span>${esc(LANG[lang] ?? lang)}</span><button class="copy" type="button" aria-label="Copy">Copy</button></div><pre><code>${colour(code.replace(/\n+$/, ""), lang)}</code></pre></div>`;

// ---------------------------------------------------------------- Markdown, the part of it the guides use

/** Text inside a line: code, bold, links. `ctx.base` is the way back to the site's top from the page. */
function inline(text, ctx) {
  const kept = [];
  const keep = html => `\u0000${kept.push(html) - 1}\u0000`;
  let s = String(text);
  s = s.replace(/\[((?:[^\]\\]|\\.)+)\]\(([^)\s]+)\)/g, (m, words, to) => keep(link(inline(words, ctx), to, ctx)));
  s = s.replace(/`([^`]+)`/g, (m, code) => keep(`<code>${esc(code)}</code>`));
  s = esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => kept[Number(i)]);
}

function link(words, to, ctx) {
  if (to.startsWith("tool:")) {
    const name = to.slice(5);
    if (!ctx.tools.has(name)) {
      warn(`${ctx.where}: link to a tool that does not exist: ${name}`);
      return words;
    }
    return `<a class="tool-link" href="${ctx.base}${toolUrl(name)}">${words}</a>`;
  }
  if (to.startsWith("guide:")) {
    const [name, part] = to.slice(6).split("#");
    if (!ctx.guides.has(name)) {
      warn(`${ctx.where}: link to a guide that does not exist: ${name}`);
      return words;
    }
    return `<a href="${ctx.base}guides/${name}.html${part ? `#${part}` : ""}">${words}</a>`;
  }
  if (/^https?:/.test(to)) return `<a href="${esc(to)}" target="_blank" rel="noopener">${words}</a>`;
  return `<a href="${esc(to)}">${words}</a>`;
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

/** Markdown to HTML. Headings are gathered into `ctx.heads` for the page's own list and the search. */
function blocks(markdown, ctx) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const html = [];
  let i = 0;
  const startsBlock = line => /^(#{1,4}\s|```|>|\|)/.test(line) || LIST.test(line) || /^(-{3,}|\*{3,})\s*$/.test(line);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fence = /^```\s*([\w-]*)\s*$/.exec(line);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++]);
      i++;
      html.push(codeBlock(body.join("\n"), fence[1].toLowerCase()));
      continue;
    }

    const head = /^(#{1,4})\s+(.*?)\s*#*\s*$/.exec(line);
    if (head) {
      const level = Math.min(4, Math.max(2, head[1].length));
      const words = inline(head[2], ctx);
      let id = slug(plain(words));
      for (let n = 2; ctx.ids.has(id); n++) id = `${slug(plain(words))}-${n}`;
      ctx.ids.add(id);
      if (level <= 3) ctx.heads.push({ level, id, text: plain(words) });
      html.push(`<h${level} id="${id}"><a class="anchor" href="#${id}" aria-label="Link to this section">#</a>${words}</h${level}>`);
      i++;
      continue;
    }

    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { html.push("<hr>"); i++; continue; }

    if (line.startsWith("|") && /^\|?\s*:?-{2,}/.test(lines[i + 1] ?? "")) {
      const cells = row => row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));
      const heads = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(cells(lines[i++]));
      html.push(`<div class="table"><table><thead><tr>${heads.map(h => `<th>${inline(h, ctx)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c, ctx)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }

    if (line.startsWith(">")) {
      const body = [];
      while (i < lines.length && lines[i].startsWith(">")) body.push(lines[i++].replace(/^>\s?/, ""));
      const kind = /^\*\*(Note|Warning|Tip|Important|Caution)\*\*:?\s*/i.exec(body[0] ?? "");
      if (kind) {
        body[0] = body[0].slice(kind[0].length);
        const name = kind[1].toLowerCase();
        html.push(`<div class="callout ${name === "caution" || name === "important" ? "warning" : name}"><div class="callout-name">${esc(kind[1])}</div><div class="callout-body">${blocks(body.join("\n"), ctx)}</div></div>`);
      } else html.push(`<blockquote>${blocks(body.join("\n"), ctx)}</blockquote>`);
      continue;
    }

    const first = LIST.exec(line);
    if (first) {
      const indent = first[1].length;
      const ordered = /\d/.test(first[2]);
      const items = [];
      while (i < lines.length) {
        const at = LIST.exec(lines[i]);
        if (!at || at[1].length !== indent || /\d/.test(at[2]) !== ordered) break;
        const body = [at[3]];
        i++;
        while (i < lines.length) {
          const next = lines[i];
          if (!next.trim()) {
            // A blank line stays in the item only when what follows is indented under it.
            const after = lines[i + 1] ?? "";
            if (after.trim() && /^\s{2,}/.test(after) && after.search(/\S/) > indent) { body.push(""); i++; continue; }
            break;
          }
          const lead = next.search(/\S/);
          if (lead > indent) { body.push(next.slice(Math.min(lead, indent + (ordered ? 3 : 2)))); i++; continue; }
          if (startsBlock(next)) break;
          body.push(next.trim());
          i++;
        }
        const simple = body.length === 1 || body.slice(1).every(l => l && !startsBlock(l) && !/^\s/.test(l));
        items.push(`<li>${simple ? inline(body.join(" "), ctx) : blocks(body.join("\n"), ctx).replace(/^<p>([\s\S]*?)<\/p>/, "$1")}</li>`);
        while (i < lines.length && !lines[i].trim() && LIST.test(lines[i + 1] ?? "") && LIST.exec(lines[i + 1])[1].length === indent) i++;
      }
      html.push(`<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`);
      continue;
    }

    const para = [];
    while (i < lines.length && lines[i].trim() && !(para.length && startsBlock(lines[i]))) para.push(lines[i++].trim());
    html.push(`<p>${inline(para.join(" "), ctx)}</p>`);
  }
  return html.join("\n");
}

// ---------------------------------------------------------------- reading the sources

if (!fs.existsSync(path.join(root, "dist/mcp/tools.js"))) {
  console.error("dist/ is missing: run `npm run build` first (npm run docs:build does both).");
  process.exit(1);
}
const { getTools } = await import(pathToFileURL(path.join(root, "dist/mcp/tools.js")).href);
const tools = getTools();
const toolNames = new Set(tools.map(t => t.name));

/** What is written about each tool. */
const written = {};
const toolsDir = path.join(src, "tools");
for (const file of fs.existsSync(toolsDir) ? fs.readdirSync(toolsDir).filter(f => f.endsWith(".json")).sort() : []) {
  let data;
  try {
    data = JSON.parse(read(path.join(toolsDir, file)));
  } catch (err) {
    warn(`docs-src/tools/${file} does not parse: ${err.message}`);
    continue;
  }
  for (const [name, doc] of Object.entries(data)) {
    if (!toolNames.has(name)) warn(`docs-src/tools/${file}: ${name} is not a tool the server registers`);
    else written[name] = doc;
  }
}

/** The guides that are written. */
const guides = new Map();
const guidesDir = path.join(src, "guides");
for (const file of fs.existsSync(guidesDir) ? fs.readdirSync(guidesDir).filter(f => f.endsWith(".md")).sort() : []) {
  const text = read(path.join(guidesDir, file));
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const meta = {};
  for (const l of (front?.[1] ?? "").split("\n")) {
    const at = l.indexOf(":");
    if (at > 0) meta[l.slice(0, at).trim()] = l.slice(at + 1).trim().replace(/^["']|["']$/g, "");
  }
  let body = front ? text.slice(front[0].length) : text;
  // The title is the page's own heading: a first "# Title" line in the body would say it twice.
  const own = /^\s*#\s+(.+)\n/.exec(body);
  if (own) {
    meta.title ??= own[1].trim();
    body = body.slice(own[0].length);
  }
  const name = file.replace(/\.md$/, "");
  guides.set(name, { name, title: meta.title || name, summary: meta.summary || "", body });
}
for (const section of NAV) for (const g of section.guides) if (!guides.has(g)) warn(`guide not written yet: docs-src/guides/${g}.md`);
const listed = new Set(NAV.flatMap(s => s.guides));
const extra = [...guides.keys()].filter(g => !listed.has(g));
const nav = NAV.map(s => ({ title: s.title, guides: s.guides.filter(g => guides.has(g)) })).filter(s => s.guides.length);
if (extra.length) nav.push({ title: "Also", guides: extra });
const order = nav.flatMap(s => s.guides);

// ---------------------------------------------------------------- the frame every page sits in

const ICON = {
  search: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  menu: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  theme: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  github: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  logo: '<svg viewBox="0 0 28 28" width="26" height="26" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--accent-fill)"/><stop offset="1" stop-color="var(--accent-2)"/></linearGradient></defs><rect x="1.5" y="1.5" width="25" height="25" rx="7.5" fill="url(#lg)"/><path d="M8 10.5 12 14l-4 3.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.5 18h5.5" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>'
};

const stroke = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const PICTURE = {
  source: stroke('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="m10 13-2 2 2 2M14 13l2 2-2 2"/>'),
  sql: stroke('<ellipse cx="12" cy="5.5" rx="7" ry="2.5"/><path d="M5 5.5v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6"/><path d="M5 11.500v6c0 1.400 3.100 2.500 7 2.500s7-1.100 7-2.500v-6"/>'),
  cl: stroke('<rect x="3" y="4" width="18" height="16" rx="2.500"/><path d="m7 10 3 2.500-3 2.500M13 15h4"/>'),
  ifs: stroke('<path d="M3 7a2 2 0 0 1 2-2h4l2 2.500h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'),
  compile: stroke('<path d="M14.700 6.300a4 4 0 0 0-5.400 5.400L3 18l3 3 6.300-6.300a4 4 0 0 0 5.400-5.400l-2.600 2.600-2.300-.700-.700-2.300Z"/>'),
  jobs: stroke('<path d="M4 6h16M4 12h16M4 18h10"/><circle cx="19" cy="18" r="2"/>'),
  screen: stroke('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  audit: stroke('<path d="M12 3 5 6v5c0 4.500 3 8.200 7 10 4-1.800 7-5.500 7-10V6Z"/><path d="m9 12 2 2 4-4"/>')
};

function side(base, active) {
  const item = (href, words, on, extra = "") => `<a class="side-link${on ? " on" : ""}" href="${base}${href}"${on ? ' aria-current="page"' : ""}>${esc(words)}${extra}</a>`;
  const guideLists = nav.map(s => `<div class="side-group"><div class="side-title">${esc(s.title)}</div>${s.guides.map(g => item(`guides/${g}.html`, guides.get(g).title, active === `guide:${g}`)).join("")}</div>`).join("");
  const count = id => tools.filter(t => areaOf(t.name) === id).length;
  const reference = `<div class="side-group"><div class="side-title">Tool reference</div>${item("reference/index.html", "All tools", active === "reference", `<span class="count">${tools.length}</span>`)}${AREAS.map(a => item(`reference/${a.id}.html`, a.title, active === `area:${a.id}`, `<span class="count">${count(a.id)}</span>`)).join("")}</div>`;
  const more = `<div class="side-group"><div class="side-title">Project</div>${item("changelog.html", "Changelog", active === "changelog")}${REPO ? `<a class="side-link" href="${esc(REPO)}" target="_blank" rel="noopener">GitHub</a>` : ""}</div>`;
  return guideLists + reference + more;
}

function page({ file, title, description, active, body, toc = [], wide = false, edit = "" }) {
  const depth = file.split("/").length - 1;
  const base = "../".repeat(depth);
  const tocHtml = toc.length > 1 ? `<aside class="toc" aria-label="On this page"><div class="toc-title">On this page</div>${toc.map(h => `<a class="toc-link l${h.level}" href="#${h.id}">${esc(h.text)}</a>`).join("")}</aside>` : "";
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}${title === "mcp-for-i" ? "" : " · mcp-for-i"}</title>
<meta name="description" content="${esc(description || "Documentation for mcp-for-i, the MCP server for IBM i.")}">
<script>(function(){try{var t=localStorage.getItem("mcpfori-theme");if(t)document.documentElement.dataset.theme=t}catch(e){}})()</script>
<meta name="theme-color" content="#090c13" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<link rel="icon" href="${base}assets/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=Geist+Mono:wght@400..600&display=swap">
<link rel="stylesheet" href="${base}assets/site.css">
</head>
<body data-base="${base}">
<a class="skip" href="#main">Skip to the content</a>
<header class="top">
  <button class="icon-button menu-button" type="button" aria-label="Open the list of pages">${ICON.menu}</button>
  <a class="brand" href="${base}index.html">${ICON.logo}<span>mcp-for-i</span></a>
  <span class="version">v${esc(pkg.version)}</span>
  <button class="search-button" type="button" aria-label="Search the documentation">${ICON.search}<span>Search</span><kbd>/</kbd></button>
  <nav class="top-links" aria-label="Main">
    <a href="${base}guides/${order.includes("quick-start") ? "quick-start" : order[0] ?? "introduction"}.html">Quick start</a>
    <a href="${base}reference/index.html">Tools</a>
    <a href="${base}changelog.html">Changelog</a>
    ${REPO ? `<a class="gh" href="${esc(REPO)}" target="_blank" rel="noopener">${ICON.github}GitHub</a>` : ""}
  </nav>
  <button class="icon-button theme-button" type="button" aria-label="Switch between light and dark">${ICON.theme}</button>
</header>
<div class="shell${wide ? " wide" : ""}">
  <nav class="side" aria-label="Pages">${side(base, active)}</nav>
  <main id="main" class="main">${body}
    ${edit && REPO ? `<a class="edit" href="${esc(REPO)}/edit/${BRANCH}/${edit}" target="_blank" rel="noopener">${ICON.pencil}Improve this page on GitHub</a>` : ""}
    <footer class="foot"><span>mcp-for-i ${esc(pkg.version)} · ${pkg.license ? `open source under the ${esc(pkg.license)} licence` : "source on GitHub"} · ${tools.length} tools</span><span class="foot-links">${REPO ? `<a href="${esc(REPO)}" target="_blank" rel="noopener">GitHub</a><a href="${esc(REPO)}/issues" target="_blank" rel="noopener">Report a problem</a>` : ""}<a href="${esc(NPM)}" target="_blank" rel="noopener">npm</a><a href="${base}changelog.html">Changelog</a></span></footer>
  </main>
  ${tocHtml}
</div>
<div class="search" hidden role="dialog" aria-modal="true" aria-label="Search the documentation">
  <div class="search-box">
    <div class="search-field">${ICON.search}<input type="search" placeholder="Search tools and guides" aria-label="Search" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></div>
    <div class="search-results" role="listbox"></div>
    <div class="search-foot"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to open</span></div>
  </div>
</div>
<script src="${base}assets/search-index.js"></script>
<script src="${base}assets/site.js"></script>
</body>
</html>
`;
  const target = path.join(out, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, html);
}

// ---------------------------------------------------------------- one tool

function kindOf(tool) {
  const a = tool.annotations ?? {};
  if (a.readOnlyHint) return { id: "read", label: "Read only", title: "It only reads. It changes nothing on the system or on this computer." };
  if (a.destructiveHint) return { id: "destructive", label: "Destructive", title: "It can delete or overwrite. Under the guarded policy the person is asked first." };
  return { id: "change", label: "Changes things", title: "It creates or changes something, without deleting or overwriting." };
}

function typeOf(p) {
  if (!p || typeof p !== "object") return "any";
  if (p.enum) return p.enum.map(v => JSON.stringify(v)).join(" | ");
  if (p.const !== undefined) return JSON.stringify(p.const);
  if (p.oneOf || p.anyOf) return [...new Set((p.oneOf || p.anyOf).map(typeOf))].join(" | ");
  if (Array.isArray(p.type)) return p.type.join(" | ");
  if (p.type === "array") return `${p.items ? typeOf(p.items) : "any"}[]`;
  return p.type || "any";
}

function limits(p) {
  const said = [];
  if (p.default !== undefined) said.push(`default ${JSON.stringify(p.default)}`);
  if (p.minimum !== undefined && p.maximum !== undefined) said.push(`${p.minimum} to ${p.maximum}`);
  else if (p.minimum !== undefined) said.push(`at least ${p.minimum}`);
  else if (p.maximum !== undefined) said.push(`at most ${p.maximum}`);
  if (p.maxLength !== undefined) said.push(`up to ${p.maxLength} characters`);
  if (p.maxItems !== undefined) said.push(`up to ${p.maxItems} items`);
  return said.join(" · ");
}

const index = [];

function toolCard(tool, ctx) {
  const doc = written[tool.name] ?? {};
  const kind = kindOf(tool);
  const props = tool.inputSchema?.properties ?? {};
  const required = new Set(tool.inputSchema?.required ?? []);
  const where = { ...ctx, where: tool.name };
  if (!written[tool.name]) warn(`no words written for tool ${tool.name}`);
  const summary = doc.summary || tool.description || "";
  for (const p of Object.keys(doc.params ?? {})) if (!(p in props)) warn(`${tool.name}: the words describe a parameter the tool does not have: ${p}`);

  const names = [...Object.keys(props)].sort((a, b) => Number(required.has(b)) - Number(required.has(a)));
  const rows = names.map(name => {
    const p = props[name];
    const words = doc.params?.[name] ?? p.description ?? "";
    if (!words) warn(`${tool.name}: nothing says what parameter ${name} is`);
    const more = limits(p);
    return `<tr><td><code class="param">${esc(name)}</code>${required.has(name) ? '<span class="req">required</span>' : ""}</td><td><span class="type">${esc(typeOf(p))}</span></td><td>${inline(words, where)}${more ? `<div class="limits">${esc(more)}</div>` : ""}</td></tr>`;
  });

  const example = doc.example;
  if (example?.arguments) {
    for (const key of Object.keys(example.arguments)) if (!(key in props)) warn(`${tool.name}: the example passes a parameter the tool does not have: ${key}`);
    for (const key of required) if (!(key in example.arguments)) warn(`${tool.name}: the example leaves out the required parameter ${key}`);
  }
  const exampleHtml = example
    ? `<div class="example">${example.ask ? `<div class="ask"><span class="ask-who">You ask</span><p>${inline(example.ask, where)}</p></div>` : ""}<div class="ask-then">The agent calls <code>${esc(tool.name)}</code></div>${codeBlock(JSON.stringify(example.arguments ?? {}, null, 2), "json")}${example.result ? `<div class="ask-then">and gets back</div>${codeBlock(typeof example.result === "string" ? example.result : JSON.stringify(example.result, null, 2), typeof example.result === "string" && !/^\s*[[{]/.test(example.result) ? "text" : "json")}` : ""}</div>`
    : "";

  index.push({ t: tool.name, k: "Tool", u: toolUrl(tool.name), s: plain(inline(summary, where)), x: Object.keys(props).join(" ") });

  return `<article class="tool" id="${esc(tool.name)}" data-kind="${kind.id}">
  <header class="tool-head">
    <h3><a class="anchor" href="#${esc(tool.name)}" aria-label="Link to this tool">#</a><code>${esc(tool.name)}</code></h3>
    <span class="badge ${kind.id}" title="${esc(kind.title)}">${kind.label}</span>
    <button class="copy-name" type="button" data-copy="${esc(tool.name)}" aria-label="Copy the tool's name">Copy name</button>
  </header>
  <p class="tool-summary">${inline(summary, where)}</p>
  ${doc.details ? `<div class="tool-details">${blocks(doc.details, { ...where, heads: [], ids: new Set() })}</div>` : ""}
  ${rows.length ? `<h4>Parameters</h4><div class="table params"><table><thead><tr><th>Name</th><th>Type</th><th>What it is</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>` : '<p class="none">It takes no parameters.</p>'}
  ${doc.returns ? `<h4>What comes back</h4><p>${inline(doc.returns, where)}</p>` : ""}
  ${exampleHtml ? `<h4>Example</h4>${exampleHtml}` : ""}
  ${doc.notes?.length ? `<h4>Good to know</h4><ul class="notes">${doc.notes.map(n => `<li>${inline(n, where)}</li>`).join("")}</ul>` : ""}
  ${doc.related?.length ? `<div class="related"><span>See also</span>${doc.related.filter(r => (toolNames.has(r) ? true : (warn(`${tool.name}: "related" names a tool that does not exist: ${r}`), false))).map(r => `<a class="tool-link" href="${ctx.base}${toolUrl(r)}"><code>${esc(r)}</code></a>`).join("")}</div>` : ""}
</article>`;
}

// ---------------------------------------------------------------- building

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "assets"), { recursive: true });
for (const file of ["site.css", "site.js"]) fs.copyFileSync(path.join(src, "theme", file), path.join(out, "assets", file));
fs.writeFileSync(path.join(out, "assets", "favicon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f6bff"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect x="1.5" y="1.5" width="25" height="25" rx="7.5" fill="url(#g)"/><path d="M8 10.5 12 14l-4 3.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.5 18h5.5" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>');
fs.writeFileSync(path.join(out, ".nojekyll"), "");

const linkCtx = base => ({ base, tools: toolNames, guides, heads: [], ids: new Set(), where: "" });

// Guides
for (const name of order) {
  const g = guides.get(name);
  const ctx = { ...linkCtx("../"), where: `guides/${name}.md` };
  const body = blocks(g.body, ctx);
  const at = order.indexOf(name);
  const prev = guides.get(order[at - 1]);
  const next = guides.get(order[at + 1]);
  const section = nav.find(s => s.guides.includes(name));
  index.push({ t: g.title, k: "Guide", u: `guides/${name}.html`, s: g.summary });
  for (const h of ctx.heads) index.push({ t: h.text, k: g.title, u: `guides/${name}.html#${h.id}`, s: "" });
  page({
    file: `guides/${name}.html`,
    title: g.title,
    description: g.summary,
    active: `guide:${name}`,
    edit: `docs-src/guides/${name}.md`,
    toc: ctx.heads,
    body: `<div class="crumbs">${esc(section?.title ?? "Guides")}</div><h1>${esc(g.title)}</h1>${g.summary ? `<p class="lead">${inline(g.summary, ctx)}</p>` : ""}<div class="prose">${body}</div>
    <nav class="pager" aria-label="Next and previous page">${prev ? `<a class="pager-link prev" href="${prev.name}.html"><span>Previous</span><strong>${esc(prev.title)}</strong></a>` : "<span></span>"}${next ? `<a class="pager-link next" href="${next.name}.html"><span>Next</span><strong>${esc(next.title)}</strong></a>` : ""}</nav>`
  });
}

// Reference, by area
const filterBar = `<div class="filter" role="group" aria-label="Show"><button type="button" class="chip on" data-kind="all">All</button><button type="button" class="chip" data-kind="read">Read only</button><button type="button" class="chip" data-kind="change">Changes things</button><button type="button" class="chip" data-kind="destructive">Destructive</button></div>`;
for (const area of AREAS) {
  const mine = tools.filter(t => areaOf(t.name) === area.id);
  const ctx = linkCtx("../");
  const families = [...new Set(mine.map(t => (AREA_OF[t.name] ? area.families[0] : familyOf(t.name))))].sort((a, b) => area.families.indexOf(a) - area.families.indexOf(b));
  const toc = [];
  const sections = families.map(f => {
    const list = mine.filter(t => (AREA_OF[t.name] ? area.families[0] : familyOf(t.name)) === f);
    toc.push({ level: 2, id: `family-${f}`, text: FAMILY[f] ?? f });
    for (const t of list) toc.push({ level: 3, id: t.name, text: t.name.replace(/^ibmi\./, "") });
    return `<section class="family"><h2 id="family-${f}">${esc(FAMILY[f] ?? f)}<span class="count">${list.length}</span></h2>${list.map(t => toolCard(t, ctx)).join("\n")}</section>`;
  });
  const guide = guides.get(area.guide);
  page({
    file: `reference/${area.id}.html`,
    title: area.title,
    description: area.blurb,
    active: `area:${area.id}`,
    edit: `docs-src/tools/${area.id}.json`,
    toc,
    body: `<div class="crumbs"><a href="index.html">Tool reference</a></div><h1>${esc(area.title)}</h1><p class="lead">${esc(area.blurb)}${guide ? ` For how to use them together, read <a href="../guides/${guide.name}.html">${esc(guide.title)}</a>.` : ""}</p>${filterBar}${sections.join("\n")}`
  });
}
for (const t of tools) if (!areaOf(t.name)) warn(`tool ${t.name} belongs to no area: add its family to AREAS in scripts/build-docs.mjs`);

// Reference, all on one page
{
  const ctx = linkCtx("../");
  const counts = { read: 0, change: 0, destructive: 0 };
  for (const t of tools) counts[kindOf(t).id]++;
  const body = AREAS.map(area => {
    const mine = tools.filter(t => areaOf(t.name) === area.id);
    return `<section class="family"><h2 id="${area.id}"><a href="${area.id}.html">${esc(area.title)}</a><span class="count">${mine.length}</span></h2><p class="family-blurb">${esc(area.blurb)}</p><div class="table all-tools"><table><tbody>${mine.map(t => {
      const kind = kindOf(t);
      const words = written[t.name]?.summary || t.description || "";
      return `<tr data-kind="${kind.id}"><td><a class="tool-link" href="${area.id}.html#${esc(t.name)}"><code>${esc(t.name)}</code></a></td><td>${inline(words, { ...ctx, where: t.name })}</td><td><span class="badge ${kind.id}" title="${esc(kind.title)}">${kind.label}</span></td></tr>`;
    }).join("")}</tbody></table></div></section>`;
  }).join("\n");
  page({
    file: "reference/index.html",
    title: "All tools",
    description: `Every one of the ${tools.length} tools mcp-for-i gives an agent, by area.`,
    active: "reference",
    wide: true,
    toc: AREAS.map(a => ({ level: 2, id: a.id, text: a.title })),
    body: `<div class="crumbs">Tool reference</div><h1>All tools</h1><p class="lead">Every tool mcp-for-i gives an agent: ${tools.length} in all. ${counts.read} only read, ${counts.change} create or change something, and ${counts.destructive} can delete or overwrite. You do not call these yourself: you ask your agent in plain words and it picks the tool. This is what it has to pick from.</p>
    <div class="filter-row"><input class="tool-filter" type="search" placeholder="Filter by name or what it does" aria-label="Filter the tools">${filterBar}</div>${body}<p class="none filter-none" hidden>No tool matches.</p>`
  });
  var toolCounts = counts;
}

// Changelog: one card a version, the newest first
/** The day a version was tagged, from git when the checkout has its tags. */
function tagDay(version) {
  try {
    const day = execFileSync("git", ["log", "-1", "--format=%as", `v${version}`], { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "";
  } catch {
    return "";
  }
}
const longDay = day => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const releases = read(path.join(root, "CHANGELOG.md")).replace(/^#\s+.*\n/, "").split(/^##\s+/m).slice(1).map(part => {
  const end = part.indexOf("\n");
  const name = (end < 0 ? part : part.slice(0, end)).trim();
  const text = end < 0 ? "" : part.slice(end + 1).trim();
  const version = /\d+\.\d+\.\d+/.exec(name)?.[0] ?? "";
  const said = /\d{4}-\d{2}-\d{2}/.exec(name)?.[0] ?? "";
  return { name, text, version, day: said || (version ? tagDay(version) : ""), changes: (text.match(/^[-*]\s/gm) || []).length };
}).filter(r => r.text);
const latest = releases.find(r => r.version);
const coming = releases.find(r => !r.version);
{
  const ctx = { ...linkCtx(""), where: "CHANGELOG.md" };
  const toc = [];
  const cards = releases.map(r => {
    const id = r.version ? `v${r.version.replace(/\./g, "-")}` : "unreleased";
    toc.push({ level: 2, id, text: r.version || "Coming next" });
    const kind = r === latest ? " latest" : r.version ? "" : " next";
    const links = r.version ? `<span class="rel-links"><a href="${esc(NPM)}/v/${r.version}" target="_blank" rel="noopener">npm</a>${REPO ? `<a href="${esc(REPO)}/tree/v${r.version}" target="_blank" rel="noopener">Source</a>` : ""}</span>` : "";
    return `<section class="release${kind}" id="${id}"><header class="release-head"><h2>${r.version ? esc(r.version) : "Coming next"}</h2>${r === latest ? '<span class="rel-tag latest">Latest</span>' : r.version ? "" : '<span class="rel-tag">Not released yet</span>'}${r.day ? `<time datetime="${r.day}">${longDay(r.day)}</time>` : ""}<span class="rel-count">${r.changes} change${r.changes === 1 ? "" : "s"}</span>${links}</header><div class="prose">${blocks(r.text, { ...ctx, heads: [] })}</div></section>`;
  });
  index.push({ t: "Changelog", k: "Project", u: "changelog.html", s: "What changed in each version." });
  for (const r of releases) if (r.version) index.push({ t: `Version ${r.version}`, k: "Changelog", u: `changelog.html#v${r.version.replace(/\./g, "-")}`, s: `${r.changes} change${r.changes === 1 ? "" : "s"}${r.day ? `, ${longDay(r.day)}` : ""}` });
  page({
    file: "changelog.html",
    title: "Changelog",
    description: "What changed in each version of mcp-for-i.",
    active: "changelog",
    edit: "CHANGELOG.md",
    toc,
    body: `<div class="crumbs">Project</div><h1>Changelog</h1><p class="lead">What changed in each version, newest first. ${latest ? `The latest release is <strong>${esc(latest.version)}</strong>; update with <code>npm i -g ${esc(pkg.name)}@latest</code>.` : ""}</p><div class="releases">${cards.join("\n")}</div>`
  });
}

// Home
{
  const g = name => (guides.has(name) ? `guides/${name}.html` : "reference/index.html");
  const cards = [
    ["source", "Source and objects", "Browse libraries, read and edit members with version checks, search source, find where a file or program is used.", g("source-members")],
    ["sql", "SQL", "Run queries and changes, explain how a statement runs, stop a long one, open SQL jobs with their own settings.", g("sql")],
    ["cl", "CL commands and library list", "Run CL where it counts, with its messages back, and manage the library list the work runs under.", g("cl-commands")],
    ["ifs", "IFS and deploy", "Read and write stream files, upload and download, and sync a local project to the system.", g("ifs")],
    ["compile", "Compile", "Compile through saved actions and get the errors back as a list with member and line.", g("compile")],
    ["jobs", "Jobs and spooled files", "Find jobs, read their logs, see what a stuck job is waiting on, read spooled output.", g("jobs")],
    ["screen", "5250 screens", "Drive a green-screen session: read the screen, fill fields, press keys, while you watch it live.", g("5250")],
    ["audit", "Audit and journaling", "A tamper-evident record of every tool call, journals and receivers, the security audit journal.", g("audit-trail")]
  ];
  const steps = [
    ["Install", "One npm package, on Windows, macOS or Linux.", g("install")],
    ["Add a connection", "In the local control page. The password goes to your computer's keychain.", g("connections")],
    ["Connect your agent", "Register the server with Claude, Codex, VS Code or any MCP client.", g("connect-your-agent")],
    ["Ask", "In plain words. The agent picks the tools; you approve what changes things.", g("quick-start")]
  ];
  page({
    file: "index.html",
    title: "mcp-for-i",
    description: pkg.description,
    active: "home",
    wide: true,
    body: `<div class="glow" aria-hidden="true"></div><section class="hero">
  <div class="hero-words">
    <a class="eyebrow" href="changelog.html">${latest ? `<b>v${esc(latest.version)}</b>` : ""}Open-source MCP server for IBM i</a>
    <h1>Let your AI agent work on IBM i, <span>safely.</span></h1>
    <p class="lead">mcp-for-i runs on your computer and gives an AI agent ${tools.length} tools for your IBM i: source members, SQL, CL, the IFS, jobs, spooled files and 5250 screens. You ask in plain words. It asks you before anything is changed.</p>
    <div class="hero-actions"><a class="button primary" href="${g("quick-start")}">Quick start ${ICON.arrow}</a><a class="button" href="reference/index.html">Browse the ${tools.length} tools</a></div>
    ${codeBlock("npm i -g mcp-for-i\nmcp-for-i control", "bash")}
  </div>
  <div class="hero-show" aria-hidden="true">
    <div class="show-bar"><span></span><span></span><span></span><em>your agent</em></div>
    <div class="show-body">
      <div class="show-you">Which programs use the file ORDERS in APPLIB, and did the last compile of ORDENTRY fail?</div>
      <div class="show-call"><i class="dot read"></i><code>ibmi.objects.whereUsed</code><span>12 programs</span></div>
      <div class="show-call"><i class="dot read"></i><code>ibmi.compile.listing</code><span>2 errors</span></div>
      <div class="show-call"><i class="dot read"></i><code>ibmi.qsys.members.read</code><span>lines 140 to 168</span></div>
      <div class="show-agent">ORDERS is used by 12 programs in APPLIB. ORDENTRY failed with RNF7030 at line 152: the field CUSTNO is not defined. Want me to fix it?</div>
      <div class="show-call wait"><i class="dot change"></i><code>ibmi.qsys.members.write</code><span>waits for your yes</span></div>
    </div>
  </div>
</section>
<section class="stats">
  <div><strong>${tools.length}</strong><span>tools</span></div>
  <div><strong>${toolCounts.read}</strong><span>only read</span></div>
  <div><strong>${toolCounts.change + toolCounts.destructive}</strong><span>change something, and say so</span></div>
  <div><strong>0</strong><span>passwords in tool calls</span></div>
</section>
${latest ? `<section class="news"><div class="news-words"><strong>New in ${esc(latest.version)}${latest.day ? `, ${longDay(latest.day)}` : ""}</strong><span>${latest.changes} change${latest.changes === 1 ? "" : "s"} in this release${coming ? `, and ${coming.changes} more on the way in the next one` : ""}.</span></div><a class="button" href="changelog.html">Read the changelog ${ICON.arrow}</a></section>` : ""}
<section class="band">
  <h2>From nothing to a first answer</h2>
  <ol class="steps">${steps.map(([t, d, u], i) => `<li><a href="${u}"><span class="step-n">${i + 1}</span><strong>${t}</strong><span>${d}</span></a></li>`).join("")}</ol>
</section>
<section class="band">
  <h2>What your agent can do</h2>
  <div class="cards">${cards.map(([pic, t, d, u]) => `<a class="card" href="${u}"><span class="card-icon">${PICTURE[pic]}</span><strong>${t}</strong><span>${d}</span><em>Read the guide ${ICON.arrow}</em></a>`).join("")}</div>
</section>
<section class="band safe">
  <h2>Built to be trusted with a real system</h2>
  <div class="safe-grid">
    <div><strong>You decide what may run</strong><p>A connection can be read only, or guarded so the agent works freely in your own libraries and asks before touching anything else.</p></div>
    <div><strong>Changes ask first</strong><p>Every tool says whether it reads, changes or destroys. Under the guarded policy you see what is about to run and say yes or no.</p></div>
    <div><strong>Secrets stay put</strong><p>Passwords live in your computer's keychain. They are never tool arguments, so the agent never sees them.</p></div>
    <div><strong>Everything is recorded</strong><p>Each tool call goes into a local audit trail that is chained, so a changed or removed entry is found.</p></div>
  </div>
  <p><a class="button" href="${g("safety")}">How safety works ${ICON.arrow}</a></p>
</section>
<section class="band">
  <h2>Open source, and kept current</h2>
  <p class="sub">The code, these pages and the changelog live in one public repository. Every release rebuilds this site, so what you read matches the version you install.</p>
  <div class="open">
    ${REPO ? `<a class="card" href="${esc(REPO)}" target="_blank" rel="noopener"><span class="card-icon">${ICON.github}</span><strong>Source on GitHub</strong><span>Read the code, follow the work, open an issue or a pull request.</span><em>Open the repository ${ICON.arrow}</em></a>` : ""}
    <a class="card" href="changelog.html"><span class="card-icon">${PICTURE.jobs}</span><strong>Changelog</strong><span>What changed in each version, newest first, with what is coming next.</span><em>See the versions ${ICON.arrow}</em></a>
    <a class="card" href="${g("contributing")}"><span class="card-icon">${PICTURE.source}</span><strong>Improve the docs</strong><span>Every page has an edit link. The tool reference is built from the code, so it cannot fall behind.</span><em>How it is put together ${ICON.arrow}</em></a>
  </div>
</section>`
  });
}

fs.writeFileSync(path.join(out, "assets", "search-index.js"), `window.SEARCH_INDEX=${JSON.stringify(index)};`);

// ---------------------------------------------------------------- the report

const pages = fs.readdirSync(out, { recursive: true }).filter(f => String(f).endsWith(".html")).length;
console.log(`site/: ${pages} pages, ${tools.length} tools (${Object.keys(written).length} with words), ${order.length} guides.`);
if (problems.length) {
  const seen = [...new Set(problems)];
  console.log(`\n${seen.length} thing${seen.length === 1 ? "" : "s"} to look at:`);
  for (const p of seen.slice(0, 200)) console.log(`  - ${p}`);
  if (seen.length > 200) console.log(`  … and ${seen.length - 200} more`);
  if (strict) process.exit(1);
} else console.log("Nothing left out.");
