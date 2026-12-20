import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runCandidates } from "../src/flows/candidates.js";
import { runE1 } from "../src/flows/e1.js";

const load = async name => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
const fallbackCase = await load("e1-du-phong");
const candidateCase = await load("e1-ung-vien");
const queueCase = await load("e1-theo-hang-cho");
// Round numbers keep the expected seconds easy to check by hand.
Object.assign(queueCase.input.profile.greenRule, { headwayS: 2, startupS: 2 });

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

const measured = input => Object.assign(input.observation.measurements[1], { value: 0, status: "measured" });

test("a queue rule turns the fullest lane into green seconds within the phase limits", () => {
  const advise = (queues, elapsedS, edit = () => {}) => runWith(queueCase, input => {
    input.observation.measurements.forEach((row, index) => { row.value = queues[index]; });
    input.phaseReport.elapsedS = elapsedS;
    edit(input);
  });
  const summary = ({ result }) => [result.action, result.targetPhaseId, result.greenTotalS, result.remainingGreenS];
  for (const [queues, elapsedS, expected] of [
    [[10, 8, 3, 2], 12, ["hold", "P1", 32, 20]],
    [[4, 3, 1, 0], 12, ["hold", "P1", 20, 8]],
    [[80, 8, 3, 2], 12, ["hold", "P1", 40, 28]],
    [[80, 0, 0, 0], 30, ["hold", "P1", 40, 10]],
    [[1, 0, 9, 6], 12, ["change", "P2", 20, 20]],
    [[80, 0, 3, 0], 40, ["change", "P2", 10, 10]],
    [[2, 0, 9, 6], 5, ["hold", "P1", 10, 5]],
    [[0, 0, 0, 0], 12, ["hold", "P1", 25, 13]],
  ]) assert.deepEqual(summary(advise(queues, elapsedS)), expected, `${queues} after ${elapsedS}`);

  // Two lanes share the same direction, so each holds half of its queue.
  const twoLanes = advise([10, 0, 0, 0], 12, input => { input.profile.lanes.push({ id: "L5", directionIds: ["H1"] }); });
  assert.deepEqual([twoLanes.result.greenTotalS, twoLanes.result.clearance.laneQueue], [22, 5]);

  for (const edit of [
    input => { input.profile.greenRule.headwayS = 0; },
    input => { input.profile.greenRule.type = "other"; },
    input => { input.profile.lanes.pop(); },
    input => { delete input.profile.lanes; },
  ]) assert.equal(advise([10, 8, 3, 2], 12, edit).status, "blocked");

  // A binary rounding error must not add a second, and an empty road keeps the target even if an unserved direction waits.
  const exact = runWith(queueCase, input => {
    Object.assign(input.profile.greenRule, { headwayS: 1.1, startupS: 0 });
    input.profile.phases[0].maxGreenS = 100;
    input.phaseReport.phaseId = "P2";
    for (const row of input.observation.measurements) row.value = row.directionId === "H1" ? 50 : 0;
  });
  assert.deepEqual([exact.result.targetPhaseId, exact.result.greenTotalS], ["P1", 55]);
  const unserved = runWith(queueCase, input => {
    input.profile.phases[1].directionIds = ["H3"];
    for (const row of input.observation.measurements) row.value = row.directionId === "H4" ? 5 : 0;
  });
  assert.deepEqual([unserved.result.targetPhaseId, unserved.result.greenTotalS], ["P1", 25]);

  // The database keeps whole seconds, so fractions are explained instead of failing later.
  for (const change of [profile => { profile.targetGreenTotalS = 25.5; }, profile => { profile.phases[0].minGreenS = 9.5; },
    profile => { profile.transitions[0].yellowS = 2.5; }, profile => { profile.source.version = "9999999999"; }]) {
    const output = runWith(queueCase, input => change(input.profile));
    assert.equal(output.status, "blocked");
    assert.equal(output.errors[0].code, "INVALID_INPUT");
  }
});

test("E1 ends at 4.2 without trying the fallback when no normal action exists", () => {
  const stop = input => {
    measured(input);
    input.profile.transitions = [];
    input.profile.fallback.steps[0].greenTotalS = 35;
    input.phaseReport.elapsedS = 30;
  };
  const output = runWith(fallbackCase, stop);
  assert.equal(output.status, "blocked");
  assert.equal(output.result, null);
  assert.equal(output.errors[0].code, "NO_NORMAL_ACTION");
  assert.ok(output.errors[0].missingOrFix);
  assert.equal(output.fallback.status, "not_considered");
  assert.equal(output.attempts.filter(item => item.branch === "fallback").length, 0);

  const retry = runWith(fallbackCase, input => { stop(input); input.profile.transitions = structuredClone(fallbackCase.input.profile.transitions); });
  assert.equal(retry.result.origin, "normal");

  const noDuration = runWith(fallbackCase, input => { measured(input); delete input.profile.targetGreenTotalS; });
  assert.equal(noDuration.status, "blocked");
  assert.equal(noDuration.attempts.length, 0);
});

test("E1 tries the fallback once when 4.3 rejects the normal choice", () => {
  const payload = structuredClone(fallbackCase);
  measured(payload.input);
  const tooLong = profile => ({ phase: profile.phases[0], hold: true, greenTotalS: 99, remainingGreenS: 87 });
  const output = runE1(payload, tooLong);
  assert.equal(output.result.origin, "fallback");
  assert.equal(output.result.quality.inputStatus, "validated");
  assert.deepEqual(output.attempts.map(item => [item.branch, item.accepted]), [["normal", false], ["fallback", true]]);
  payload.input.profile.fallback.steps[0].greenTotalS = 99;
  const blocked = runE1(payload, tooLong);
  assert.equal(blocked.status, "blocked");
  assert.deepEqual(blocked.attempts.map(item => [item.branch, item.accepted]), [["normal", false], ["fallback", false]]);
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
  assert.deepEqual(output.result.eligibleNodeIds, ["A", "B", "C", "D"]);
  assert.deepEqual(output.result.nodes.map(node => node.reason),
    [...Array(4).fill("Có đèn trong phạm vi"), "Ngoài phạm vi KHU-MAU", "Không có đèn"]);

  const empty = runWith(candidateCase, input => { for (const node of input.network.nodes) node.signalized = false; });
  assert.equal(empty.status, "ok");
  assert.deepEqual(empty.result.eligibleNodeIds, []);
});

test("E2 multi-node samples use exactly the candidate set published by E1", async () => {
  const { result } = runCandidates(candidateCase);
  const { source } = candidateCase.input.candidateSet;
  for (const name of ["e2-nhieu-nut", "e2-thieu-doi-chung"]) {
    const { input } = await load(name);
    assert.deepEqual(input.candidateSet, { id: result.candidateSetId, nodeIds: result.eligibleNodeIds, source }, name);
  }
});

test("samples with the same run conditions describe the same vehicles", async () => {
  const runs = new Map();
  for (const name of ["e2-hop-le", "e2-ngan-sach-50tr", "e2-lech-seed", "e2-nhieu-nut", "e2-thieu-doi-chung"]) {
    const { baseline } = (await load(name)).input;
    const key = JSON.stringify(baseline.conditions);
    const value = { id: baseline.id, metrics: baseline.metrics };
    assert.deepEqual(value, runs.get(key) ?? value, name);
    runs.set(key, value);
  }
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
