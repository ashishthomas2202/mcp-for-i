import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getTools } from "../dist/mcp/tools.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the generated tool help matches the documentation", () => {
  const run = spawnSync(process.execPath, ["scripts/gen-tool-help.mjs", "--check"], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr || run.stdout);
});

test("every tool parameter an agent sees has a description", () => {
  const missing = [];
  for (const tool of getTools()) {
    for (const [name, schema] of Object.entries(tool.inputSchema?.properties || {})) {
      if (!schema?.description) missing.push(`${tool.name}.${name}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("every tool says what it does in a full sentence", () => {
  const terse = getTools().filter(tool => String(tool.description || "").trim().split(/\s+/).length < 4).map(tool => `${tool.name}: ${tool.description}`);
  assert.deepEqual(terse, []);
});

test("approve is described as it works, not as a way to approve", () => {
  for (const tool of getTools()) {
    const approve = tool.inputSchema?.properties?.approve;
    if (!approve) continue;
    assert.doesNotMatch(approve.description, /^Set true to approve/i, tool.name);
    assert.match(approve.description, /approvalMode/, tool.name);
  }
});
