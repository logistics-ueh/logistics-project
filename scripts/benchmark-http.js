// NFR-W5-01 to 05: time from the HTTP request to the answer, including validation and database writes.
// The group agreed on 15/12/2026 that every single run must stay under THRESHOLD_MS on the server side.
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { PGlite } from "@electric-sql/pglite";
import { createUser } from "../server/auth.js";
import { createDatabase } from "../server/database.js";
import { calculateBenefits, choosePlan, crossCheckPlan, recheckPlan, validateE2 } from "../src/flows/e2.js";

const THRESHOLD_MS = 1000;

const runs = Number(process.argv[2]) || 30;
process.env.EXPORT_DIR = await mkdtemp(path.join(os.tmpdir(), "eupor-bench-"));
const { createEuporServer } = await import("../server/main.js");
const load = async name => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
const database = await createDatabase({ database: new PGlite() });
const { server } = await createEuporServer({ database });
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function login(role) {
  const username = `${role.toLowerCase()}.bench`;
  const password = randomBytes(24).toString("hex");
  await createUser(database, { username, role, password });
  const answer = await fetch(`${origin}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ username, password }) });
  return { "content-type": "application/json", origin, cookie: answer.headers.get("set-cookie").split(";", 1)[0], "x-csrf-token": (await answer.json()).csrfToken };
}

function withNodes(source, count) {
  const payload = structuredClone(source);
  const { input } = payload;
  const template = input.candidates[0];
  const setId = `BENCH-${count}`;
  input.contextId = input.candidateSetId = input.candidateSet.id = input.baseline.contextId = input.baseline.candidateSetId = setId;
  input.candidates = Array.from({ length: count }, (_, index) => {
    const copy = structuredClone(template);
    const nodeId = `N${String(index).padStart(2, "0")}`;
    const packageId = `G-${nodeId}`;
    Object.assign(copy, { nodeId, packageId });
    Object.assign(copy.cost, { nodeId, packageId });
    Object.assign(copy.trial, { id: `TRIAL-${nodeId}`, contextId: setId, candidateSetId: setId, upgradedNodeId: nodeId, packageId });
    copy.trial.metrics.totalTimeLossVehicleS += index;
    return copy;
  });
  input.candidateSet.nodeIds = input.candidates.map(candidate => candidate.nodeId);
  input.budget.amountVnd = template.cost.amountVnd * Math.ceil(count / 2);
  return payload;
}

const results = [];
async function measure(requirement, name, headers, url, payload, expectedStatus = 200) {
  const times = [];
  let answer;
  let bytes;
  for (let run = 0; run < runs + 1; run += 1) {
    const start = performance.now();
    const response = await fetch(origin + url, payload ? { method: "POST", headers, body: JSON.stringify({ payload }) } : { headers });
    const body = await response.text();
    if (response.status !== expectedStatus) throw new Error(`${name}: ${response.status} ${body}`);
    if (run) times.push(performance.now() - start);
    bytes = Buffer.byteLength(body);
    answer = body;
  }
  times.sort((left, right) => left - right);
  const pick = share => Number(times[Math.ceil(times.length * share) - 1].toFixed(1));
  results.push({ requirement, name, runs, requestBytes: payload ? Buffer.byteLength(JSON.stringify(payload)) : 0, responseBytes: bytes, medianMs: pick(.5), p95Ms: pick(.95), maxMs: pick(1), passed: pick(1) < THRESHOLD_MS });
  return answer;
}

// NFR-W5-04 also asks for the time of each step. These steps run inside the plan request measured above.
function measureSteps(count, payload) {
  const { input } = payload;
  const totals = {};
  const time = (step, action) => {
    const start = performance.now();
    const value = action();
    (totals[step] ??= []).push(performance.now() - start);
    return value;
  };
  for (let run = 0; run < runs; run += 1) {
    if (time("checkInputMs", () => validateE2(payload, "plan")).length) throw new Error("Invalid benchmark input.");
    const benefits = time("benefitsMs", () => calculateBenefits(input));
    const plan = time("searchMs", () => choosePlan(input, benefits));
    if (!time("recheckMs", () => recheckPlan(input, benefits, plan)).passed) throw new Error("Plan recheck failed.");
    const status = time("crossCheckMs", () => crossCheckPlan(input, benefits, plan)).status;
    if (status === "mismatched") throw new Error("Cross-check failed.");
    if (status === "not_applicable") totals.crossCheckMs = null;
  }
  return { nodes: count, ...Object.fromEntries(Object.entries(totals).map(([step, times]) =>
    [step, times ? Number(times.sort((left, right) => left - right)[times.length >> 1].toFixed(3)) : "không áp dụng"])) };
}

try {
  const e1 = await login("E1");
  const e2 = await login("E2");
  const normal = await load("e1-hop-le");
  const four = await load("../test/fixtures/e2-cong-tung-nut");
  await measure("01", "Kiểm tra hồ sơ E1", e1, "/api/e1/profile/check", normal);
  for (const count of [1, 4, 16]) await measure("01", `Kiểm tra đối chứng E2, ${count} nút`, e2, "/api/e2/compare/check", withNodes(four, count));
  const badBudget = withNodes(four, 16);
  badBudget.input.budget.amountVnd = -1;
  if (!JSON.parse(await measure("01", "Kiểm tra điều kiện đầu tư, ngân sách sai", e2, "/api/e2/plans", badBudget)).errors.length) throw new Error("A negative budget must be rejected.");
  const advice = JSON.parse(await measure("02", "Tư vấn, ca thường", e1, "/api/e1/advice", normal));
  await measure("02", "Tư vấn, thiếu dữ liệu", e1, "/api/e1/advice", await load("e1-thieu-h2"));
  await measure("02", "Tư vấn, dự phòng", e1, "/api/e1/advice", await load("e1-du-phong"));
  for (const count of [1, 4, 16]) await measure("03", `Lợi ích, ${count} nút, có xe hàng`, e2, "/api/e2/benefits", withNodes(four, count));
  const plans = {};
  for (const count of [1, 3, 4, 16]) plans[count] = JSON.parse(await measure("04", `Chọn danh mục, ${count} nút`, e2, "/api/e2/plans", withNodes(four, count)));
  const largest = withNodes(four, 16);
  largest.input.budget.amountVnd *= 2;
  await measure("04", "Chọn danh mục, 16 nút, đủ tiền mọi nút", e2, "/api/e2/plans", largest);
  const steps = [1, 3, 4].map(count => measureSteps(count, withNodes(four, count)));
  steps.push(measureSteps(16, largest));
  await measure("05", "Mở báo cáo E1", e1, `/api/reports/${advice.reportId}`);
  await measure("05", "Xuất CSV E1", e1, `/api/reports/${advice.reportId}/export.csv`, {});
  await measure("05", "Mở báo cáo E2, 16 nút", e2, `/api/reports/${plans[16].reportId}`);
  await measure("05", "Xuất CSV E2, 16 nút", e2, `/api/reports/${plans[16].reportId}/export.csv`, {});
  await rm(process.env.EXPORT_DIR, { recursive: true, force: true });
  await writeFile(process.env.EXPORT_DIR, "");
  await measure("05", "Xuất CSV E2, không ghi được tệp", e2, `/api/reports/${plans[16].reportId}/export.csv`, {}, 500);
  console.log(`${os.cpus()[0].model}, ${Math.round(os.totalmem() / 2 ** 30)} GB RAM, Node.js ${process.version}, PGlite trong bộ nhớ`);
  console.table(results);
  console.log("NFR-W5-04, trung vị từng bước (ms), chỉ tính toán, không gồm HTTP và ghi dữ liệu");
  console.table(steps);
  const slow = results.filter(result => !result.passed);
  console.log(slow.length ? `KHÔNG ĐẠT: ${slow.length} thao tác có lần chạy từ ${THRESHOLD_MS} ms trở lên.`
    : `ĐẠT: ${results.length} thao tác, mọi lần chạy dưới ${THRESHOLD_MS} ms, chậm nhất ${Math.max(...results.map(result => result.maxMs))} ms.`);
  if (slow.length) process.exitCode = 1;
} finally {
  await new Promise(resolve => server.close(resolve));
  await rm(process.env.EXPORT_DIR, { recursive: true, force: true });
}
