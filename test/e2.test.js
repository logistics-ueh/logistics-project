import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { crossCheckPlan, runE2 } from "../src/flows/e2.js";

const sourcePayload = JSON.parse(await readFile(new URL("../data/e2-hop-le.json", import.meta.url), "utf8"));

function threeCandidatePayload() {
  const payload = structuredClone(sourcePayload);
  const input = payload.input;
  input.contextId = "BC-THREE";
  input.candidateSetId = "T-THREE";
  input.candidateSet.id = "T-THREE";
  input.candidateSet.nodeIds = ["A", "B", "C"];
  input.budget.amountVnd = 100;
  input.baseline.id = "BASE-THREE";
  input.baseline.contextId = "BC-THREE";
  input.baseline.candidateSetId = "T-THREE";
  input.baseline.metrics.freight = {
    expected: 5, departed: 5, arrived: 5, active: 0, notEntered: 0,
    teleported: 0, removed: 0, hasError: false, totalTimeLossVehicleS: 70,
  };
  input.candidates = ["A", "B", "C"].map((nodeId, index) => {
    const candidate = structuredClone(sourcePayload.input.candidates[0]);
    const packageId = `G-${nodeId}`;
    const trialTimeLoss = [90, 110, 130][index];
    candidate.nodeId = nodeId;
    candidate.packageId = packageId;
    candidate.cost.nodeId = nodeId;
    candidate.cost.packageId = packageId;
    candidate.cost.amountVnd = [80, 20, 25][index];
    candidate.cost.source.reference = `assumed test price ${packageId}`;
    candidate.trial.id = `TRIAL-${nodeId}`;
    candidate.trial.contextId = "BC-THREE";
    candidate.trial.candidateSetId = "T-THREE";
    candidate.trial.upgradedNodeId = nodeId;
    candidate.trial.packageId = packageId;
    candidate.trial.metrics.totalTimeLossVehicleS = trialTimeLoss;
    candidate.trial.source.reference = `assumed test run ${nodeId}`;
    candidate.trial.metrics.freight = {
      expected: 5, departed: 5, arrived: 5, active: 0, notEntered: 0,
      teleported: 0, removed: 0, hasError: false, totalTimeLossVehicleS: 60 + (10 * index),
    };
    return candidate;
  });
  return payload;
}

test("E2 cross-checks plans of at most three nodes and preserves negative benefits", () => {
  const output = runE2(threeCandidatePayload());
  assert.equal(output.status, "ok");
  assert.deepEqual(output.result.selectedNodeIds, ["A", "B"]);
  assert.deepEqual(output.result.crossCheck, { status: "matched", candidateCount: 3, subsetsExamined: 8, feasibleSubsets: 6 });
  assert.equal(output.result.benefits.find(row => row.nodeId === "C").benefitVehicleS, -10);
  assert.equal(output.result.benefits.find(row => row.nodeId === "A").freightBenefitVehicleS, 10);
  assert.match(output.result.rationale, /chưa mô hình hóa tác động kết hợp/);
});

test("E2 reports unknown freight benefit when a complete freight comparison is absent", () => {
  const payload = threeCandidatePayload();
  delete payload.input.baseline.metrics.freight;
  const output = runE2(payload);
  assert.equal(output.status, "ok");
  assert.equal(output.result.benefits[0].freightBenefitVehicleS, null);
  assert.equal(output.result.benefits[0].freightStatus, "incomplete");
});

test("E2 rejects a nonnumeric source version before storing versioned data", () => {
  const payload = structuredClone(sourcePayload);
  payload.input.candidateSet.source.version = "R6";
  const output = runE2(payload);
  assert.equal(output.status, "blocked");
  assert.ok(output.errors.some(error => error.path === "/input/candidateSet/source/version"));
});

test("E2 keeps required-node rules and reports an infeasible required budget", () => {
  const payload = threeCandidatePayload();
  payload.input.candidates[2].required = true;
  payload.input.candidates[2].excluded = false;
  payload.input.budget.amountVnd = 20;
  const output = runE2(payload);
  assert.equal(output.status, "blocked");
  assert.equal(output.errors[0].code, "NO_FEASIBLE_PLAN");
  assert.equal(output.crossCheck.status, "matched");
});

test("E2 rejects a price or a budget in another currency", () => {
  const payload = threeCandidatePayload();
  payload.input.budget.currency = payload.input.candidates[0].cost.currency = "VND";
  assert.equal(runE2(payload).status, "ok");
  payload.input.budget.currency = payload.input.candidates[0].cost.currency = "USD";
  const output = runE2(payload);
  assert.equal(output.status, "blocked");
  assert.deepEqual(output.errors.map(error => error.path), ["/input/budget/currency", "/input/candidates/0/cost/currency"]);
});

function payloadWithNodes(count) {
  const payload = threeCandidatePayload();
  const template = payload.input.candidates[0];
  payload.input.candidates = Array.from({ length: count }, (_, index) => {
    const candidate = structuredClone(template);
    const nodeId = `N${String(index).padStart(2, "0")}`;
    Object.assign(candidate, { nodeId, packageId: `G-${nodeId}` });
    Object.assign(candidate.cost, { nodeId, packageId: `G-${nodeId}`, amountVnd: 10 });
    Object.assign(candidate.trial, { id: `TRIAL-${nodeId}`, upgradedNodeId: nodeId, packageId: `G-${nodeId}` });
    candidate.trial.metrics.totalTimeLossVehicleS = 119 - index;
    return candidate;
  });
  payload.input.candidateSet.nodeIds = payload.input.candidates.map(candidate => candidate.nodeId);
  payload.input.budget.amountVnd = 30;
  return payload;
}

test("E2 plans more than three nodes and marks the small cross-check as not applicable", () => {
  const output = runE2(payloadWithNodes(16));
  assert.equal(output.status, "ok");
  assert.deepEqual(output.result.selectedNodeIds, ["N13", "N14", "N15"]);
  assert.deepEqual(output.result.crossCheck, { status: "not_applicable", candidateCount: 16 });
  assert.equal(runE2(payloadWithNodes(17)).status, "blocked");
});

test("E2 cross-check detects a plan that is not the best feasible subset", () => {
  const { input } = threeCandidatePayload();
  const benefits = [["A", 30000], ["B", 10000], ["C", -10000]].map(([nodeId, benefitMilli]) => ({ nodeId, benefitMilli }));
  assert.equal(crossCheckPlan(input, benefits, { ids: ["A", "B"], cost: 100, benefit: 40000 }).status, "matched");
  assert.equal(crossCheckPlan(input, benefits, { ids: ["A"], cost: 80, benefit: 30000 }).status, "mismatched");
  assert.equal(crossCheckPlan(input, benefits, null).status, "mismatched");
});
