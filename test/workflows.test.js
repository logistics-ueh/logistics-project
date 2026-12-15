import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createUser } from "../server/auth.js";
import { createDatabase } from "../server/database.js";

const exportDirectory = await mkdtemp(path.join(os.tmpdir(), "eupor-workflow-test-"));
process.env.EXPORT_DIR = exportDirectory;
const { createEuporServer } = await import("../server/main.js");
const load = async name => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), "utf8"));

async function startServer(t) {
  const database = await createDatabase({ database: new PGlite() });
  await database.migrate();
  const password = `Eupor-Test-${randomBytes(24).toString("hex")}`;
  for (const [username, role] of [["e1.test", "E1"], ["e2.test", "E2"], ["e2.other", "E2"]]) {
    await createUser(database, { username, role, password });
  }
  const { server } = await createEuporServer({ database });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;

  async function login(username) {
    const response = await fetch(`${origin}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ username, password }) });
    const headers = { "content-type": "application/json", origin, cookie: response.headers.get("set-cookie").split(";", 1)[0],
      "x-csrf-token": (await response.json()).csrfToken };
    const post = (url, payload) => fetch(origin + url, { method: "POST", headers, body: JSON.stringify({ payload }) });
    return {
      post,
      send: async (url, payload) => {
        const answer = await post(url, payload);
        assert.equal(answer.status, 200, await answer.clone().text());
        return answer.json();
      },
      validity: async id => (await (await fetch(`${origin}/api/reports/${id}`, { headers })).json()).validity,
      csv: async id => (await post(`/api/reports/${id}/export.csv`, {})).text(),
    };
  }
  return { database, login };
}

test.after(() => rm(exportDirectory, { recursive: true, force: true }));

test("fallback advice and blocked advice are stored with every attempt", async t => {
  const { database, login } = await startServer(t);
  const e1 = await login("e1.test");
  const payload = await load("e1-du-phong");
  const used = await e1.send("/api/e1/advice", payload);
  assert.equal(used.result.origin, "fallback");
  assert.match(await e1.csv(used.reportId), /Dự phòng DP1/);

  const rejected = structuredClone(payload);
  rejected.input.profile.source.version = "3";
  rejected.input.observation.profileVersion = rejected.input.phaseReport.profileVersion = "3";
  rejected.input.profile.fallback.steps[0].greenTotalS = 99;
  rejected.input.observation.measurements[0].value = "sai";
  assert.equal((await e1.send("/api/e1/advice", rejected)).fallback.status, "rejected");

  const noAction = structuredClone(payload);
  noAction.input.profile.source.version = "4";
  noAction.input.observation.profileVersion = noAction.input.phaseReport.profileVersion = "4";
  Object.assign(noAction.input.observation.measurements[1], { value: 0, status: "measured" });
  noAction.input.profile.transitions = [];
  noAction.input.phaseReport.elapsedS = 30;
  assert.equal((await e1.send("/api/e1/advice", noAction)).errors[0].code, "NO_NORMAL_ACTION");
  const observation = await database.query("SELECT chat_luong, count(*)::int AS n FROM bo_quan_sat GROUP BY 1 ORDER BY 1");
  assert.deepEqual(observation.rows, [{ chat_luong: "received", n: 1 }, { chat_luong: "unusable", n: 2 }]);

  const attempts = await database.query(
    `SELECT t.trang_thai, x.nhanh, x.ket_qua, x.thoi_luong_s FROM lan_xet x JOIN tu_van t USING(ma_tu_van) ORDER BY t.luc_lap`);
  assert.deepEqual(attempts.rows, [
    { trang_thai: "ready", nhanh: "fallback", ket_qua: "passed", thoi_luong_s: 25 },
    { trang_thai: "blocked", nhanh: "fallback", ket_qua: "rejected", thoi_luong_s: 99 },
    { trang_thai: "blocked", nhanh: "normal", ket_qua: "rejected", thoi_luong_s: null },
  ]);
  const statuses = await database.query("SELECT tinh_trang, count(*)::int AS n FROM so_do_huong GROUP BY 1 ORDER BY 1");
  assert.deepEqual(statuses.rows, [{ tinh_trang: "invalid", n: 1 }, { tinh_trang: "measured", n: 3 }, { tinh_trang: "missing", n: 2 }]);
});

test("a published candidate set keeps its reasons and can be used by E2", async t => {
  const { database, login } = await startServer(t);
  const e1 = await login("e1.test");
  const e2 = await login("e2.test");
  const payload = await load("e1-ung-vien");
  await e1.send("/api/e1/candidates", payload);
  await e1.send("/api/e1/candidates", payload);
  assert.equal((await e2.post("/api/e1/candidates", payload)).status, 403);

  const nodes = await database.query("SELECT ma_nut, ket_luan, ly_do FROM nut_trong_tap WHERE ma_ban_tap='UT1@1' ORDER BY ma_nut");
  assert.deepEqual(nodes.rows.map(row => [row.ma_nut, row.ket_luan]), [["A", "candidate"], ["B", "excluded"], ["C", "excluded"], ["D", "candidate"]]);
  assert.ok(nodes.rows.every(row => row.ly_do));

  const changed = structuredClone(payload);
  changed.input.network.nodes[2].signalized = true;
  assert.equal((await e1.post("/api/e1/candidates", changed)).status, 409);

  const plan = await load("e2-hop-le");
  const { input } = plan;
  input.candidateSetId = "UT1";
  input.candidateSet = { id: "UT1", nodeIds: ["A", "D"], source: payload.input.candidateSet.source };
  input.requestedNodeIds = ["A"];
  for (const run of [input.baseline, input.candidates[0].trial]) run.candidateSetId = "UT1";
  const saved = await e2.send("/api/e2/plans", plan);
  assert.equal((await e2.validity(saved.reportId)).status, "current");

  // A new network version makes plans based on the old one historical.
  changed.input.network.source.version = changed.input.scope.networkVersion = "2";
  changed.input.candidateSet.source.version = "2";
  await e1.send("/api/e1/candidates", changed);
  assert.deepEqual((await e2.validity(saved.reportId)).changes.map(change => change.component), ["candidateSet", "configuration"]);
});

test("saved plans show what changed when they are opened and exported", async t => {
  const { database, login } = await startServer(t);
  const e2 = await login("e2.test");
  const other = await login("e2.other");
  const original = await load("e2-hop-le");
  const { reportId } = await e2.send("/api/e2/plans", original);
  const components = async () => (await e2.validity(reportId)).changes.map(change => change.component);
  const sendChanged = async (change, client = e2) => {
    const payload = structuredClone(original);
    change(payload.input);
    return client.send("/api/e2/plans", payload);
  };
  assert.equal((await e2.validity(reportId)).status, "current");
  assert.match(await e2.csv(reportId), /Hiện hành/);

  await sendChanged(input => { input.budget.amountVnd = 50_000_000; }, other);
  assert.deepEqual(await components(), [], "another planner's budget must not matter");

  for (const [change, expected] of [
    [input => { input.budget.amountVnd = 50_000_000; }, ["budget"]],
    [input => { input.candidates[0].cost.amountVnd = 70_000_000; }, ["price"]],
    [input => { input.candidates[0].excluded = true; }, ["constraints"]],
    [input => { input.candidates[0].required = true; input.budget.amountVnd = 10; }, ["budget", "constraints"]],
    [input => { input.candidates[0].trial.metrics.totalTimeLossVehicleS = 100; }, ["evidence", "benefit"]],
    [input => { for (const run of [input.baseline, input.candidates[0].trial]) run.conditions.baseConfigId = "bcf2"; }, ["configuration", "evidence", "evidence"]],
  ]) {
    await sendChanged(change);
    assert.deepEqual(await components(), expected);
  }
  await sendChanged(() => {});
  assert.deepEqual(await components(), [], "returning to the same data makes the plan current again");

  await sendChanged(input => { input.budget.amountVnd = 50_000_000; });
  const csv = await e2.csv(reportId);
  assert.match(csv, /Lịch sử, cần tính lại/);
  assert.match(csv, /Ngân sách: 100\.000\.000 VND → 50\.000\.000 VND/);
  const receipt = await database.query("SELECT hieu_luc_luc_xuat AS label FROM lan_xuat WHERE ma_b_cao=$1 ORDER BY luc_xuat DESC LIMIT 1", [reportId]);
  assert.equal(receipt.rows[0].label, "outdated");
  const snapshot = await database.query("SELECT ban_chup_bang->'payload'->'input'->'budget'->>'amountVnd' AS budget FROM bao_cao WHERE ma_b_cao=$1", [reportId]);
  assert.equal(snapshot.rows[0].budget, "100000000");

  await database.query("DELETE FROM eupor_request_payloads");
  const unverified = await e2.validity(reportId);
  assert.equal(unverified.status, "unverified");
  assert.ok(unverified.missing.length > 0);
});
