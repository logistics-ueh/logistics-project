// NFR-W5-01 to 05: time from the HTTP request to the answer, including validation and database writes.
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { PGlite } from "@electric-sql/pglite";
import { createUser } from "../server/auth.js";
import { createDatabase } from "../server/database.js";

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
async function measure(requirement, name, headers, url, payload) {
  const times = [];
  let answer;
  let bytes;
  for (let run = 0; run < runs + 1; run += 1) {
    const start = performance.now();
    const response = await fetch(origin + url, payload ? { method: "POST", headers, body: JSON.stringify({ payload }) } : { headers });
    const body = await response.text();
    if (!response.ok) throw new Error(`${name}: ${response.status} ${body}`);
    if (run) times.push(performance.now() - start);
    bytes = Buffer.byteLength(body);
    answer = body;
  }
  times.sort((left, right) => left - right);
  const pick = share => Number(times[Math.ceil(times.length * share) - 1].toFixed(1));
  results.push({ requirement, name, runs, requestBytes: payload ? Buffer.byteLength(JSON.stringify(payload)) : 0, responseBytes: bytes, medianMs: pick(.5), p95Ms: pick(.95), maxMs: pick(1) });
  return answer;
}

try {
  const e1 = await login("E1");
  const e2 = await login("E2");
  const normal = await load("e1-hop-le");
  const four = await load("e2-nhieu-nut");
  await measure("01", "Kiểm tra hồ sơ E1", e1, "/api/e1/profile/check", normal);
  for (const count of [1, 4, 16]) await measure("01", `Kiểm tra đối chứng E2, ${count} nút`, e2, "/api/e2/compare/check", withNodes(four, count));
  const advice = JSON.parse(await measure("02", "Tư vấn, ca thường", e1, "/api/e1/advice", normal));
  await measure("02", "Tư vấn, thiếu dữ liệu", e1, "/api/e1/advice", await load("e1-thieu-h2"));
  await measure("02", "Tư vấn, dự phòng", e1, "/api/e1/advice", await load("e1-du-phong"));
  for (const count of [1, 4, 16]) await measure("03", `Lợi ích, ${count} nút, có xe hàng`, e2, "/api/e2/benefits", withNodes(four, count));
  const plans = {};
  for (const count of [1, 3, 4, 16]) plans[count] = JSON.parse(await measure("04", `Chọn danh mục, ${count} nút`, e2, "/api/e2/plans", withNodes(four, count)));
  await measure("05", "Mở báo cáo E1", e1, `/api/reports/${advice.reportId}`);
  await measure("05", "Xuất CSV E1", e1, `/api/reports/${advice.reportId}/export.csv`, {});
  await measure("05", "Mở báo cáo E2, 16 nút", e2, `/api/reports/${plans[16].reportId}`);
  await measure("05", "Xuất CSV E2, 16 nút", e2, `/api/reports/${plans[16].reportId}/export.csv`, {});
  console.log(`${os.cpus()[0].model}, ${Math.round(os.totalmem() / 2 ** 30)} GB RAM, Node.js ${process.version}, PGlite trong bộ nhớ`);
  console.table(results);
} finally {
  await new Promise(resolve => server.close(resolve));
  await rm(process.env.EXPORT_DIR, { recursive: true, force: true });
}
