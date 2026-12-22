import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
      csv: async (id, table = "result") => (await post(`/api/reports/${id}/export.csv?table=${table}`, {})).text(),
      report: async id => (await fetch(`${origin}/api/reports/${id}`, { headers })).json(),
      history: async code => (await (await fetch(`${origin}/api/history?q=${encodeURIComponent(code)}`, { headers })).json()).reports,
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

  const nodes = await database.query("SELECT ma_nut, ket_luan, ly_do FROM nut_trong_tap WHERE ma_ban_tap='UT3@1' ORDER BY ma_nut");
  assert.deepEqual(nodes.rows.map(row => [row.ma_nut, row.ket_luan]), [...["A", "B", "C", "D"].map(nodeId => [nodeId, "candidate"]), ["E", "excluded"], ["F", "excluded"]]);
  assert.ok(nodes.rows.every(row => row.ly_do));

  const changed = structuredClone(payload);
  changed.input.network.nodes[5].signalized = true;
  assert.equal((await e1.post("/api/e1/candidates", changed)).status, 409);

  // The shipped four-node sample must work on the set that E1 published, without edits.
  const saved = await e2.send("/api/e2/plans", await load("e2-nhieu-nut"));
  assert.deepEqual((await database.query("SELECT ma_nut FROM nut_trong_tap WHERE ma_ban_tap='UT3@1' AND ket_luan='excluded' ORDER BY ma_nut")).rows.map(row => row.ma_nut), ["E", "F"]);
  assert.equal((await e2.validity(saved.reportId)).status, "current");

  // A new network version makes plans based on the old one historical.
  changed.input.network.source.version = changed.input.scope.networkVersion = "2";
  changed.input.candidateSet.source.version = "2";
  await e1.send("/api/e1/candidates", changed);
  assert.deepEqual((await e2.validity(saved.reportId)).changes.map(change => change.component), ["candidateSet", "configuration"]);

  // E2 may come first. E1 must still publish the set, and a different network for a published set is still refused.
  const other = await startServer(t);
  const [firstE1, firstE2] = [await other.login("e1.test"), await other.login("e2.test")];
  const early = await firstE2.send("/api/e2/plans", await load("e2-nhieu-nut"));
  await firstE1.send("/api/e1/candidates", payload);
  await firstE1.send("/api/e1/candidates", payload);
  assert.deepEqual((await other.database.query("SELECT ma_ban_hs, pham_vi, (SELECT count(*)::int FROM nut_trong_tap n WHERE n.ma_ban_tap=t.ma_ban_tap) AS nodes FROM tap_ung_vien t WHERE ma_ban_tap='UT3@1'")).rows,
    [{ ma_ban_hs: "MANG3@1", pham_vi: "KHU-MAU", nodes: 6 }]);
  assert.equal((await firstE2.validity(early.reportId)).status, "current");
  const renamed = structuredClone(payload);
  renamed.input.network.id = renamed.input.scope.networkId = "MANG9";
  assert.notEqual((await firstE1.post("/api/e1/candidates", renamed)).status, 500);
  assert.equal((await other.database.query("SELECT ma_ban_hs FROM tap_ung_vien WHERE ma_ban_tap='UT3@1'")).rows[0].ma_ban_hs, "MANG3@1");
  await firstE1.send("/api/e1/candidates", changed);
  assert.equal((await firstE2.validity(early.reportId)).status, "outdated");
});

test("group runs decide the plan, are exported and mark older plans when they change", async t => {
  const { database, login } = await startServer(t);
  const e2 = await login("e2.test");
  const payload = await load("e2-nhieu-nut");
  const first = await e2.send("/api/e2/plans", payload);
  assert.deepEqual(first.result.selectedNodeIds, ["A", "D"]);
  assert.equal((await e2.validity(first.reportId)).status, "current");
  assert.match(await e2.csv(first.reportId), /"20","Lần chạy cả nhóm"/);
  assert.match(await e2.csv(first.reportId, "comparison"), /"THU4-AD","Thử cả nhóm","A \+ D","G4-A \+ G4-D"/);
  assert.match((await database.query("SELECT gia_dinh FROM phuong_an WHERE ma_yc=$1", [first.requestId])).rows[0].gia_dinh, /^group/);

  const { trial } = payload.input.groupTrials.find(group => group.nodeIds.join("") === "AD");
  trial.metrics.totalTimeLossVehicleS += 20000;
  const second = await e2.send("/api/e2/plans", payload);
  assert.deepEqual(second.versionNotices.map(notice => notice.recordId), ["THU4-AD"]);
  assert.deepEqual((await e2.validity(first.reportId)).changes.map(change => change.label), ["Lần chạy cả nhóm"]);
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

// Four nodes with assumed single-node evidence and no group runs.
const addedSample = "../test/fixtures/e2-cong-tung-nut";
const manifest = JSON.parse(await readFile(new URL("../data/manifest.json", import.meta.url), "utf8"));
const routeOf = ({ caseId, role }) => role === "E2" ? "/api/e2/plans" : caseId === "e1-ung-vien" ? "/api/e1/candidates" : "/api/e1/advice";

test("every sample case gives the documented result and a readable saved report", async t => {
  const { login } = await startServer(t);
  const clients = { E1: await login("e1.test"), E2: await login("e2.test") };
  for (const entry of manifest.cases) {
    const client = clients[entry.role];
    const output = await client.send(routeOf(entry), await load(entry.caseId));
    const { status, result, errors } = entry.expected;
    assert.equal(output.status, status, entry.caseId);
    for (const [key, value] of Object.entries(result ?? {})) {
      const actual = key === "benefitVehicleS" ? output.result.benefits[0][key] : output.result[key];
      assert.deepEqual(actual, value, `${entry.caseId} ${key}`);
    }
    for (const [index, error] of (errors ?? []).entries()) {
      assert.deepEqual([output.errors[index].code, output.errors[index].path], [error.code, error.path], entry.caseId);
    }
    assert.deepEqual(output.versionNotices, entry.caseId === "e1-ung-vien" ? undefined : [], entry.caseId);
    const saved = await client.report(output.reportId);
    assert.equal(saved.report.ma_yc, output.requestId);
    assert.ok(saved.report.ban_chup_bang.response.stage);
  }
});

test("counts and other clocks are kept without being mixed into the queue rule", async t => {
  const { database, login } = await startServer(t);
  const e1 = await login("e1.test");
  const counted = await e1.send("/api/e1/advice", await load("e1-so-dem"));
  assert.match(counted.errors[0].message, /số đếm/);
  assert.deepEqual(counted.queueSummary, [{ phaseId: "P1", observedTotal: 8, missingDirectionIds: ["H2"] },
    { phaseId: "P2", observedTotal: 0, missingDirectionIds: ["H2"] }]);
  const row = (await database.query("SELECT loai_do, gia_tri::float8 AS value, dinh_nghia FROM so_do_huong WHERE loai_do='count'")).rows[0];
  assert.deepEqual(row, { loai_do: "count", value: 14, dinh_nghia: "passed_stop_line/300s" });
  assert.equal((await database.query("SELECT nguon_den FROM cau_hinh_nut WHERE ma_ban_hs='HS3@1'")).rows[0].nguon_den, "Khai báo trong hồ sơ");

  const simulated = await load("e1-dong-ho-mo-phong");
  assert.equal((await e1.send("/api/e1/advice", simulated)).result.quality.observationAgeS, 3);
  assert.deepEqual((await database.query("SELECT DISTINCT co_so_gio FROM bo_quan_sat ORDER BY 1")).rows.map(item => item.co_so_gio), ["SIM:RUN1", "UTC"]);
  simulated.input.phaseReport.timeBase = "SIM:RUN2";
  const mixed = await e1.send("/api/e1/advice", simulated);
  assert.deepEqual(mixed.errors.map(error => error.code), ["TIME_BASE_MISMATCH"]);
  assert.equal(mixed.fallback.status, "not_eligible");

  const noSignal = await load("e1-so-dem");
  noSignal.input.profile.signalized = false;
  assert.equal((await e1.send("/api/e1/profile/check", noSignal)).errors[0].path, "/input/profile/signalized");
});

test("blocked requests keep their evidence in D3 to D7", async t => {
  const { database, login } = await startServer(t);
  const planner = await login("e2.other");
  const malformed = await load("e2-nhieu-nut");
  malformed.input.groupTrials[0].trial.upgrades = "bad";
  malformed.input.groupTrials[1].trial.upgrades = [null];
  const unusable = await planner.send("/api/e2/plans", malformed);
  assert.equal(unusable.status, "blocked");
  assert.equal((await planner.report(unusable.reportId)).report.ma_b_cao, unusable.reportId);
  const e1 = await login("e1.test");
  const e2 = await login("e2.test");
  const foreign = await load("e1-hop-le");
  foreign.input.observation.nodeId = "B";
  foreign.input.observation.source = {};
  const blocked = await e1.send("/api/e1/advice", foreign);
  const advice = await database.query(
    `SELECT t.trang_thai, b.ma_ban_hs, b.ma_nut FROM tu_van t JOIN bo_quan_sat b USING(ma_ban_qs) WHERE t.ma_yc=$1`, [blocked.requestId]);
  assert.deepEqual(advice.rows, [{ trang_thai: "blocked", ma_ban_hs: null, ma_nut: "B" }]);

  const seed = await e2.send("/api/e2/compare/check", await load("e2-lech-seed"));
  const pairs = await database.query("SELECT trang_thai, ket_qua_dieu_kien, ly_do FROM doi_chung WHERE ma_yc=$1 ORDER BY phien_ban", [seed.requestId]);
  assert.deepEqual(pairs.rows.map(row => [row.trang_thai, row.ket_qua_dieu_kien]), [["pending_check", "pending"], ["rejected", "failed"]]);
  assert.match(pairs.rows[1].ly_do, /seed/);

  const partial = await load("../test/fixtures/e2-cong-thieu-doi-chung");
  partial.input.candidates[0].cost.amountVnd = null;
  const plan = await e2.send("/api/e2/plans", partial);
  assert.equal(plan.status, "blocked");
  const readiness = await database.query(
    "SELECT ma_nut, san_sang, loi_ich_s::float8 AS value FROM loi_ich_nut JOIN bo_loi_ich USING(ma_ban_li) WHERE ma_yc=$1 ORDER BY ma_nut", [plan.requestId]);
  assert.deepEqual(readiness.rows, [{ ma_nut: "A", san_sang: "ready", value: 30 }, { ma_nut: "B", san_sang: "ready", value: 22 },
    { ma_nut: "C", san_sang: "ready", value: 45 }, { ma_nut: "D", san_sang: "missing", value: null }]);
  const conditions = await database.query(
    "SELECT d.trang_thai, b.ma_nut, b.gia_vnd::float8 AS price, b.chat_luong FROM dieu_kien_dt d JOIN bao_gia b USING(ma_ban_dk) WHERE d.ma_yc=$1 ORDER BY 2", [plan.requestId]);
  assert.deepEqual(conditions.rows[0], { trang_thai: "has_errors", ma_nut: "A", price: null, chat_luong: "invalid" });
  const blockedPlan = (await e2.report(plan.reportId)).report;
  assert.deepEqual((await database.query("SELECT ma_ban_pa, trang_thai, tong_gia_vnd FROM phuong_an WHERE ma_yc=$1", [plan.requestId])).rows,
    [{ ma_ban_pa: blockedPlan.ma_ban_pa, trang_thai: "blocked", tong_gia_vnd: null }]);
  assert.deepEqual((await e2.history(`${blockedPlan.ma_ban_pa}@1`)).map(row => row.ma_b_cao), [plan.reportId]);

  // Values that cannot be used must not turn a blocked request into a server error.
  for (const change of [
    input => { input.candidates = [null, { nodeId: 5 }]; }, input => { input.baseline = "x"; },
    input => { input.baseline.metrics.expected = 1e300; input.candidates[0].trial.metrics = { freight: "x" }; },
    input => { input.baseline.conditions.seed = 2 ** 40; }, input => { input.candidates.push(structuredClone(input.candidates[0])); },
    input => { input.candidateSet.nodeIds = ["A", "B"]; }, input => { input.budget = null; },
    input => { input.candidates[0].required = input.candidates[0].excluded = true; },
  ]) {
    const payload = await load(addedSample);
    change(payload.input);
    assert.equal((await e2.send("/api/e2/plans", payload)).status, "blocked", change.toString());
  }
  for (const change of [
    input => { input.observation.measurements = [null, { metric: "count", directionId: "H1", value: 1e300 }]; },
    input => { input.phaseReport = null; }, input => { input.phaseReport.elapsedS = 1e12; }, input => { input.profile = null; },
    input => { input.observation.timeBase = 7; }, input => { input.observation.nodeId = 3; },
  ]) {
    const payload = await load("e1-hop-le");
    change(payload.input);
    assert.equal((await e1.send("/api/e1/advice", payload)).status, "blocked", change.toString());
  }
});

test("a reused id and version is reported and the first copy stays", async t => {
  const { login } = await startServer(t);
  const e1 = await login("e1.test");
  const e2 = await login("e2.test");
  const first = await load("e1-hop-le");
  const saved = await e1.send("/api/e1/advice", first);
  const changed = structuredClone(first);
  changed.input.observation.measurements[1].value = 9;
  assert.deepEqual((await e1.send("/api/e1/advice", changed)).versionNotices.map(notice => notice.recordId), ["QS1"]);
  assert.deepEqual((await e1.send("/api/e1/advice", first)).versionNotices, []);
  assert.equal((await e1.report(saved.reportId)).report.ban_chup_bang.payload.input.observation.measurements[1].value, 0);

  const plan = await load("e2-hop-le");
  await e2.send("/api/e2/plans", plan);
  plan.input.candidates[0].trial.metrics.totalTimeLossVehicleS = 95;
  plan.input.budget.amountVnd += 1;
  assert.deepEqual((await e2.send("/api/e2/plans", plan)).versionNotices.map(notice => notice.recordId), ["Khai báo ngân sách giả định I1", "THU1"]);
});

test("saved results are found by code and exported with their evidence", async t => {
  const { login } = await startServer(t);
  const e1 = await login("e1.test");
  const e2 = await login("e2.test");
  const other = await login("e2.other");
  const advice = await e1.send("/api/e1/advice", await load("e1-hop-le"));
  const blocked = await e1.send("/api/e1/advice", await load("e1-so-dem"));
  const plan = await e2.send("/api/e2/plans", await load(addedSample));
  const found = async (client, code) => (await client.history(code)).map(row => row.ma_b_cao);
  assert.deepEqual(await found(e1, "qs1-so-dem"), [blocked.reportId]);
  const { report, tables } = await e1.report(advice.reportId);
  assert.deepEqual(tables, ["result", "observation"]);
  assert.deepEqual(await found(e1, report.ma_tu_van), [advice.reportId]);
  const savedPlan = await e2.report(plan.reportId);
  assert.deepEqual(savedPlan.tables, ["result", "comparison"]);
  assert.deepEqual(await found(e2, `${savedPlan.report.ma_ban_pa}@${savedPlan.report.ban_phuong_an}`), [plan.reportId]);
  assert.deepEqual(await found(other, plan.reportId), []);
  assert.deepEqual(await found(e1, "không có mã này"), []);

  assert.match(await e1.csv(blocked.reportId, "observation"), /"H2","Số đếm","14","xe","300"/);
  const comparison = await e2.csv(plan.reportId, "comparison");
  assert.match(comparison, /"THU3-A","Thử","A","G-A","Xe hàng","30","30","392"/);
  assert.equal((await e1.post(`/api/reports/${blocked.reportId}/export.csv`, {})).status, 409);
  assert.equal((await e1.post(`/api/reports/${advice.reportId}/export.csv?table=comparison`, {})).status, 409);
});

test("another currency is blocked in D7 and the independent check reaches the CSV file", async t => {
  const { database, login } = await startServer(t);
  const e2 = await login("e2.test");
  const payload = await load("e2-hop-le");
  const small = await e2.send("/api/e2/plans", payload);
  assert.match(await e2.csv(small.reportId), /"Đối chiếu độc lập"[^]*"Khớp, đã duyệt riêng 2 tổ hợp của 1 nút"/);
  const large = await e2.send("/api/e2/plans", await load(addedSample));
  assert.match(await e2.csv(large.reportId), /"Không áp dụng vì có 4 nút/);

  payload.input.budget.currency = payload.input.candidates[0].cost.currency = "USD";
  const blocked = await e2.send("/api/e2/plans", payload);
  assert.equal(blocked.status, "blocked");
  const conditions = await database.query(
    `SELECT d.ngan_sach_vnd, d.trang_thai, b.gia_vnd, b.chat_luong FROM dieu_kien_dt d JOIN bao_gia b USING(ma_ban_dk) WHERE d.ma_yc=$1`, [blocked.requestId]);
  assert.deepEqual(conditions.rows, [{ ngan_sach_vnd: null, trang_thai: "has_errors", gia_vnd: null, chat_luong: "invalid" }]);
});

test("a failed write in D3, D6, D8 or D9 and a failed CSV keep the saved data and allow a retry", async t => {
  const { database, login } = await startServer(t);
  const e1 = await login("e1.test");
  const e2 = await login("e2.test");
  const advice = await load("e1-hop-le");
  const plan = await load("e2-hop-le");
  await e1.send("/api/e1/advice", advice);
  const { reportId } = await e2.send("/api/e2/plans", plan);
  const tables = ["yeu_cau", "eupor_request_payloads", "bo_quan_sat", "tu_van", "doi_chung", "bo_loi_ich", "dieu_kien_dt", "phuong_an", "bao_cao", "su_kien", "lan_xuat"];
  const counts = async () => (await database.query(`SELECT ${tables.map(name => `(SELECT count(*)::int FROM ${name}) AS ${name}`).join(",")}`)).rows[0];
  for (const [table, client, url, payload] of [["so_do_huong", e1, "/api/e1/advice", advice], ["loi_ich_nut", e2, "/api/e2/plans", plan],
    ["phuong_an", e2, "/api/e2/plans", plan], ["bao_cao", e2, "/api/e2/plans", plan], ["su_kien", e1, "/api/e1/advice", advice]]) {
    const before = await counts();
    await database.query(`ALTER TABLE ${table} RENAME TO ${table}_off`);
    const answer = await client.post(url, payload);
    assert.equal(answer.status, 500, table);
    assert.equal((await answer.json()).error.code, "INTERNAL_ERROR");
    await database.query(`ALTER TABLE ${table}_off RENAME TO ${table}`);
    assert.deepEqual(await counts(), before, `${table} must leave no partial rows`);
    assert.equal((await client.send(url, payload)).status, "ok", `${table} retry`);
  }

  const original = (await e2.report(reportId)).report.ban_chup_bang;
  await rm(exportDirectory, { recursive: true, force: true });
  await writeFile(exportDirectory, "blocks the export folder");
  const failed = await e2.post(`/api/reports/${reportId}/export.csv`, {});
  assert.equal((await failed.json()).error.code, "EXPORT_FAILED");
  const receipts = async () => (await database.query("SELECT trang_thai, tham_chieu_tep IS NULL AS no_file FROM lan_xuat ORDER BY luc_xuat")).rows;
  assert.deepEqual(await receipts(), [{ trang_thai: "failed", no_file: true }]);
  await rm(exportDirectory, { force: true });
  await database.query("ALTER TABLE lan_xuat RENAME TO lan_xuat_off");
  const unlogged = await e2.post(`/api/reports/${reportId}/export.csv`, {});
  assert.equal(unlogged.status, 200);
  assert.equal(unlogged.headers.get("x-export-log"), "failed");
  assert.match(unlogged.headers.get("x-export-id"), /^EXP-/);
  assert.match(await unlogged.text(), /Tổng danh mục/);
  await database.query("ALTER TABLE lan_xuat_off RENAME TO lan_xuat");
  assert.match(await e2.csv(reportId), /Tổng danh mục/);
  assert.deepEqual((await receipts()).map(row => row.trang_thai), ["failed", "created"]);
  assert.deepEqual((await e2.report(reportId)).report.ban_chup_bang, original);
});

test("a wrong requested node does not hide a comparison run under other conditions", async t => {
  const { database, login } = await startServer(t);
  const payload = await load("e2-lech-seed");
  payload.input.requestedNodeIds = ["A", "Z"];
  const result = await (await login("e2.test")).send("/api/e2/benefits", payload);
  assert.equal(result.status, "blocked");
  assert.ok(result.errors.some(error => error.code === "CONDITION_MISMATCH"));
  assert.notEqual(result.readiness.find(row => row.nodeId === "A").status, "ready");
  const saved = (await database.query("SELECT ket_qua_dieu_kien, trang_thai FROM doi_chung WHERE phien_ban=2")).rows;
  assert.deepEqual(saved, [{ ket_qua_dieu_kien: "failed", trang_thai: "rejected" }]);
});

test("an upgrade run pasted as the baseline is blocked with reasons, not a server error", async t => {
  const { login } = await startServer(t);
  const payload = await load("e2-hop-le");
  payload.input.baseline = structuredClone(payload.input.candidates[0].trial);
  const result = await (await login("e2.test")).send("/api/e2/plans", payload);
  assert.equal(result.status, "blocked");
  assert.ok(result.errors.some(error => error.path === "/input/baseline/upgradedNodeId"));
});

test("freight benefits of ready nodes are stored when another node is missing", async t => {
  const { database, login } = await startServer(t);
  const result = await (await login("e2.test")).send("/api/e2/benefits", await load("e2-thieu-doi-chung"));
  assert.equal(result.status, "blocked");
  const saved = (await database.query("SELECT ma_nut, loi_ich_s, trang_thai FROM eupor_benefit_group_metrics WHERE nhom_xe='freight' ORDER BY ma_nut")).rows;
  assert.deepEqual(saved.map(row => [row.ma_nut, row.trang_thai]), [["A", "available"], ["B", "available"], ["C", "available"]]);
  assert.ok(saved.every(row => Number.isFinite(Number.parseFloat(row.loi_ich_s))));
});

test("E1 adds its reasons to a candidate set that E2 saved first", async t => {
  const { database, login } = await startServer(t);
  await (await login("e2.test")).send("/api/e2/plans", await load("e2-nhieu-nut"));
  await (await login("e1.test")).send("/api/e1/candidates", await load("e1-ung-vien"));
  const rows = (await database.query("SELECT ma_nut FROM nut_trong_tap WHERE ma_ban_tap='UT3@1' AND ly_do IS NULL")).rows;
  assert.deepEqual(rows, []);
});

// PGlite runs one transaction at a time, so a deadlock of the hosted PostgreSQL cannot happen here.
// It needs two transactions that take the same two rows in opposite order, and that order can be read from the statements.
async function recordTransactions(database) {
  const keys = new Map();
  for (const row of (await database.query(`SELECT c.relname AS name, a.attname AS field FROM pg_index i
      JOIN pg_class c ON c.oid=i.indrelid JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=ANY(i.indkey) WHERE i.indisprimary`)).rows) {
    keys.set(row.name, [...keys.get(row.name) ?? [], row.field]);
  }
  const lockOf = (sql, parameters) => {
    const advisory = sql.match(/pg_advisory_xact_lock\((\d+)\)/);
    if (advisory) return `advisory ${advisory[1]}`;
    const insert = sql.match(/^\s*INSERT INTO (\w+)\s*\(([^)]*)\)\s*VALUES\s*\((.*)/s);
    const value = token => /^\$\d+/.test(token) ? parameters[Number.parseInt(token.slice(1), 10) - 1] : token;
    if (insert) {
      const fields = insert[2].split(",").map(field => field.trim());
      const tokens = insert[3].split(",").map(token => token.trim());
      return `${insert[1]} ${keys.get(insert[1]).map(field => value(tokens[fields.indexOf(field)])).join("/")}`;
    }
    const select = sql.match(/FROM (\w+) WHERE \w+=\$1 FOR UPDATE/);
    return select ? `${select[1]} ${parameters[0]}` : null;
  };
  const transactions = [];
  const { transaction } = database;
  database.transaction = work => transaction(tx => {
    const locks = [];
    transactions.push(locks);
    return work({ ...tx, query: (sql, parameters = []) => {
      const lock = lockOf(sql, parameters);
      if (lock && !locks.includes(lock)) locks.push(lock);
      return tx.query(sql, parameters);
    } });
  });
  return transactions;
}

function oppositeOrder(first, second) {
  // Whoever waits for the first lock holds nothing yet, so a shared first lock rules a circle out.
  if (first[0] === second[0]) return null;
  const shared = first.filter(lock => second.includes(lock));
  for (const [index, held] of shared.entries()) {
    const wanted = shared.slice(index + 1).find(lock => second.indexOf(lock) < second.indexOf(held));
    if (wanted) return [held, wanted];
  }
  return null;
}

test("requests saved at the same time never lock shared rows in opposite order", async t => {
  const { database, login } = await startServer(t);
  const users = { E1: await login("e1.test"), E2: await login("e2.test") };
  const transactions = await recordTransactions(database);
  const names = [];
  const save = async (role, url, name, payload) => {
    const before = transactions.length;
    await users[role].send(url, payload);
    assert.equal(transactions.length, before + 1);
    names.push(`${name} ${url}`);
  };
  for (const { file, role } of manifest.cases) {
    const urls = role === "E2" ? ["/api/e2/compare/check", "/api/e2/benefits", "/api/e2/plans"]
      : file.includes("ung-vien") ? ["/api/e1/candidates"] : ["/api/e1/profile/check", "/api/e1/advice"];
    for (const url of urls) await save(role, url, file, await load(file.replace(".json", "")));
  }
  // The same nodes and packages, listed the other way round in a set of another network.
  const reversed = await load("e2-nhieu-nut");
  reversed.input.candidateSetId = reversed.input.candidateSet.id = "UT9";
  reversed.input.candidateSet.nodeIds.reverse();
  reversed.input.candidates.reverse();
  for (const run of [reversed.input.baseline, ...reversed.input.candidates.map(row => row.trial), ...reversed.input.groupTrials.map(row => row.trial)]) {
    run.conditions.networkId = "MANG9";
  }
  await save("E2", "/api/e2/plans", "reversed", reversed);
  const circles = [];
  for (const [index, first] of transactions.entries()) for (const [offset, second] of transactions.slice(index + 1).entries()) {
    const pair = oppositeOrder(first, second);
    if (pair) circles.push(`${names[index]} <> ${names[index + 1 + offset]}: ${pair.join(" / ")}`);
  }
  assert.deepEqual(circles, []);
});
