import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { createUser } from "../server/auth.js";
import { createDatabase } from "../server/database.js";

const exportDirectory = await mkdtemp(path.join(os.tmpdir(), "eupor-export-test-"));
const testPassword = `Eupor-Test-${randomBytes(24).toString("hex")}`;
process.env.EXPORT_DIR = exportDirectory;
const { createEuporServer } = await import("../server/main.js");

test("server persists workflows, enforces role and CSRF checks, and exports a recorded report", async t => {
  const database = await createDatabase({ database: new PGlite() });
  await database.migrate();
  const accounts = {};
  for (const [username, role] of [["e1.test", "E1"], ["e1.other", "E1"], ["e2.test", "E2"], ["admin.test", "Admin"]]) {
    accounts[role + username] = await createUser(database, { username, role, password: testPassword });
  }
  const { server } = await createEuporServer({ database });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(exportDirectory, { recursive: true, force: true });
  });

  const pageResponse = await fetch(origin);
  assert.equal(pageResponse.status, 200);
  assert.match(await pageResponse.text(), /EUPOR/);
  const page = await (await fetch(`${origin}/`)).text();
  const contact = page.slice(page.indexOf("<footer"), page.indexOf("</footer>"));
  assert.match(contact, /href="mailto:[^"@]+@[^"]+"/);
  assert.match(contact, /href="tel:\+84\d{9}"/);
  assert.match(contact, />Thông tin liên hệ hỗ trợ</);
  assert.doesNotMatch(contact, /©|Lên đầu trang/);
  const appScript = await fetch(`${origin}/src/ui/app.js`);
  assert.equal(appScript.status, 200);
  for (const protectedPath of [
    "/src/%2e%2e/.env",
    "/src/%2e%2e/server/auth.js",
    "/src/%2e%2e/supabase/migrations/20261215000000_initial_r6_d1_d9.sql",
    "/src/%2e%2e%2f.env",
    "/src/%2e%2e%2fserver/auth.js",
    "/src/%2e%2e%2fsupabase/migrations/20261215000000_initial_r6_d1_d9.sql",
  ]) {
    const response = await fetch(`${origin}${protectedPath}`);
    assert.equal(response.status, 404, `Protected path was served: ${protectedPath}`);
  }

  async function login(username) {
    const response = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ username, password: testPassword }),
    });
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie").split(";", 1)[0];
    const result = await response.json();
    return { cookie, csrf: result.csrfToken, role: result.user.role };
  }

  async function post(session, pathname, payload, csrf = session.csrf) {
    return fetch(`${origin}${pathname}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: session.cookie, origin,
        ...(csrf ? { "x-csrf-token": csrf } : {}) },
      body: JSON.stringify(payload),
    });
  }

  const e1 = await login("e1.test");
  const restored = await fetch(`${origin}/api/auth/me`, { headers: { cookie: e1.cookie } }).then(response => response.json());
  assert.equal(restored.csrfToken, e1.csrf);

  const e1Profile = JSON.parse(await readFile(new URL("../data/e1-hop-le.json", import.meta.url), "utf8"));
  const profileResponse = await post(e1, "/api/e1/profile/check", { payload: e1Profile });
  assert.equal(profileResponse.status, 200);
  const profileResult = await profileResponse.json();
  assert.equal(profileResult.status, "ok");
  assert.ok(profileResult.reportId);

  const changedProfileVersion = structuredClone(e1Profile);
  changedProfileVersion.input.profile.targetGreenTotalS += 1;
  const d1VersionConflict = await post(e1, "/api/e1/profile/check", { payload: changedProfileVersion });
  assert.equal(d1VersionConflict.status, 409);
  assert.equal((await d1VersionConflict.json()).error.code, "IMMUTABLE_VERSION_CONFLICT");

  const adviceResponse = await post(e1, "/api/e1/advice", { payload: e1Profile });
  assert.equal(adviceResponse.status, 200);
  const adviceResult = await adviceResponse.json();
  assert.equal(adviceResult.status, "ok");
  assert.ok(adviceResult.reportId);

  const repeatedAdviceResponse = await post(e1, "/api/e1/advice", { payload: e1Profile });
  assert.equal(repeatedAdviceResponse.status, 200);

  const blockedPayload = structuredClone(e1Profile);
  blockedPayload.input.observation.measurements[0].value = null;
  blockedPayload.input.observation.measurements[0].status = "missing";
  const blockedResponse = await post(e1, "/api/e1/advice", { payload: blockedPayload });
  assert.equal(blockedResponse.status, 200);
  assert.equal((await blockedResponse.json()).status, "blocked");

  const secondE1 = await login("e1.other");
  const wrongRole = await post(e1, "/api/e2/plans", { payload: {} });
  assert.equal(wrongRole.status, 403);
  const missingCsrf = await post({ ...e1, csrf: "" }, "/api/e1/advice", { payload: e1Profile }, "");
  assert.equal(missingCsrf.status, 403);

  const e2 = await login("e2.test");
  const e2Payload = JSON.parse(await readFile(new URL("../data/e2-hop-le.json", import.meta.url), "utf8"));
  const planResponse = await post(e2, "/api/e2/plans", { payload: e2Payload });
  assert.equal(planResponse.status, 200);
  const planResult = await planResponse.json();
  assert.equal(planResult.status, "ok");
  assert.ok(planResult.reportId);

  const bumpedCandidateVersion = structuredClone(e2Payload);
  bumpedCandidateVersion.input.candidateSet.source.version = "2";
  const bumpedPlanResponse = await post(e2, "/api/e2/plans", { payload: bumpedCandidateVersion });
  assert.equal(bumpedPlanResponse.status, 200);
  assert.equal((await bumpedPlanResponse.json()).status, "ok");

  const changedCandidateVersion = structuredClone(e2Payload);
  changedCandidateVersion.input.candidateSet.nodeIds.push("B");
  const secondCandidate = structuredClone(changedCandidateVersion.input.candidates[0]);
  secondCandidate.nodeId = "B";
  secondCandidate.packageId = "G2";
  secondCandidate.cost.nodeId = "B";
  secondCandidate.cost.packageId = "G2";
  secondCandidate.cost.source.reference = "Second assumed test package";
  secondCandidate.trial.id = "TRIAL-B";
  secondCandidate.trial.upgradedNodeId = "B";
  secondCandidate.trial.packageId = "G2";
  secondCandidate.trial.metrics.totalTimeLossVehicleS = 105;
  secondCandidate.trial.source.reference = "Second assumed test run";
  changedCandidateVersion.input.candidates.push(secondCandidate);
  const d2VersionConflict = await post(e2, "/api/e2/plans", { payload: changedCandidateVersion });
  assert.equal(d2VersionConflict.status, 409);
  assert.equal((await d2VersionConflict.json()).error.code, "IMMUTABLE_VERSION_CONFLICT");

  const history = await fetch(`${origin}/api/history`, { headers: { cookie: e1.cookie } }).then(response => response.json());
  assert.equal(history.reports.length, 4);
  const privateHistory = await fetch(`${origin}/api/history`, { headers: { cookie: secondE1.cookie } }).then(response => response.json());
  assert.equal(privateHistory.reports.length, 0);

  const privateReport = await fetch(`${origin}/api/reports/${encodeURIComponent(planResult.reportId)}`, {
    headers: { cookie: e1.cookie },
  });
  assert.equal(privateReport.status, 404);

  const csvResponse = await post(e2, `/api/reports/${encodeURIComponent(planResult.reportId)}/export.csv`, {});
  assert.equal(csvResponse.status, 200);
  const csvBytes = Buffer.from(await csvResponse.arrayBuffer());
  assert.deepEqual([...csvBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const csv = csvBytes.toString("utf8");
  assert.match(csv, /Lợi ích xe hàng/);
  assert.match(csv, /BASELINE|MOC1/);

  const admin = await login("admin.test");
  const adminWrite = await post(admin, "/api/e1/profile/check", { payload: e1Profile });
  assert.equal(adminWrite.status, 403);
  const logout = await post(admin, "/api/auth/logout", {});
  assert.equal(logout.status, 200);
  const expiredSession = await fetch(`${origin}/api/history`, { headers: { cookie: admin.cookie } });
  assert.equal(expiredSession.status, 401);
  const counts = await database.query(`
    SELECT (SELECT count(*)::int FROM bao_cao) AS reports,
           (SELECT count(*)::int FROM lan_xuat) AS exports,
           (SELECT count(*)::int FROM su_kien WHERE cong_doan='export') AS export_events,
           (SELECT count(*)::int FROM thong_bao) AS notices,
           (SELECT count(*)::int FROM chi_so_run WHERE nhom_xe='freight' AND chat_luong='not_reported') AS freight_unknown,
           (SELECT count(*)::int FROM chi_so_run WHERE nhom_xe='freight' AND co_loi IS NULL) AS freight_error_unknown
  `);
  assert.equal(counts.rows[0].reports, 6);
  assert.equal(counts.rows[0].exports, 1);
  assert.equal(counts.rows[0].export_events, 1);
  assert.ok(counts.rows[0].notices > 0);
  assert.ok(counts.rows[0].freight_unknown > 0);
  assert.ok(counts.rows[0].freight_error_unknown > 0);
  const observations = await database.query("SELECT count(*)::int AS count, count(DISTINCT phien_ban)::int AS versions FROM bo_quan_sat WHERE ma_qs='QS1'");
  assert.deepEqual(observations.rows[0], { count: 3, versions: 3 });
  const candidateVersions = await database.query("SELECT count(*)::int AS count FROM tap_ung_vien WHERE ma_tap='T1'");
  assert.equal(candidateVersions.rows[0].count, 2);
  const contexts = await database.query("SELECT count(*)::int AS count FROM boi_canh WHERE ma_ban_tap IN ('T1@1','T1@2')");
  assert.equal(contexts.rows[0].count, 2);
});
