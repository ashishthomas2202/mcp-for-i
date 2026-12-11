---
title: Agent skills
summary: The skill packs that teach an agent how to work through mcp-for-i, what each one covers, and how to install and update them.
---

The tools tell an agent what it can do on an IBM i. Skills tell it how to go about it: which tool to call first, how to find a member without guessing, how to compile the right object type, what to do when a guarded operation is declined, and how to clean up afterwards. mcp-for-i ships two skill packs in its `skills` folder.

## What a skill is

A skill is a folder with a `SKILL.md` file: a short Markdown runbook with a header that gives its `name` and a `description` of when to use it. Agents that support skills read the description up front and load the rest only when a task matches, so a skill costs little until it is needed. A skill can carry extra files (here, a `references` folder) that the agent opens when the runbook points to them.

Skills hold no code and no credentials. They change how the agent plans its tool calls, not what the tools are allowed to do: every policy and approval check in mcp-for-i still applies.

The `skills` folder holds:

| File or folder | What it is |
|---|---|
| `manifest.json` | The list of skill packs, with an id, folder and description each |
| `ibmi-mcp-operations/` | Workflow skill for connect, compile, diagnosis and procedure calls |
| `ibmi-mcp-universal/` | Agent-neutral playbooks across the whole tool set |
| `skills.md` | The same guidance as one runbook, for agents without skill support |
| `README.md` | A short index |

Each pack also has `agents/openai.yaml`, which gives a display name, short description and default prompt for agents that read that format.

## ibmi-mcp-operations

Use it for build work: getting a program to compile and run without trial and error. It teaches the agent to:

- start from a clean session: reconnect, then set the library list and current library before any compile ([ibmi.libl.set](tool:ibmi.libl.set));
- resolve members exactly, including dotted member names, by their path `/QSYS.LIB/MYLIB.LIB/QRPGLESRC.FILE/ORDERS.MBR` with [ibmi.resolve.path](tool:ibmi.resolve.path), instead of trusting display labels;
- save one filter per library and source type with [ibmi.filters.save](tool:ibmi.filters.save);
- copy source without touching the original, with a fallback when `CPYSRCF` rejects a member name, and check the source type after the copy;
- choose the compile from the source: `CRTBNDRPG` for an RPGLE program with a main procedure, a `*MODULE` and then a `*SRVPGM` for `NOMAIN` source, `CRTSQLRPGI` for SQLRPGLE (with `RPGPPOPT(*LVL2)` for nested `/COPY`);
- diagnose failures one cause at a time: authority (compile into your own library), `*LIBL` lookups (find the missing object, add its library), binding (bind directories and service programs on the library list);
- list and call procedures exported from a service program, through an SQL wrapper function when needed.

## ibmi-mcp-universal

Use it for any task, with any agent. Its `SKILL.md` sets the core rules and points to five references:

| Reference | What it covers |
|---|---|
| `tool-groups.md` | Which tools belong to which kind of job: session, QSYS source, IFS and deploy, SQL and CL, operations control, audit and journaling, 5250 |
| `playbooks.md` | Call order for common tasks: session preflight, a source edit cycle, IFS and deploy checks, SQL and CL diagnosis, operations control, audit and compliance, an interactive 5250 flow |
| `error-recovery.md` | What to do for common failures: guarded policy blocks, listing errors on older releases, authority errors, dropped sessions, missing SQL services |
| `safety-and-cleanup.md` | Read before write, approvals, naming of temporary objects, the cleanup order |
| `agent-execution-contract.md` | How to state a task, call tools, read results, retry, and report at the end |

The rules it gives the agent:

- Pass `connectionName` on every call after connecting.
- Assume the guarded policy: the person confirms writes in their client. If they decline, stop and ask; never route around it.
- Read and verify before writing.
- Work in uniquely named temporary space (a library such as `MCPQ12345`, an IFS folder under `/tmp`), and remove it at the end.
- Capture the exact error text, and fix that class of problem before retrying.

## The single runbook

`skills.md` puts the same guidance in one file for agents that have no skill support; paste it into the agent's instructions or project notes. It adds:

- task levels, from read-only (L0) to production risk (L3), and the rule to use the lowest level that does the job;
- verification tiers: by default one check before and one after on the objects touched, and full regression only when asked;
- a fixed order for finding an unclear target: library, source file, member, then `ibmi.resolve.path`, and only then read or write;
- an output contract: what changed, the evidence, what was cleaned up, open issues.

## Installing and updating

The control plane keeps the skills folder up to date. Open it with `mcp-for-i control` and go to the **Runtime** tab:

1. The **Skills** row shows the installed branch and commit, the latest commit, and a badge: latest, update available, not installed, or unknown.
2. Under **Skills source**, set the repository URL and branch if you use your own copy. The defaults point at the published skills repository, branch `main`. The values are remembered in the browser.
3. Press **Install skills** (or **Update skills**). The job's progress shows in the page.

What the update does, in the `skills` folder of the mcp-for-i installation:

- No `skills` folder: `git clone --depth 1` of the chosen branch.
- A `skills` folder that is a git clone: switch its remote if the repository changed, then fetch, check out the branch and fast-forward.
- A `skills` folder that is not a git clone (for example the copy that comes with the npm package): it is renamed to `skills.backup-<time>` and the repository is cloned in its place. If the clone fails, the old folder is put back.
- In a source checkout of mcp-for-i the `skills` folder is part of the checkout, so the update is refused. Update it with `git pull` in the checkout.

The repository URL must be `https://`, `ssh://` or `user@host:path`; other forms are refused, as are branch names that git would not accept. The environment variables `MCP_FOR_I_SKILLS_REPO` and `MCP_FOR_I_SKILLS_BRANCH` set the defaults the control plane uses when the page sends none.

> **Note** An npm installation of mcp-for-i includes the skills folder as it was when that version was published. It is not a git clone, so the Runtime tab cannot tell whether it is the latest and shows the badge "unknown" until you update it from the repository.

### Making your agent use them

The update puts the skills on disk; it does not register them with your agent. Point the agent at them the way it loads skills:

- Agents with skill support: copy or link the `ibmi-mcp-operations` and `ibmi-mcp-universal` folders into the folder your agent reads skills from (see its documentation). Link rather than copy if you want updates to reach the agent without copying again.
- Other agents: add `skills/skills.md` to the agent's instructions or project notes.

## When skills help

- Agents new to IBM i, which otherwise guess member names, compile with the wrong command or run broad retries.
- Write work under the guarded policy: the skill tells the agent to stop and ask when you decline, not to try another route.
- Long or multi-step tasks, where the output contract gives you a report you can check.
- Teams with several agents, so each one follows the same order of work and cleanup.

They matter less for a single read, such as one query or one screen. A skill never grants anything: what the agent may do is still set by the connection's policy.

> **Note** Some examples in the skill files show `approve: true` on writes. That flag counts only when the connection's `approvalMode` is `"agent"`; under the default prompt mode you approve in your MCP client, as the skills' own rules say.
