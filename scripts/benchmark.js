import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { runE2 } from "../src/flows/e2.js";

const payload = JSON.parse(await readFile(new URL("../data/e2-hop-le.json", import.meta.url), "utf8"));
const input = payload.input;
input.contextId = "BC-BENCH";
input.candidateSetId = "T-BENCH";
input.candidateSet.id = "T-BENCH";
input.baseline.contextId = "BC-BENCH";
input.baseline.candidateSetId = "T-BENCH";
const template = input.candidates[0];

function candidate(index) {
  const copy = structuredClone(template);
  const nodeId = `N${String(index).padStart(2, "0")}`;
  const packageId = `G-${nodeId}`;
  Object.assign(copy, { nodeId, packageId });
  Object.assign(copy.cost, { nodeId, packageId });
  Object.assign(copy.trial, { id: `TRIAL-${nodeId}`, contextId: "BC-BENCH", candidateSetId: "T-BENCH",
    upgradedNodeId: nodeId, packageId });
  copy.trial.metrics.totalTimeLossVehicleS += index;
  return copy;
}

const results = [3, 8, 16].map(candidateCount => {
  input.candidates = Array.from({ length: candidateCount }, (_, index) => candidate(index));
  input.candidateSet.nodeIds = input.candidates.map(item => item.nodeId);
  input.budget.amountVnd = template.cost.amountVnd * candidateCount;
  const milliseconds = [];
  for (let run = 0; run < 5; run += 1) {
    const start = performance.now();
    const output = runE2(payload);
    milliseconds.push(Number((performance.now() - start).toFixed(3)));
    if (output.status !== "ok") throw new Error(`E2 benchmark failed for ${candidateCount} candidates.`);
  }
  return { candidateCount, milliseconds };
});
process.stdout.write(JSON.stringify({
  label: "Local E2 logic only. Excludes HTTP, database writes, SUMO and browser rendering. Use bench:http to check the NFR thresholds.",
  node: process.version,
  results,
}, null, 2) + "\n");
