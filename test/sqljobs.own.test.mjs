import test from "node:test";
import assert from "node:assert/strict";
import { IBMiClient } from "../dist/ibmi/client.js";
import { sqlJobJdbc } from "../dist/ibmi/sqlJob.js";

/** A fake Mapepire job that records its statements and what was asked to be traced. */
function fakeJob(name, traced = "") {
  const job = {
    jobName: name,
    mode: "daemon",
    closed: false,
    statements: [],
    levels: [],
    isAlive() { return !job.closed; },
    async run(sql) {
      job.statements.push(sql);
      return { rows: [] };
    },
    async trace(level) { job.levels.push(level); },
    async traceData() { return traced; },
    async close() { job.closed = true; }
  };
  return job;
}

function connectedClient(config, factory) {
  const client = new IBMiClient({ name: "t", host: "h", port: 22, username: "u", sqlTransport: "mapepire", ...config }, { sqlJobFactory: factory });
  client.client = { async execCommand() { return { code: 0, signal: null, stdout: "", stderr: "" }; }, dispose() {} };
  client.connection = { name: "t", host: "h", port: 22, username: "u", password: "pw" };
  return client;
}

test("settings of a job of its own become JDBC properties, and bad ones are refused", () => {
  const { settings, jdbc } = sqlJobJdbc({ naming: "sql", libraries: ["mylib", "QGPL"], isolation: "read uncommitted", autoCommit: false });
  assert.equal(jdbc.naming, "sql");
  assert.equal(jdbc["transaction isolation"], "read uncommitted");
  assert.equal(jdbc["auto commit"], "false");
  assert.deepEqual(jdbc.libraries, ["MYLIB", "QGPL"]);
  assert.deepEqual(settings.libraries, ["MYLIB", "QGPL"]);
  assert.throws(() => sqlJobJdbc({ isolation: "sometimes" }), /Unknown isolation/);
  assert.throws(() => sqlJobJdbc({ libraries: ["BAD NAME;"] }));
});

test("a job of its own opens with its settings and runs apart from the connection's job", async () => {
  const opened = [];
  const client = connectedClient({ libraryList: ["APPLIB"] }, async request => {
    const job = fakeJob(`00000${opened.length + 1}/QUSER/QZDASOINIT`);
    opened.push({ request, job });
    return job;
  });
  client.openSqlJob("Mine", { naming: "sql", libraries: ["MYLIB"], isolation: "none", autoCommit: true });
  assert.throws(() => client.openSqlJob("Mine", {}), /already open/);
  assert.throws(() => client.openSqlJob("bad;name", {}), /job name/);
  assert.equal(client.listSqlJobs()[0].started, false);

  await client.runSQL("select 1 from sysibm.sysdummy1", { job: "Mine" });
  assert.equal(opened.length, 1);
  assert.equal(opened[0].request.jdbc.naming, "sql");
  assert.deepEqual(opened[0].request.jdbc.libraries, ["MYLIB"]);
  // The connection's saved library list is not laid over a job that brought its own.
  assert.ok(!opened[0].job.statements.some(sql => /CHGLIBL|ADDLIBLE/i.test(sql)));
  assert.equal(client.listSqlJobs()[0].jobName, "000001/QUSER/QZDASOINIT");

  await client.runSQL("select 2 from sysibm.sysdummy1");
  assert.equal(opened.length, 2);
  assert.equal(opened[1].request.jdbc, undefined);
  assert.ok(!opened[0].job.statements.some(sql => /select 2/.test(sql)));

  await assert.rejects(client.runSQL("select 1 from sysibm.sysdummy1", { job: "Other" }), /No SQL job named Other/);
  assert.equal(await client.closeSqlJob("Mine"), true);
  assert.equal(opened[0].job.closed, true);
  assert.equal(await client.closeSqlJob("Mine"), false);
  assert.deepEqual(client.listSqlJobs(), []);
});

test("disconnect ends the jobs opened beside the connection's own", async () => {
  const jobs = [];
  const client = connectedClient({}, async () => {
    const job = fakeJob("000009/QUSER/QZDASOINIT");
    jobs.push(job);
    return job;
  });
  client.openSqlJob("One", {});
  await client.runSQL("select 1 from sysibm.sysdummy1", { job: "One" });
  await client.disconnect();
  assert.equal(jobs[0].closed, true);
  assert.deepEqual(client.listSqlJobs(), []);
});

test("trace: the level is set in the job asked for, and the trace is handed back", async () => {
  const jobs = [];
  const client = connectedClient({}, async () => {
    const job = fakeJob("000007/QUSER/QZDASOINIT", "a line of trace");
    jobs.push(job);
    return job;
  });
  const got = await client.traceSQL({ level: "ON" });
  assert.deepEqual(jobs[0].levels, ["ON"]);
  assert.equal(got.data, "a line of trace");
  assert.equal((await client.traceSQL()).data, "a line of trace");
  assert.deepEqual(jobs[0].levels, ["ON"]);
});

test("trace: a shared server that keeps its trace to itself is said plainly", async () => {
  const client = connectedClient({}, async () => fakeJob("000008/QUSER/QZDASOINIT", "<prohibited>"));
  await assert.rejects(client.traceSQL({ level: "ON" }), /does not give out its trace/);
});
