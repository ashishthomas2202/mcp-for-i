import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { handleTool, isVersionControlPath } from "../dist/mcp/tools.js";
import { Search } from "../dist/ibmi/Search.js";
import { Tools } from "../dist/ibmi/Tools.js";
import { IBMiContent } from "../dist/ibmi/IBMiContent.js";
import { listAuditRecords } from "../dist/mcp/audit.js";
import { PROTECTED_CONNECTION_SETTINGS } from "../dist/mcp/policy.js";

function fakeConn(overrides = {}) {
  const calls = { sql: [], commands: [], qsh: [] };
  const conn = {
    currentConnectionName: "DEV400",
    remoteFeatures: { grep: "/usr/bin/grep", find: "/usr/bin/find", ls: "/usr/bin/ls" },
    readOnlyMode: false,
    getConfig() {
      return { readOnlyMode: conn.readOnlyMode, ...(overrides.config || {}) };
    },
    validQsysName: name => /^[A-Z#@$][A-Z0-9#@$._]{0,9}$/.test(String(name).toUpperCase()),
    async runSQL(sql) {
      calls.sql.push(sql);
      return overrides.runSQL ? overrides.runSQL(sql, calls) : [];
    },
    async sendCommand(options) {
      calls.commands.push(options.command);
      return overrides.sendCommand ? overrides.sendCommand(options, calls) : { code: 0, stdout: "", stderr: "" };
    },
    async sendQsh(options) {
      calls.qsh.push(options.command);
      return overrides.sendQsh ? overrides.sendQsh(options, calls) : { code: 0, stdout: "", stderr: "" };
    },
    content: overrides.content || {},
    client: overrides.client
  };
  return { conn, calls };
}

function context(conn, policy = { profile: "power-user" }) {
  return { store: {}, activeName: "DEV400", ensureActive: async () => conn, getPolicy: () => policy };
}

const data = response => response.structuredContent.data;

// ---- system libraries ----

test("member and library tools refuse system libraries", async () => {
  const { conn, calls } = fakeConn({ content: { uploadMemberContent: async () => assert.fail("must not write") } });
  const ctx = context(conn);
  await assert.rejects(handleTool(ctx, "ibmi.qsys.members.write", { library: "QSYS", sourceFile: "QRPGLESRC", member: "A", content: "x" }), /QSYS/);
  await assert.rejects(handleTool(ctx, "ibmi.qsys.members.create", { library: "QSYS2", sourceFile: "QRPGLESRC", member: "A" }), /QSYS2/);
  await assert.rejects(handleTool(ctx, "ibmi.qsys.members.delete", { library: "QSYS", sourceFile: "QRPGLESRC", member: "A" }), /QSYS/);
  await assert.rejects(handleTool(ctx, "ibmi.qsys.members.rename", { library: "QSYS", sourceFile: "QRPGLESRC", member: "A", newMember: "B" }), /QSYS/);
  await assert.rejects(handleTool(ctx, "ibmi.qsys.libraries.create", { library: "QMYLIB" }), /reserved/);
  assert.equal(calls.sql.length + calls.commands.length, 0);
});

// ---- jobs, subsystems, spooled files, data areas, authority ----

test("jobs.list lists active jobs only unless includeNotActive is set", async () => {
  const { conn, calls } = fakeConn({ runSQL: sql => (/active_job_info/.test(sql) ? [{ JOB_NAME: "123456/DEVUSER/NIGHTLY", JOB_STATUS: "RUN" }] : [{ JOB_NAME: "123457/DEVUSER/OLDJOB", JOB_STATUS: "OUTQ" }]) });
  const ctx = context(conn);
  const active = data(await handleTool(ctx, "ibmi.jobs.list", {}));
  assert.deepEqual(active.map(row => row.jobName), ["123456/DEVUSER/NIGHTLY"]);
  assert.equal(calls.sql.length, 1);
  const all = data(await handleTool(ctx, "ibmi.jobs.list", { includeNotActive: true, userName: "devuser" }));
  assert.deepEqual(all.map(row => row.jobName), ["123456/DEVUSER/NIGHTLY", "123457/DEVUSER/OLDJOB"]);
  assert.match(calls.sql.at(-1), /job_status_filter => '\*ALL', job_user_filter => 'DEVUSER'/);
});

test("subsystems.list and subsystems.status report what the system says", async () => {
  const info = [
    { SUBSYSTEM_DESCRIPTION: "QBATCH", SUBSYSTEM_DESCRIPTION_LIBRARY: "QSYS", STATUS: "ACTIVE", CURRENT_ACTIVE_JOBS: 0, MAXIMUM_ACTIVE_JOBS: null, SUBSYSTEM_MONITOR_JOB: "000111/QSYS/QBATCH", TEXT_DESCRIPTION: "Batch" }
  ];
  const { conn, calls } = fakeConn({ runSQL: sql => (/subsystem_info/.test(sql) ? info : []) });
  const ctx = context(conn);
  const list = data(await handleTool(ctx, "ibmi.subsystems.list", {}));
  // An active subsystem with no jobs in it is still listed.
  assert.deepEqual(list, [{ subsystem: "QBATCH", library: "QSYS", status: "ACTIVE", activeJobs: 0, maximumActiveJobs: null, monitorJob: "000111/QSYS/QBATCH", text: "Batch" }]);
  assert.match(calls.sql[0], /status = 'ACTIVE'/);
  await handleTool(ctx, "ibmi.subsystems.list", { includeInactive: true });
  assert.doesNotMatch(calls.sql.at(-1), /status = 'ACTIVE'/);
  const status = data(await handleTool(ctx, "ibmi.subsystems.status", { subsystem: "qbatch" }));
  assert.equal(status.status, "ACTIVE");
  assert.equal(status.library, "QSYS");
  assert.equal(status.activeJobs, 0);
});

test("subsystems.list falls back to counting jobs where SUBSYSTEM_INFO is missing", async () => {
  const { conn } = fakeConn({
    runSQL: sql => {
      if (/subsystem_info/.test(sql)) throw new Error("SQL0204 SUBSYSTEM_INFO not found");
      return /active_job_info/.test(sql) ? [{ JOB_NAME: "1/A/B", SUBSYSTEM: "QINTER" }, { JOB_NAME: "2/A/C", SUBSYSTEM: "QINTER" }] : [];
    }
  });
  assert.deepEqual(data(await handleTool(context(conn), "ibmi.subsystems.list", {})), [{ subsystem: "QINTER", activeJobs: 2 }]);
});

test("spool.list with a user and a simple job name matches the job's name part", async () => {
  const { conn, calls } = fakeConn();
  await handleTool(context(conn), "ibmi.spool.list", { userName: "DEVUSER", jobName: "NIGHTLY" });
  assert.match(calls.sql[0], /user_name => 'DEVUSER'/);
  assert.match(calls.sql[0], /job_name like '%\/NIGHTLY'/);
});

test("dataarea.write accepts startPosition 1 for *DEC and *LGL", async () => {
  const { conn, calls } = fakeConn({ runSQL: sql => (/data_area_info/i.test(sql) ? [{ DATA_AREA_TYPE: "*DEC", LENGTH: 5, DECIMAL_POSITIONS: 2 }] : []) });
  const ctx = context(conn);
  await handleTool(ctx, "ibmi.dataarea.write", { library: "MYLIB", dataArea: "DECAREA", value: "12.5", startPosition: 1 });
  assert.match(calls.sql.at(-1), /CHGDTAARA DTAARA\(MYLIB\/DECAREA\) VALUE\(12\.5\)/);
  await assert.rejects(handleTool(ctx, "ibmi.dataarea.write", { library: "MYLIB", dataArea: "DECAREA", value: "1", startPosition: 2 }), /only valid for \*CHAR/);
});

test("authority.object.get filters the type in the query and reports the owner", async () => {
  const { conn, calls } = fakeConn({ runSQL: () => [{ OBJECT_SCHEMA: "MYLIB", OBJECT_NAME: "ORDERS", OBJECT_TYPE: "*FILE", AUTHORIZATION_NAME: "*PUBLIC", OBJECT_AUTHORITY: "*USE", OWNER: "DEVUSER", AUTHORIZATION_LIST: "APPAUTL" }] });
  const ctx = context(conn);
  const rows = data(await handleTool(ctx, "ibmi.authority.object.get", { library: "MYLIB", object: "ORDERS" }));
  assert.doesNotMatch(calls.sql[0], /object_type=/);
  assert.equal(rows[0].owner, "DEVUSER");
  assert.equal(rows[0].authorizationList, "APPAUTL");
  assert.equal("inherited" in rows[0], false);
  await handleTool(ctx, "ibmi.authority.object.get", { library: "MYLIB", object: "ORDERS", objectType: "*pgm" });
  assert.match(calls.sql[1], /object_type='\*PGM'/);
  await assert.rejects(handleTool(ctx, "ibmi.authority.object.get", { library: "MYLIB", object: "ORDERS", objectType: "x' or 1=1" }), /Invalid objectType/);
});

// ---- IFS and deploy ----

test("ifs.delete refuses a bad path before the person is asked", async () => {
  const { conn } = fakeConn();
  let asked = 0;
  const ctx = { ...context(conn, { profile: "guarded", approvalMode: "prompt", requireApprovalFor: ["ifs.delete"] }), confirm: async () => { asked += 1; return { approved: true }; }, sessionApprovals: new Set() };
  await assert.rejects(handleTool(ctx, "ibmi.ifs.delete", { path: "/home/DEVUSER/app", recursive: true }), /confirmPath|three levels/);
  assert.equal(asked, 0);
});

test("ifs.list reports a missing path and gives a file its own path", async () => {
  const content = (sendCommand) => {
    const { conn } = fakeConn({ sendCommand });
    return new IBMiContent(conn);
  };
  await assert.rejects(
    content(() => ({ code: 2, stdout: "", stderr: "ls: /home/DEVUSER/nope: No such file or directory" })).getFileList("/home/DEVUSER/nope"),
    /Cannot list \/home\/DEVUSER\/nope: .*No such file/
  );
  const files = await content(() => ({ code: 0, stdout: "-rw-r--r-- 1 devuser 0 12 Jan 01 10:00 /home/DEVUSER/app/a.txt\n", stderr: "" })).getFileList("/home/DEVUSER/app/a.txt");
  assert.deepEqual(files, [{ type: "streamfile", name: "a.txt", path: "/home/DEVUSER/app/a.txt", size: 12 }]);
});

test("IFS search output is cut on the system and says when there was more", async () => {
  const lines = Array.from({ length: 4 }, (_, i) => `/home/DEVUSER/app/f${i}.txt:1:needle`);
  const { conn, calls } = fakeConn({ sendCommand: () => ({ code: 0, stdout: lines.join("\n") + "\n", stderr: "" }) });
  const cut = await Search.searchIFS(conn, "/home/DEVUSER/app", "needle", 3);
  assert.match(calls.commands[0], /\| head -n 4$/);
  assert.equal(cut.truncated, true);
  assert.equal(cut.hits.length, 3);
  const whole = fakeConn({ sendCommand: () => ({ code: 0, stdout: `${lines[0]}\n@@mcp-for-i-rc=1\n`, stderr: "" }) });
  const all = await Search.findIFS(whole.conn, "/home/DEVUSER/app", "f0", 3);
  assert.equal(all.truncated, undefined);
  assert.equal(all.exitCode, 1);
  assert.equal(all.hits.length, 1);
});

test("version-control folders are never part of a deploy", () => {
  for (const p of [".git/config", "src/.git/HEAD", ".svn/entries", "a\\.hg\\store"]) assert.equal(isVersionControlPath(p), true, p);
  for (const p of [".gitignore", "src/git/a.txt", ".github/workflows/ci.yml", "a.git.txt"]) assert.equal(isVersionControlPath(p), false, p);
});

test("deploy.sync leaves .git alone on both sides and a dry run asks nobody", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mcp-sync-"));
  try {
    await fs.mkdir(path.join(dir, ".git"));
    await fs.writeFile(path.join(dir, ".git", "config"), "x");
    await fs.writeFile(path.join(dir, "main.rpgle"), "**free");
    const { conn } = fakeConn({
      sendCommand: ({ command }) => {
        if (/^test -d/.test(command)) return { code: 0, stdout: "", stderr: "" };
        if (/-type f/.test(command)) return { code: 0, stdout: "/home/DEVUSER/app/.git/HEAD\n/home/DEVUSER/app/old.txt\n", stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      }
    });
    conn.readOnlyMode = true;
    const ctx = { ...context(conn, { profile: "read-only" }), guardLocal: undefined };
    const plan = data(await handleTool(ctx, "ibmi.deploy.sync", { localPath: dir, remotePath: "/home/DEVUSER/app", dryRun: true, deleteExtraRemote: true, allowLocalRoots: [dir] }));
    assert.deepEqual(plan.planned.upload, ["main.rpgle"]);
    assert.deepEqual(plan.planned.delete, ["old.txt"]);
    await assert.rejects(handleTool(ctx, "ibmi.deploy.sync", { localPath: dir, remotePath: "/home/DEVUSER/app" }), /read-only/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("deploy.uploadDirectory reports the files that failed", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mcp-up-"));
  try {
    const client = {
      putDirectory: async (_local, _remote, options) => {
        options.tick(path.join(dir, "a.txt"), "/r/a.txt", null);
        options.tick(path.join(dir, "b.txt"), "/r/b.txt", new Error("Permission denied"));
        return false;
      }
    };
    const { conn } = fakeConn({ client });
    const response = await handleTool(context(conn), "ibmi.deploy.uploadDirectory", { localPath: dir, remotePath: "/home/DEVUSER/app" });
    assert.equal(response.isError, true);
    assert.equal(data(response).uploaded, 1);
    assert.match(data(response).failed[0].message, /Permission denied/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// ---- source, library list, CL, SQL ----

test("search.members keeps its hits when more than 1000 members are named", async () => {
  const members = Array.from({ length: 1001 }, (_, i) => `M${i}`);
  const { conn } = fakeConn({ sendCommand: () => ({ code: 0, stdout: "M7.MBR:3:needle here\nOTHER.MBR:1:needle\n", stderr: "" }) });
  const found = await Search.searchMembersTerms(conn, "MYLIB", "QRPGLESRC", ["needle"], members);
  assert.deepEqual(found.hits.map(hit => hit.path), ["M7.MBR"]);
});

test("libl.add starts from the job's real list when none is saved", async () => {
  const saved = [];
  const { conn } = fakeConn({ runSQL: sql => (/library_list_info/.test(sql) ? [{ SYSTEM_SCHEMA_NAME: "QGPL" }, { SYSTEM_SCHEMA_NAME: "APPLIB" }] : []) });
  conn.setConfig = () => {};
  const ctx = {
    ...context(conn),
    store: {
      getConnection: async () => ({ name: "DEV400", settings: {} }),
      upsertConnection: async c => saved.push(c.settings.libraryList)
    }
  };
  await handleTool(ctx, "ibmi.libl.add", { library: "devlib" });
  assert.deepEqual(saved.at(-1), ["QGPL", "APPLIB", "DEVLIB"]);
});

test("a qsh or pase command that runs past its time is a result, not a thrown error", async () => {
  const { conn } = fakeConn({ sendCommand: () => new Promise(() => {}) });
  const response = data(await handleTool(context(conn), "ibmi.cl.run", { command: "sleep 60", environment: "pase", timeoutMs: 1000 }));
  assert.equal(response.ok, false);
  assert.match(response.stderr, /timed out after 1000ms.*may still be running/);
});

test("debug.status sees a listener on either address family", async () => {
  const { conn, calls } = fakeConn({ runSQL: () => [{ JOB_NAME: "000222/QDBGSRV/QB5ROUTER" }] });
  const status = data(await handleTool(context(conn), "ibmi.debug.status", {}));
  assert.equal(status.running, true);
  assert.match(calls.sql[0], /remote_address in \('0\.0\.0\.0', '::'\)/);
});

// ---- settings and small things ----

test("a home-folder key path is expanded", () => {
  assert.equal(Tools.expandHome("~/.ssh/id_ed25519"), path.join(os.homedir(), ".ssh/id_ed25519"));
  assert.equal(Tools.expandHome("~"), os.homedir());
  assert.equal(Tools.expandHome("/keys/id"), "/keys/id");
  assert.equal(Tools.expandHome("~other/key"), "~other/key");
});

test("audit.list refuses a since that is not a date", async () => {
  await assert.rejects(listAuditRecords({ since: "last tuesday-ish" }), /Invalid since/);
});

test("connections.delete reports a connection that is not there", async () => {
  const { conn } = fakeConn();
  const ctx = { ...context(conn), store: { getConnection: async () => undefined }, disconnect: async () => assert.fail("must not disconnect") };
  await assert.rejects(handleTool(ctx, "ibmi.connections.delete", { name: "NOPE" }), /Connection NOPE not found/);
});

test("an agent may not change the SQL transport", () => {
  assert.ok(PROTECTED_CONNECTION_SETTINGS.includes("sqlTransport"));
});
