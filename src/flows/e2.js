import { byId, invalid, isCount, isNonnegative, isRecord, isText, issue, response, validateEnvelope, validateSource } from "./common.js";

const BASELINE = "/input/baseline";
const CANDIDATES = "/input/candidates";
const GROUPS = "/input/groupTrials";
const MAX_PLAN_CANDIDATES = 16;
const MAX_CROSS_CHECK_CANDIDATES = 3;
const MILLI_PER_VEHICLE_SECOND = 1000;
const CONDITION_TEXT = {
  networkId: "mạng", baseConfigId: "cấu hình nền", demandId: "nhu cầu",
  observationVersion: "phiên bản quan sát", vehicleScope: "tập xe", seed: "seed", seedCount: "số seed",
  startS: "mốc bắt đầu", endS: "mốc kết thúc", metricDefinition: "định nghĩa chỉ số",
};
const VEHICLE_COUNTS = ["expected", "departed", "arrived", "active", "notEntered", "teleported", "removed"];

function freightMetricsComplete(metrics) {
  return metrics && metrics.hasError === false
    && Number.isSafeInteger(metrics.expected) && metrics.expected > 0
    && metrics.arrived === metrics.expected && metrics.departed === metrics.expected
    && metrics.active === 0 && metrics.notEntered === 0 && metrics.teleported === 0 && metrics.removed === 0
    && isNonnegative(metrics.totalTimeLossVehicleS)
    && Number.isSafeInteger(toMilliVehicleSeconds(metrics.totalTimeLossVehicleS));
}

function toMilliVehicleSeconds(value) {
  // Shift the decimal before rounding so values such as 1.0005 round up.
  const [coefficient, exponent = "0"] = value.toString().split("e");
  return Math.round(Number(`${coefficient}e${Number(exponent) + 3}`));
}

function uniqueNodeIds(values, allowEmpty = false) {
  return Array.isArray(values) && (allowEmpty || values.length > 0)
    && values.every(isText) && new Set(values).size === values.length;
}

function validateCandidateScope(input, errors) {
  const scope = input.candidateSet;
  if (!isRecord(scope)) {
    errors.push(invalid("/input/candidateSet", "Thiếu phiên bản tập ứng viên và danh sách nút."));
    return null;
  }
  if (!isText(scope.id) || scope.id !== input.candidateSetId) {
    errors.push(issue("CONDITION_MISMATCH", "/input/candidateSet/id",
      "Mã tập ứng viên khác phiên bản được yêu cầu.", "Nạp đúng danh sách nút của candidateSetId."));
  }
  validateSource(scope.source, "/input/candidateSet/source", errors);
  if (!uniqueNodeIds(scope.nodeIds, true)) {
    errors.push(invalid("/input/candidateSet/nodeIds", "Tập ứng viên cần danh sách mã nút riêng biệt."));
    return null;
  }
  const all = new Set(scope.nodeIds);
  const request = input.requestedNodeIds;
  if (request !== null && !uniqueNodeIds(request)) {
    errors.push(invalid("/input/requestedNodeIds", "Tập con yêu cầu phải là mảng mã nút riêng biệt, hoặc null để lấy toàn bộ tập."));
    return null;
  }
  if (request !== null) {
    for (const [index, nodeId] of request.entries()) {
      if (!all.has(nodeId)) errors.push(issue("CANDIDATE_OUTSIDE_SET", `/input/requestedNodeIds/${index}`,
        `Nút ${nodeId} không thuộc tập ${scope.id}.`, "Chọn tập con từ danh sách nút của đúng phiên bản tập ứng viên."));
    }
  }
  return { all, requested: new Set(request === null ? scope.nodeIds : request) };
}

function validateConditions(conditions, path, errors) {
  if (!isRecord(conditions)) {
    errors.push(invalid(path, "Thiếu điều kiện chạy."));
    return;
  }
  for (const [key, label] of Object.entries(CONDITION_TEXT)) {
    const value = conditions[key];
    if (key === "seedCount" && value === undefined) continue;
    const valid = key === "seedCount" ? isCount(value) && value > 0 : key === "seed" ? Number.isSafeInteger(value) && Math.abs(value) <= 2 ** 31 - 1
      : key === "startS" || key === "endS" ? isNonnegative(value) : isText(value);
    if (!valid) errors.push(invalid(`${path}/${key}`, `Thiếu hoặc sai ${label}.`));
  }
  if (isNonnegative(conditions.startS) && isNonnegative(conditions.endS) && conditions.endS <= conditions.startS) {
    errors.push(invalid(`${path}/endS`, "Mốc kết thúc phải sau mốc bắt đầu."));
  }
}

function validateMetrics(metrics, path, errors) {
  const incomplete = (key, message) => errors.push(issue("METRICS_INCOMPLETE", key ? `${path}/${key}` : path,
    message, "Bổ sung hồ sơ đủ thống kê toàn bộ tập xe và kiểm tra lỗi trước khi đối chứng."));
  if (!isRecord(metrics)) {
    incomplete(null, "Thiếu thống kê của lần chạy.");
    return;
  }
  const start = errors.length;
  if (!isNonnegative(metrics.totalTimeLossVehicleS)) {
    incomplete("totalTimeLossVehicleS", "Tổng timeLoss toàn mạng thiếu hoặc sai.");
  } else if (!Number.isSafeInteger(toMilliVehicleSeconds(metrics.totalTimeLossVehicleS))) {
    incomplete("totalTimeLossVehicleS", "Tổng timeLoss vượt miền số nguyên an toàn khi đổi sang đơn vị 0,001 giây-xe.");
  }
  for (const key of VEHICLE_COUNTS) {
    if (!isCount(metrics[key])) incomplete(key, `Số xe ${key} thiếu hoặc không phải số nguyên không âm.`);
  }
  if (metrics.hasError !== false) incomplete("hasError", "Cờ lỗi còn thiếu hoặc lần chạy có lỗi.");
  if (errors.length > start) return;
  if (metrics.expected === 0) incomplete("expected", "Tập đối chứng không có xe dự kiến.");
  for (const key of ["departed", "arrived"]) {
    if (metrics[key] !== metrics.expected) incomplete(key, `Số xe ${key} khác số xe dự kiến.`);
  }
  for (const key of ["active", "notEntered", "teleported", "removed"]) {
    if (metrics[key] !== 0) incomplete(key, `Số xe ${key} phải bằng 0 để đủ điều kiện đối chứng demo.`);
  }
}

function validateRun(run, path, input, errors) {
  if (!isRecord(run)) {
    errors.push(invalid(path, "Thiếu hồ sơ lần chạy."));
    return;
  }
  if (!isText(run.id)) errors.push(invalid(`${path}/id`, "Thiếu mã lần chạy."));
  validateSource(run.source, `${path}/source`, errors);
  for (const key of ["contextId", "candidateSetId"]) {
    if (run[key] !== input[key]) errors.push(issue("CONDITION_MISMATCH", `${path}/${key}`,
      `Lần chạy thuộc ${key} khác yêu cầu.`, "Nạp các lần chạy thuộc đúng bối cảnh và phiên bản tập ứng viên."));
  }
  validateConditions(run.conditions, `${path}/conditions`, errors);
  validateMetrics(run.metrics, `${path}/metrics`, errors);
  if (run.benefitCi95VehicleS !== undefined && !isNonnegative(run.benefitCi95VehicleS)) {
    errors.push(invalid(`${path}/benefitCi95VehicleS`, "Khoảng tin cậy của lợi ích phải là số không âm."));
  }
}

function compareRuns(baseline, trial, path, errors) {
  for (const [key, label] of Object.entries(CONDITION_TEXT)) {
    const same = key === "seedCount" ? seedCountOf(baseline) === seedCountOf(trial) : baseline.conditions[key] === trial.conditions[key];
    if (!same) {
      const fix = key === "seed" ? `Nạp lần nâng cấp có cùng seed ${baseline.conditions.seed} với ${baseline.id}.`
        : `Nạp lần nâng cấp có cùng ${label} với ${baseline.id}.`;
      errors.push(issue("CONDITION_MISMATCH", `${path}/conditions/${key}`, `Hai lần chạy khác ${label}.`, fix));
    }
  }
  if (baseline.metrics.expected !== trial.metrics.expected) errors.push(issue("CONDITION_MISMATCH",
    `${path}/metrics/expected`, "Hai lần chạy khác số xe dự kiến.", "Dùng cùng tập xe ở lần mốc và lần nâng cấp."));
}

// Amounts are one-time VND. A file that names another currency must not be read as VND.
export const isVnd = money => money?.currency === undefined || money.currency === "VND";

function validateCurrency(money, path, label, errors) {
  if (isRecord(money) && !isVnd(money)) errors.push(invalid(`${path}/currency`, `${label} phải tính bằng VND.`,
    "Quy đổi số tiền sang VND rồi ghi currency là VND, hoặc bỏ trường này."));
}

function validatePlanFields(input, errors) {
  if (!isRecord(input.budget) || !isCount(input.budget.amountVnd)) {
    errors.push(invalid("/input/budget/amountVnd", "Ngân sách phải là số nguyên VND không âm."));
  }
  validateCurrency(input.budget, "/input/budget", "Ngân sách", errors);
  validateSource(input.budget?.source, "/input/budget/source", errors);
  if (input.candidates.length > MAX_PLAN_CANDIDATES) {
    errors.push(invalid(CANDIDATES, `Bộ giải demo nhận tối đa ${MAX_PLAN_CANDIDATES} nút.`,
      "Khai báo rõ tập ứng viên nhỏ dành cho buổi demo hoặc dùng bộ giải có năng lực lớn hơn."));
  }
  for (const [index, candidate] of input.candidates.entries()) {
    const path = `${CANDIDATES}/${index}`;
    if (!isRecord(candidate)) continue;
    for (const key of ["required", "excluded"]) {
      if (typeof candidate[key] !== "boolean") errors.push(invalid(`${path}/${key}`, "Cờ ràng buộc phải là boolean."));
    }
    if (candidate.required === true && candidate.excluded === true) {
      errors.push(issue("NO_FEASIBLE_PLAN", `${path}/excluded`, `Nút ${candidate.nodeId} vừa bắt buộc vừa bị cấm.`,
        "Sửa hai cờ về một trạng thái nhất quán."));
    }
    if (!isRecord(candidate.cost) || !isCount(candidate.cost.amountVnd)) {
      errors.push(invalid(`${path}/cost/amountVnd`, "Thiếu giá gói hoặc giá VND không hợp lệ.",
        `Bổ sung giá nguyên theo VND cho gói ${candidate.packageId} tại ${candidate.nodeId}.`));
    }
    validateCurrency(candidate.cost, `${path}/cost`, `Giá gói ${candidate.packageId} tại ${candidate.nodeId}`, errors);
    validateSource(candidate.cost?.source, `${path}/cost/source`, errors);
    if (isRecord(candidate.cost)) {
      for (const key of ["nodeId", "packageId"]) {
        if (candidate.cost[key] !== candidate[key]) errors.push(issue("CONDITION_MISMATCH", `${path}/cost/${key}`,
          "Báo giá không đúng nút hoặc gói đã tạo lợi ích.", "Nạp giá trọn gói cùng nút và gói với lần thử nâng cấp."));
      }
    }
  }
  const totalCandidateCost = input.candidates.reduce((total, candidate) =>
    isCount(candidate?.cost?.amountVnd) && Number.isSafeInteger(total)
      ? total + candidate.cost.amountVnd : total, 0);
  if (!Number.isSafeInteger(totalCandidateCost)) {
    errors.push(invalid(`${CANDIDATES}/cost`, "Tổng giá ứng viên vượt miền số nguyên an toàn khi tính bằng VND."));
  }
}

export function validateE2(payload, stage = "benefit") {
  const errors = validateEnvelope(payload, "E2");
  if (errors.length) return errors;
  const { input } = payload;
  for (const key of ["contextId", "candidateSetId"]) {
    if (!isText(input[key])) errors.push(invalid(`/input/${key}`, "Thiếu mã bối cảnh hoặc phiên bản tập ứng viên."));
  }
  if (!Array.isArray(input.candidates)) {
    errors.push(invalid(CANDIDATES, "Thiếu mảng ứng viên."));
    return errors;
  }
  const scope = validateCandidateScope(input, errors);
  // Counted from here, so a fault elsewhere in the request does not skip the comparison of the runs.
  const beforeBaseline = errors.length;
  validateRun(input.baseline, BASELINE, input, errors);
  const baseline = input.baseline;
  const baselineValid = errors.length === beforeBaseline;
  if (isRecord(baseline)) {
    for (const field of ["upgradedNodeId", "packageId"]) {
      if (baseline[field] !== null) errors.push(invalid(`${BASELINE}/${field}`, "Lần mốc dùng giá trị null cho nút và gói nâng cấp."));
    }
    if (isRecord(baseline.conditions) && baseline.conditions.metricDefinition !== "network_sum_timeLoss") {
      errors.push(invalid(`${BASELINE}/conditions/metricDefinition`, "Cần tổng timeLoss toàn mạng, tính bằng giây-xe."));
    }
  }
  const nodes = new Set();
  const runIds = new Set([baseline?.id]);
  for (const [index, candidate] of input.candidates.entries()) {
    const path = `${CANDIDATES}/${index}`;
    if (!isRecord(candidate) || !isText(candidate.nodeId) || !isText(candidate.packageId)) {
      errors.push(invalid(path, "Ứng viên phải có mã nút và mã gói nâng cấp."));
      continue;
    }
    if (nodes.has(candidate.nodeId)) errors.push(invalid(`${path}/nodeId`, `Nút ${candidate.nodeId} xuất hiện nhiều lần.`));
    nodes.add(candidate.nodeId);
    if (scope && !scope.all.has(candidate.nodeId)) errors.push(issue("CANDIDATE_OUTSIDE_SET", `${path}/nodeId`,
      `Nút ${candidate.nodeId} không thuộc tập ${input.candidateSetId}.`, "Chỉ nạp nút có trong tập ứng viên đã khai báo."));
    else if (scope && !scope.requested.has(candidate.nodeId)) errors.push(issue("CANDIDATE_OUTSIDE_REQUEST", `${path}/nodeId`,
      `Nút ${candidate.nodeId} không nằm trong tập con E2 yêu cầu.`, "Sửa tập con yêu cầu hoặc bỏ dữ liệu của nút này."));
    const { trial } = candidate;
    const start = errors.length;
    validateRun(trial, `${path}/trial`, input, errors);
    if (errors.length !== start) continue;
    if (runIds.has(trial.id)) errors.push(invalid(`${path}/trial/id`, "Mã lần nâng cấp trùng lần mốc hoặc một lần nâng cấp khác."));
    runIds.add(trial.id);
    for (const [field, expected] of [["upgradedNodeId", candidate.nodeId], ["packageId", candidate.packageId]]) {
      if (trial[field] !== expected) errors.push(issue("CONDITION_MISMATCH", `${path}/trial/${field}`,
        "Hồ sơ nâng cấp không đúng nút hoặc gói được yêu cầu.", `Dùng lần nâng cấp của nút ${candidate.nodeId} với gói ${candidate.packageId}.`));
    }
    if (baselineValid) compareRuns(baseline, trial, `${path}/trial`, errors);
  }
  validateGroupTrials(input, baselineValid, runIds, errors);
  if (scope) {
    const missing = [...scope.requested].filter(nodeId => !nodes.has(nodeId));
    if (missing.length) errors.push(issue("CANDIDATE_COVERAGE", CANDIDATES,
      `Thiếu dữ liệu lợi ích của nút được yêu cầu: ${missing.join(", ")}.`,
      "Bổ sung hồ sơ đối chứng và giá của các nút còn thiếu, hoặc khai báo tập con được yêu cầu rõ ràng."));
  }
  if (stage === "plan") validatePlanFields(input, errors);
  return errors;
}

function inputBasis(input, includeCosts) {
  const records = [{ id: input?.candidateSet?.id, source: input?.candidateSet?.source }, input?.baseline];
  if (includeCosts && isRecord(input?.budget)) records.push({ id: input.requestId, source: input.budget.source });
  for (const candidate of Array.isArray(input?.candidates) ? input.candidates : []) {
    records.push(candidate?.trial);
    if (includeCosts && isRecord(candidate?.cost)) {
      records.push({ id: candidate.packageId, source: candidate.cost.source });
    }
  }
  if (includeCosts) for (const group of Array.isArray(input?.groupTrials) ? input.groupTrials : []) records.push(group?.trial);
  return records.filter(isRecord);
}

// An evidence file may total several seeds. Benefits are then the average of one run.
export const seedCountOf = run => run?.conditions?.seedCount ?? 1;
const groupKey = nodeIds => JSON.stringify([...nodeIds].sort(byId));

export function calculateBenefits(input) {
  const { baseline } = input;
  const average = milli => Math.round(milli / seedCountOf(baseline));
  const baselineMilli = toMilliVehicleSeconds(baseline.metrics.totalTimeLossVehicleS);
  return input.candidates.map(({ nodeId, packageId, trial }) => {
    const baselineFreight = baseline.metrics.freight;
    const trialFreight = trial.metrics.freight;
    const freightAvailable = freightMetricsComplete(baselineFreight) && freightMetricsComplete(trialFreight)
      && baselineFreight.expected === trialFreight.expected;
    return {
      nodeId, packageId, baselineRunId: baseline.id, trialRunId: trial.id,
      benefitMilli: average(baselineMilli - toMilliVehicleSeconds(trial.metrics.totalTimeLossVehicleS)),
      ci95VehicleS: trial.benefitCi95VehicleS ?? null,
      freightBenefitMilli: freightAvailable
        ? average(toMilliVehicleSeconds(baselineFreight.totalTimeLossVehicleS) - toMilliVehicleSeconds(trialFreight.totalTimeLossVehicleS))
        : null,
      freightVehicleCount: freightAvailable ? Math.round(trialFreight.expected / seedCountOf(baseline)) : null,
      freightStatus: freightAvailable ? "available" : baselineFreight || trialFreight ? "incomplete" : "not_reported",
    };
  }).sort((left, right) => byId(left.nodeId, right.nodeId));
}

// Runs where several nodes are upgraded together. Null means the file has none, so single benefits are added.
export function groupBenefits(input) {
  if (!Array.isArray(input.groupTrials)) return null;
  const base = toMilliVehicleSeconds(input.baseline.metrics.totalTimeLossVehicleS);
  return new Map(input.groupTrials.map(({ nodeIds, trial }) => [groupKey(nodeIds), {
    milli: Math.round((base - toMilliVehicleSeconds(trial.metrics.totalTimeLossVehicleS)) / seedCountOf(input.baseline)),
    ci95VehicleS: trial.benefitCi95VehicleS ?? null,
  }]));
}

const sumOf = (byNode, nodeIds) => nodeIds.reduce((total, nodeId) => total + byNode.get(nodeId), 0);
const milliByNode = benefits => new Map(benefits.map(benefit => [benefit.nodeId, benefit.benefitMilli]));

function benefitOfSet(byNode, groups, nodeIds) {
  return groups && nodeIds.length > 1 ? groups.get(groupKey(nodeIds))?.milli : sumOf(byNode, nodeIds);
}

// Every affordable set needs its own run. A missing one must not silently lose against the others.
function missingGroups(input, groups) {
  const candidates = input.candidates.filter(candidate => !candidate.excluded).sort((left, right) => byId(left.nodeId, right.nodeId));
  const missing = [];
  function visit(index, cost, nodeIds) {
    if (missing.length === 5) return;
    if (index === candidates.length) {
      if (nodeIds.length > 1 && !groups.has(groupKey(nodeIds))) missing.push(nodeIds.join(" + "));
      return;
    }
    const candidate = candidates[index];
    if (!candidate.required) visit(index + 1, cost, nodeIds);
    if (candidate.cost.amountVnd <= input.budget.amountVnd - cost) visit(index + 1, cost + candidate.cost.amountVnd, [...nodeIds, candidate.nodeId]);
  }
  visit(0, 0, []);
  return missing;
}

function validateGroupTrials(input, baselineValid, runIds, errors) {
  if (input.groupTrials === undefined) return;
  if (!Array.isArray(input.groupTrials)) {
    errors.push(invalid(GROUPS, "Lần chạy cả nhóm phải là một danh sách."));
    return;
  }
  const packages = new Map(input.candidates.filter(isRecord).map(candidate => [candidate.nodeId, candidate.packageId]));
  const seen = new Set();
  for (const [index, group] of input.groupTrials.entries()) {
    const path = `${GROUPS}/${index}`;
    if (!isRecord(group) || !uniqueNodeIds(group.nodeIds) || group.nodeIds.length < 2 || !group.nodeIds.every(id => packages.has(id))) {
      errors.push(invalid(`${path}/nodeIds`, "Mỗi nhóm cần ít nhất hai nút khác nhau, đều có trong danh sách ứng viên."));
      continue;
    }
    if (seen.has(groupKey(group.nodeIds))) errors.push(invalid(`${path}/nodeIds`, `Nhóm ${group.nodeIds.join(" + ")} xuất hiện nhiều lần.`));
    seen.add(groupKey(group.nodeIds));
    const start = errors.length;
    validateRun(group.trial, `${path}/trial`, input, errors);
    if (errors.length !== start) continue;
    if (runIds.has(group.trial.id)) errors.push(invalid(`${path}/trial/id`, "Mã lần chạy cả nhóm trùng với một lần chạy khác."));
    runIds.add(group.trial.id);
    const { upgrades } = group.trial;
    const matches = Array.isArray(upgrades) && upgrades.length === group.nodeIds.length
      && group.nodeIds.every(id => upgrades.some(row => row?.nodeId === id && row.packageId === packages.get(id)));
    if (!matches) errors.push(issue("CONDITION_MISMATCH", `${path}/trial/upgrades`, "Lần chạy cả nhóm không đúng các nút hoặc gói đang xét.",
      `Dùng lần chạy nâng cấp đúng ${group.nodeIds.map(id => `${id} với gói ${packages.get(id)}`).join(", ")}.`));
    if (baselineValid) compareRuns(input.baseline, group.trial, `${path}/trial`, errors);
  }
}

function displayBenefits(benefits) {
  return benefits.map(({ benefitMilli, freightBenefitMilli, ...source }) => ({
    ...source,
    benefitVehicleS: benefitMilli / MILLI_PER_VEHICLE_SECOND,
    freightBenefitVehicleS: freightBenefitMilli === null ? null : freightBenefitMilli / MILLI_PER_VEHICLE_SECOND,
  }));
}

// FR-W5-30: one line for every node of the candidate set, with a benefit or the reason it is missing.
export function assessReadiness(payload, errors) {
  const input = payload?.input;
  const set = input?.candidateSet;
  if (!isRecord(set) || !uniqueNodeIds(set.nodeIds, true) || !Array.isArray(input.candidates)) return null;
  const requested = new Set(Array.isArray(input.requestedNodeIds) ? input.requestedNodeIds : set.nodeIds);
  const shared = errors.find(error => !error.path.startsWith(CANDIDATES) && !error.path.startsWith("/input/budget")
    && !error.path.startsWith("/input/requestedNodeIds"));
  return [...set.nodeIds].sort(byId).map(nodeId => {
    const missing = (status, reason) => ({ nodeId, status, reason, benefitVehicleS: null });
    if (!requested.has(nodeId)) return missing("not_requested", "Nút nằm ngoài tập con được yêu cầu.");
    const indexes = input.candidates.flatMap((candidate, index) => candidate?.nodeId === nodeId ? [index] : []);
    if (!indexes.length) return missing("missing", "Chưa nạp cặp đối chứng của nút này.");
    if (indexes.length > 1) return missing("missing", "Nút xuất hiện nhiều lần trong hồ sơ.");
    if (shared) return missing("missing", shared.message);
    const path = `${CANDIDATES}/${indexes[0]}`;
    const own = errors.find(error => error.path === path || error.path.startsWith(`${path}/trial`) || error.path === `${path}/packageId`);
    if (own) return missing("missing", own.message);
    const [benefit] = calculateBenefits({ ...input, candidates: [input.candidates[indexes[0]]] });
    return { nodeId, status: "ready", reason: null, benefitVehicleS: benefit.benefitMilli / MILLI_PER_VEHICLE_SECOND };
  });
}

function coverage(input) {
  return {
    candidateSetCount: input.candidateSet.nodeIds.length,
    requestedCount: input.requestedNodeIds === null ? input.candidateSet.nodeIds.length : input.requestedNodeIds.length,
    evaluatedCount: input.candidates.length,
  };
}

function compareIds(left, right) {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const order = byId(left[index], right[index]);
    if (order) return order;
  }
  return left.length - right.length;
}

function isBetterPlan(plan, best) {
  return !best || plan.benefit > best.benefit || (plan.benefit === best.benefit
    && (plan.cost < best.cost || (plan.cost === best.cost && compareIds(plan.ids, best.ids) < 0)));
}

export function choosePlan(input, benefits, groups = null) {
  const byNode = milliByNode(benefits);
  const candidates = input.candidates.filter(candidate => !candidate.excluded)
    .sort((left, right) => byId(left.nodeId, right.nodeId));
  const budget = input.budget.amountVnd;
  const selected = [];
  let best = null;
  function visit(index, cost) {
    if (index === candidates.length) {
      const plan = { ids: [...selected], cost, benefit: benefitOfSet(byNode, groups, selected) };
      if (isBetterPlan(plan, best)) best = plan;
      return;
    }
    const candidate = candidates[index];
    if (!candidate.required) visit(index + 1, cost);
    if (candidate.cost.amountVnd <= budget - cost) {
      selected.push(candidate.nodeId);
      visit(index + 1, cost + candidate.cost.amountVnd);
      selected.pop();
    }
  }
  visit(0, 0);
  return best;
}

// FR-W5-40: second method for small sets. It shares only the tie-break rule with choosePlan.
export function crossCheckPlan(input, benefits, plan, groups = null) {
  const candidateCount = input.candidates.length;
  if (candidateCount > MAX_CROSS_CHECK_CANDIDATES) return { status: "not_applicable", candidateCount };
  const byNode = milliByNode(benefits);
  const subsetsExamined = 2 ** candidateCount;
  let feasibleSubsets = 0;
  let best = null;
  for (let mask = 0; mask < subsetsExamined; mask += 1) {
    const isSelected = index => (mask & (1 << index)) !== 0;
    if (input.candidates.some((candidate, index) => isSelected(index) ? candidate.excluded : candidate.required)) continue;
    const chosen = input.candidates.filter((candidate, index) => isSelected(index));
    const cost = chosen.reduce((total, candidate) => total + candidate.cost.amountVnd, 0);
    if (cost > input.budget.amountVnd) continue;
    feasibleSubsets += 1;
    const option = { ids: chosen.map(candidate => candidate.nodeId).sort(byId), cost,
      benefit: benefitOfSet(byNode, groups, chosen.map(candidate => candidate.nodeId)) };
    if (isBetterPlan(option, best)) best = option;
  }
  const matched = plan === null || best === null ? plan === best
    : plan.cost === best.cost && plan.benefit === best.benefit && compareIds(plan.ids, best.ids) === 0;
  return { status: matched ? "matched" : "mismatched", candidateCount, subsetsExamined, feasibleSubsets };
}

export function crossCheckText(crossCheck) {
  if (crossCheck?.status === "matched") return `Khớp, đã duyệt riêng ${crossCheck.subsetsExamined} tổ hợp của ${crossCheck.candidateCount} nút`;
  if (crossCheck?.status === "not_applicable") return `Không áp dụng vì có ${crossCheck.candidateCount} nút, chỉ đối chiếu khi tối đa ${MAX_CROSS_CHECK_CANDIDATES} nút`;
  return null;
}

// FR-W5-39: recompute cost, benefit and constraints from the input instead of trusting the search.
export function recheckPlan(input, benefits, plan, groups = null) {
  const selected = new Set(plan.ids);
  const chosen = input.candidates.filter(candidate => selected.has(candidate.nodeId));
  const totalCostVnd = chosen.reduce((total, candidate) => total + candidate.cost.amountVnd, 0);
  const totalBenefitMilli = benefitOfSet(milliByNode(benefits), groups, [...selected]);
  const remainingBudgetVnd = input.budget.amountVnd - totalCostVnd;
  const passed = chosen.length === selected.size && remainingBudgetVnd >= 0 && totalCostVnd === plan.cost
    && totalBenefitMilli === plan.benefit && !input.candidates.some(candidate =>
      (candidate.required && !selected.has(candidate.nodeId)) || (candidate.excluded && selected.has(candidate.nodeId)));
  return { passed, totalCostVnd, totalBenefitMilli, remainingBudgetVnd };
}

const withReadiness = (payload, output, errors) => ({ ...output, readiness: assessReadiness(payload, errors) });

export function checkE2(payload) {
  const errors = validateE2(payload);
  return withReadiness(payload, response(payload, "E2", "check", errors,
    errors.length ? null : { kind: "comparison_check", contextId: payload.input.contextId }, inputBasis(payload?.input, false)), errors);
}

export function evaluateE2(payload) {
  const output = benefitOutput(payload);
  return withReadiness(payload, output, output.errors);
}

export function runE2(payload) {
  return withReadiness(payload, planOutput(payload), validateE2(payload));
}

function benefitOutput(payload) {
  const errors = validateE2(payload);
  const input = payload?.input;
  const basis = inputBasis(input, false);
  if (errors.length) return response(payload, "E2", "benefit", errors, null, basis);
  return response(payload, "E2", "benefit", [], {
    kind: "benefits", contextId: input.contextId, coverage: coverage(input),
    benefits: displayBenefits(calculateBenefits(input)),
    benefitUnit: "vehicle_second", interpretation: "estimated",
  }, basis);
}

// Shows what adding single benefits would have chosen, and what the runs say about that choice.
function compareWithSum(input, benefits, groups, plan) {
  const byNode = milliByNode(benefits);
  const row = ({ ids, cost }) => ({ nodeIds: ids, costVnd: cost, sumVehicleS: sumOf(byNode, ids) / MILLI_PER_VEHICLE_SECOND,
    runVehicleS: benefitOfSet(byNode, groups, ids) / MILLI_PER_VEHICLE_SECOND,
    ci95VehicleS: ids.length > 1 ? groups.get(groupKey(ids)).ci95VehicleS : benefits.find(benefit => benefit.nodeId === ids[0])?.ci95VehicleS ?? null });
  return { chosen: row(plan), bySum: row(choosePlan(input, benefits)) };
}

function planOutput(payload) {
  const errors = validateE2(payload, "plan");
  const input = payload?.input;
  const basis = inputBasis(input, true);
  if (errors.length) return response(payload, "E2", "plan", errors, null, basis);
  const benefits = calculateBenefits(input);
  const absoluteBenefitMilli = benefits.reduce((total, row) => total + Math.abs(row.benefitMilli), 0);
  if (!Number.isSafeInteger(absoluteBenefitMilli)) {
    return response(payload, "E2", "plan", [invalid(CANDIDATES, "Tổng trị tuyệt đối lợi ích vượt miền số nguyên an toàn ở độ chính xác 0,001 giây-xe.")], null, basis);
  }
  const groups = groupBenefits(input);
  const missing = groups ? missingGroups(input, groups) : [];
  if (missing.length) return response(payload, "E2", "plan", [issue("GROUP_TRIAL_MISSING", GROUPS,
    `Thiếu lần chạy cả nhóm của ${missing.join(", ")} nên chưa so công bằng được các phương án vừa ngân sách.`,
    "Bổ sung lần chạy của các nhóm này, hoặc bỏ groupTrials để cộng lợi ích từng nút.")], null, basis);
  const plan = choosePlan(input, benefits, groups);
  const crossCheck = crossCheckPlan(input, benefits, plan, groups);
  if (crossCheck.status === "mismatched") return response(payload, "E2", "plan", [issue("PLAN_CHECK_FAILED", CANDIDATES,
    "Phương án không khớp khi đối chiếu bằng cách duyệt độc lập mọi tập con.", "Kiểm tra bộ giải trước khi sử dụng kết quả.")], null, basis);
  if (!plan) return { ...response(payload, "E2", "plan", [issue("NO_FEASIBLE_PLAN", "/input/budget/amountVnd",
    "Ngân sách không đủ cho các nút bắt buộc.", "Kiểm tra tổng giá nhóm bắt buộc hoặc điều chỉnh ngân sách.")], null, basis), crossCheck };
  const { passed, totalCostVnd, totalBenefitMilli, remainingBudgetVnd } = recheckPlan(input, benefits, plan, groups);
  if (!passed) {
    return response(payload, "E2", "plan", [issue("PLAN_CHECK_FAILED", CANDIDATES,
      "Phương án sai khi đối chiếu lại danh sách, giá hoặc ràng buộc.", "Kiểm tra bộ giải trước khi sử dụng kết quả.")], null, basis);
  }
  return response(payload, "E2", "plan", [], {
    kind: "investment_plan", contextId: input.contextId, coverage: coverage(input),
    crossCheck,
    benefits: displayBenefits(benefits), selectedNodeIds: plan.ids,
    totalCostVnd, remainingBudgetVnd, totalBenefitVehicleS: totalBenefitMilli / MILLI_PER_VEHICLE_SECOND,
    benefitUnit: "vehicle_second", interpretation: "estimated",
    ...(groups && { groupComparison: compareWithSum(input, benefits, groups, plan) }),
    rationale: `Chọn danh mục khả thi có tổng lợi ích ước tính lớn nhất. Khi bằng lợi ích, ưu tiên chi phí thấp hơn rồi thứ tự mã nút. ${groups
      ? "Lợi ích của nhóm từ hai nút lấy từ lần chạy nâng cấp cả nhóm, nên đã gồm tác động qua lại giữa các nút trong mô phỏng."
      : "Tổng chỉ số là tổng lợi ích riêng trong cùng bối cảnh. Phép cộng giả định các nút không tương tác với nhau và chưa mô hình hóa tác động kết hợp."}`,
  }, basis);
}
