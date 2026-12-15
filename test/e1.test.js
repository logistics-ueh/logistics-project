import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runCandidates } from "../src/flows/candidates.js";
import { runE1 } from "../src/flows/e1.js";

const load = async name => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
const fallbackCase = await load("e1-du-phong");
const candidateCase = await load("e1-ung-vien");

function runWith(source, change) {
  const payload = structuredClone(source);
  change(payload.input);
  return (source === candidateCase ? runCandidates : runE1)(payload);
}

test("E1 uses the declared fallback once when the queue is unusable", () => {
  const hold = runE1(fallbackCase);
  assert.equal(hold.status, "ok");
  assert.equal(hold.result.origin, "fallback");
  assert.equal(hold.result.phaseScores, null);
  assert.deepEqual([hold.result.action, hold.result.targetPhaseId, hold.result.greenTotalS, hold.result.remainingGreenS], ["hold", "P1", 25, 13]);
  assert.equal(hold.result.fallbackReasons[0].code, "MEASUREMENT_MISSING");
  assert.equal(hold.attempts.length, 1);

  const change = runWith(fallbackCase, input => { input.phaseReport.elapsedS = 25; });
  assert.deepEqual([change.result.action, change.result.targetPhaseId, change.result.greenTotalS, change.result.transitionYellowS], ["change", "P2", 20, 3]);

  const stale = runWith(fallbackCase, input => { input.observation.measuredAt = "2026-12-03T08:00:00+07:00"; });
  assert.equal(stale.result.origin, "fallback");
});

test("E1 falls back after normal advice is rejected", () => {
  const output = runWith(fallbackCase, input => {
    Object.assign(input.observation.measurements[1], { value: 0, status: "measured" });
    input.profile.transitions = [];
    input.profile.fallback.steps[0].greenTotalS = 35;
    input.phaseReport.elapsedS = 30;
  });
  assert.equal(output.result.origin, "fallback");
  assert.deepEqual(output.attempts.map(item => [item.branch, item.accepted]), [["normal", false], ["fallback", true]]);
});

test("E1 blocks when the fallback is rejected, missing, or the phase is not reliable", () => {
  const rejected = runWith(fallbackCase, input => { input.profile.fallback.steps[0].greenTotalS = 99; });
  assert.equal(rejected.status, "blocked");
  assert.equal(rejected.fallback.status, "rejected");
  assert.equal(rejected.attempts.length, 1);
  const noTransition = runWith(fallbackCase, input => { input.phaseReport.elapsedS = 25; input.profile.transitions = []; });
  assert.equal(noTransition.fallback.status, "rejected");
  assert.equal(runWith(fallbackCase, input => { delete input.profile.fallback; }).fallback.status, "not_configured");
  for (const change of [
    input => { input.phaseReport.phaseId = "P9"; },
    input => { input.phaseReport.elapsedS = null; },
    input => { input.phaseReport.state = "amber"; },
    input => { input.phaseReport.observedAt = "2026-12-03T08:00:00+07:00"; },
    input => { input.phaseReport.nodeId = "Z"; },
  ]) {
    const output = runWith(fallbackCase, change);
    assert.equal(output.status, "blocked");
    assert.equal(output.fallback.status, "not_eligible");
  }
  assert.equal(runWith(fallbackCase, input => { input.profile.fallback.steps[0].phaseId = "P9"; }).status, "blocked");
  assert.equal(runE1(undefined).status, "blocked");
  assert.equal(runE1({}).status, "blocked");
});

test("Candidate filter keeps signalized nodes in scope and explains every exclusion", () => {
  const output = runCandidates(candidateCase);
  assert.deepEqual(output.result.eligibleNodeIds, ["A", "D"]);
  assert.deepEqual(output.result.nodes.map(node => node.reason),
    ["Có đèn trong phạm vi", "Ngoài phạm vi TUYEN-A", "Không có đèn", "Có đèn trong phạm vi"]);

  const empty = runWith(candidateCase, input => { for (const node of input.network.nodes) node.signalized = false; });
  assert.equal(empty.status, "ok");
  assert.deepEqual(empty.result.eligibleNodeIds, []);
});

test("Candidate filter does not guess an unknown scope, version or signal flag", () => {
  for (const [change, code] of [
    [input => { input.scope.areaId = "TUYEN-X"; }, "SCOPE_NOT_FOUND"],
    [input => { input.scope.networkVersion = "2"; }, "PROFILE_MISMATCH"],
    [input => { delete input.network.nodes[0].signalized; }, "INVALID_INPUT"],
    [input => { input.network.nodes[1].nodeId = "A"; }, "INVALID_INPUT"],
    [input => { delete input.scope; }, "INVALID_INPUT"],
  ]) {
    const output = runWith(candidateCase, change);
    assert.equal(output.status, "blocked");
    assert.equal(output.result, null);
    assert.ok(output.errors.some(error => error.code === code), code);
  }
  assert.equal(runCandidates(undefined).status, "blocked");
});
