import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { runE2 } from "../src/flows/e2.js";

const payload = JSON.parse(await readFile(new URL("../data/e2-hop-le.json", import.meta.url), "utf8"));
const input = payload.input;
input.contextId = "BC-BENCH";
input.candidateSetId = "T-BENCH";
input.candidateSet.id = "T-BENCH";
input.candidateSet.nodeIds = ["A", "B", "C"];
input.baseline.contextId = "BC-BENCH";
input.baseline.candidateSetId = "T-BENCH";
input.candidates = ["A", "B", "C"].map((nodeId, index) => {
  const candidate = structuredClone(input.candidates[0]);
  const packageId = `G-${nodeId}`;
  candidate.nodeId = nodeId;
  candidate.packageId = packageId;
  candidate.cost.nodeId = nodeId;
  candidate.cost.packageId = packageId;
  candidate.trial.id = `TRIAL-${nodeId}`;
  candidate.trial.contextId = "BC-BENCH";
  candidate.trial.candidateSetId = "T-BENCH";
  candidate.trial.upgradedNodeId = nodeId;
  candidate.trial.packageId = packageId;
  candidate.trial.metrics.totalTimeLossVehicleS += index * 10;
  return candidate;
});

const runs = [];
for (let index = 0; index < 3; index += 1) {
  const start = performance.now();
  const result = runE2(payload);
  if (result.status !== "ok" || result.result.enumeration.subsetsExamined !== 8) {
    throw new Error("Three-candidate E2 benchmark input failed validation or subset enumeration.");
  }
  runs.push(Number((performance.now() - start).toFixed(3)));
}
process.stdout.write(JSON.stringify({
  label: "Local deterministic E2 logic only. Excludes HTTP, database writes, SUMO and frontend rendering.",
  candidateCount: 3,
  subsetsPerRun: 8,
  targetMilliseconds: 5000,
  milliseconds: runs,
}, null, 2) + "\n");
