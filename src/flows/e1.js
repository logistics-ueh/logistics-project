import {
  byId, invalid, isCount, isNonnegative, isRecord, isStoredInteger, isText, issue, response, timeMs, validateEnvelope, validateSource,
} from "./common.js";

const PROFILE = "/input/profile";
const OBS = "/input/observation";
const REPORT = "/input/phaseReport";

function uniqueIds(values) {
  return Array.isArray(values) && values.length > 0 && values.every(isText) && new Set(values).size === values.length;
}

function validateProfile(profile, errors) {
  for (const key of ["freshnessLimitS", "targetGreenTotalS"]) {
    if (!isStoredInteger(profile[key]) || profile[key] === 0) {
      errors.push(invalid(`${PROFILE}/${key}`, "Cấu hình phải có số giây nguyên lớn hơn 0."));
    }
  }
  if (!isNonnegative(profile.maxPhaseSkewS)) {
    errors.push(invalid(`${PROFILE}/maxPhaseSkewS`, "Giới hạn lệch thời điểm phải là số giây không âm."));
  }
  if (!isText(profile.nodeId)) errors.push(invalid(`${PROFILE}/nodeId`, "Thiếu mã nút trong cấu hình."));
  if (!uniqueIds(profile.directionIds)) {
    errors.push(invalid(`${PROFILE}/directionIds`, "Cấu hình cần danh sách mã hướng riêng biệt."));
  }
  if (profile.signalized !== undefined && typeof profile.signalized !== "boolean") {
    errors.push(invalid(`${PROFILE}/signalized`, "Cờ có đèn phải là true hoặc false."));
  } else if (profile.signalized === false) {
    errors.push(invalid(`${PROFILE}/signalized`, "Hồ sơ khai báo nút không có đèn nên không thể tư vấn pha.",
      "Nạp hồ sơ của nút có đèn, hoặc sửa cờ có đèn nếu khai báo nhầm."));
  }
  const directions = new Set(Array.isArray(profile.directionIds) ? profile.directionIds : []);
  if (Object.hasOwn(profile, "lanes")) {
    if (!Array.isArray(profile.lanes)) errors.push(invalid(`${PROFILE}/lanes`, "Danh sách làn phải là mảng."));
    else {
      const ids = new Set();
      for (const [index, lane] of profile.lanes.entries()) {
        if (!isRecord(lane) || !isText(lane.id) || ids.has(lane.id)
          || !uniqueIds(lane.directionIds) || !lane.directionIds.every(id => directions.has(id))) {
          errors.push(invalid(`${PROFILE}/lanes/${index}`, "Làn phải có mã riêng và hướng phục vụ thuộc cấu hình."));
        } else ids.add(lane.id);
      }
    }
  }
  const phases = new Set();
  if (!Array.isArray(profile.phases) || profile.phases.length === 0) {
    errors.push(invalid(`${PROFILE}/phases`, "Cấu hình cần ít nhất một pha."));
  } else {
    for (const [index, phase] of profile.phases.entries()) {
      const path = `${PROFILE}/phases/${index}`;
      if (!isRecord(phase) || !isText(phase.id) || phases.has(phase.id)) {
        errors.push(invalid(path, "Thiếu hoặc trùng mã pha."));
        continue;
      }
      phases.add(phase.id);
      if (!isStoredInteger(phase.minGreenS) || !isStoredInteger(phase.maxGreenS) || phase.maxGreenS === 0 || phase.minGreenS > phase.maxGreenS) {
        errors.push(invalid(path, `Giới hạn xanh của ${phase.id} thiếu hoặc sai.`, "Khai minGreenS và maxGreenS là số giây nguyên, với min ≤ max."));
      }
      if (!uniqueIds(phase.directionIds) || !phase.directionIds.every(id => directions.has(id))) {
        errors.push(invalid(`${path}/directionIds`, `Hướng phục vụ của ${phase.id} thiếu, trùng hoặc ngoài cấu hình.`));
      }
    }
  }
  if (!Array.isArray(profile.transitions)) {
    errors.push(invalid(`${PROFILE}/transitions`, "Thiếu danh sách chuyển pha."));
  } else {
    const seen = new Set();
    for (const [index, transition] of profile.transitions.entries()) {
      const path = `${PROFILE}/transitions/${index}`;
      if (!isRecord(transition) || !phases.has(transition.fromPhaseId) || !phases.has(transition.toPhaseId)
        || transition.fromPhaseId === transition.toPhaseId || !isStoredInteger(transition.yellowS)) {
        errors.push(invalid(path, "Chuyển pha phải nối hai pha khác nhau trong cấu hình và có thời gian vàng là số giây nguyên."));
        continue;
      }
      const pair = JSON.stringify([transition.fromPhaseId, transition.toPhaseId]);
      if (seen.has(pair)) errors.push(invalid(path, "Trùng cặp chuyển pha."));
      seen.add(pair);
    }
  }
}

const byQueue = profile => profile.greenRule?.type === "queue_clearance";

// FR-W5-18: a profile may declare how long a queued vehicle needs, so the green time follows the queue.
function validateGreenRule(profile, errors) {
  const { greenRule: rule } = profile;
  if (rule === undefined || rule === null) return;
  const path = `${PROFILE}/greenRule`;
  if (!isRecord(rule) || rule.type !== "queue_clearance" || !isNonnegative(rule.headwayS) || rule.headwayS === 0 || !isNonnegative(rule.startupS)) {
    errors.push(invalid(path, "Cách tính thời lượng theo hàng chờ cần số giây mỗi xe lớn hơn 0 và thời gian khởi động không âm."));
    return;
  }
  const served = new Set((Array.isArray(profile.lanes) ? profile.lanes : []).flatMap(lane => lane?.directionIds ?? []));
  const without = (Array.isArray(profile.directionIds) ? profile.directionIds : []).filter(id => !served.has(id));
  if (without.length) errors.push(invalid(`${PROFILE}/lanes`, `Chưa khai làn cho ${without.join(", ")} nên không tính được thời gian thoát hàng chờ.`,
    "Khai báo làn phục vụ từng hướng, hoặc dùng tổng xanh mục tiêu cố định."));
}

function validateFallback(profile, errors) {
  const { fallback } = profile;
  if (fallback === undefined || fallback === null) return;
  const path = `${PROFILE}/fallback`;
  if (!isRecord(fallback) || !isText(fallback.id) || !Array.isArray(fallback.steps) || fallback.steps.length === 0) {
    errors.push(invalid(path, "Chương trình dự phòng cần mã và danh sách bước pha."));
    return;
  }
  const phaseIds = new Set(Array.isArray(profile.phases) ? profile.phases.map(phase => phase?.id) : []);
  const seen = new Set();
  for (const [index, step] of fallback.steps.entries()) {
    if (!isRecord(step) || !phaseIds.has(step.phaseId) || seen.has(step.phaseId) || !isStoredInteger(step.greenTotalS) || step.greenTotalS === 0) {
      errors.push(invalid(`${path}/steps/${index}`, "Mỗi bước dự phòng cần một pha riêng có trong hồ sơ và tổng xanh là số giây nguyên dương."));
    } else seen.add(step.phaseId);
  }
}

function validateMeasurements(observation, profile, errors) {
  const path = `${OBS}/measurements`;
  if (!Array.isArray(observation.measurements)) {
    errors.push(invalid(path, "Thiếu danh sách số đo theo hướng."));
    return;
  }
  const directions = new Set(profile.directionIds);
  const reported = new Set();
  const counted = new Set();
  for (const [index, measurement] of observation.measurements.entries()) {
    const row = `${path}/${index}`;
    const seen = measurement?.metric === "count" ? counted : reported;
    if (!isRecord(measurement) || !directions.has(measurement.directionId) || seen.has(measurement.directionId)) {
      errors.push(invalid(row, "Mã hướng bị thiếu, trùng hoặc ngoài cấu hình."));
      continue;
    }
    const { directionId, metric, unit, definition, status, value } = measurement;
    seen.add(directionId);
    // A count is kept as evidence. It never replaces the queue that the advice rule compares.
    if (metric === "count") {
      if (unit !== "vehicle" || definition !== "passed_stop_line" || !isCount(measurement.intervalS) || measurement.intervalS === 0
        || status !== "measured" || !isCount(value)) {
        errors.push(invalid(row, `Số đếm của ${directionId} thiếu giá trị, đơn vị, định nghĩa hoặc khoảng đếm.`,
          `Cung cấp số xe qua vạch dừng của ${directionId} kèm khoảng đếm (intervalS) tính bằng giây.`));
      }
      continue;
    }
    if (metric !== "queue" || unit !== "vehicle" || definition !== "stopped_at_lane_end") {
      errors.push(invalid(row, `Số đo của ${directionId} khác định nghĩa hàng chờ.`, `Cung cấp số xe dừng cuối làn cho ${directionId}.`));
    } else if (value === null && status === "missing") {
      errors.push(issue("MEASUREMENT_MISSING", `${row}/value`, `Thiếu số xe hàng chờ của ${directionId}.`,
        `Bổ sung số xe hàng chờ đã đo cho ${directionId}.`));
    } else if (status !== "measured" || !isCount(value)) {
      errors.push(invalid(`${row}/value`, `Số đo của ${directionId} cần là số nguyên không âm đi kèm trạng thái measured.`));
    }
  }
  for (const direction of new Set(profile.phases.flatMap(phase => phase.directionIds))) {
    if (!reported.has(direction)) errors.push(issue("MEASUREMENT_MISSING", path, counted.has(direction)
      ? `${direction} chỉ có số đếm xe, trong khi quy tắc tư vấn cần hàng chờ.` : `Thiếu dòng đo hàng chờ cho ${direction}.`,
      `Thêm bản ghi số xe hàng chờ đã đo cho ${direction}.`));
  }
}

// Times are ISO with a UTC offset, or seconds on a named simulation clock such as "SIM:RUN1".
export const timeBaseOf = entry => entry?.timeBase ?? "UTC";
const isTimeBase = base => base === "UTC" || (typeof base === "string" && /^SIM:\S+$/.test(base));
const clockMs = (value, base) => base === "UTC" ? timeMs(value) : isNonnegative(value) ? value * 1000 : NaN;

function validateTime(observation, report, freshnessLimitS, maxPhaseSkewS, errors) {
  const base = timeBaseOf(observation);
  const reportBase = timeBaseOf(report);
  for (const [value, path] of [[base, OBS], [reportBase, REPORT]]) {
    if (!isTimeBase(value)) errors.push(invalid(`${path}/timeBase`, "Cơ sở thời gian phải là UTC hoặc SIM: kèm mã đồng hồ mô phỏng."));
  }
  if (!isTimeBase(base) || !isTimeBase(reportBase)) return;
  if (base !== reportBase) {
    errors.push(issue("TIME_BASE_MISMATCH", `${REPORT}/timeBase`,
      `Quan sát dùng đồng hồ ${base}, bản tin pha dùng đồng hồ ${reportBase} nên không trừ được hai mốc.`,
      "Nạp quan sát và bản tin pha lấy từ cùng một đồng hồ."));
    return;
  }
  const evaluation = clockMs(observation.evaluatedAt, base);
  if (!Number.isFinite(evaluation)) errors.push(invalid(`${OBS}/evaluatedAt`, base === "UTC"
    ? "Giờ đánh giá cần thời điểm ISO có độ lệch UTC." : "Giờ đánh giá cần là số giây không âm trên đồng hồ mô phỏng."));
  const observed = clockMs(observation.measuredAt, base);
  const reported = clockMs(report.observedAt, base);
  for (const [time, path] of [[observed, `${OBS}/measuredAt`], [reported, `${REPORT}/observedAt`]]) {
    if (!Number.isFinite(time) || time > evaluation) {
      errors.push(invalid(path, "Mốc quan sát sai định dạng hoặc nằm sau giờ đánh giá."));
    } else if ((evaluation - time) / 1000 > freshnessLimitS) {
      errors.push(issue("STALE_INPUT", path, "Bản tin quá giới hạn độ tươi của cấu hình.",
        "Nạp lại số đo và trạng thái pha cùng mốc mới."));
    }
  }
  if (Number.isFinite(observed) && Number.isFinite(reported)
    && Math.abs(observed - reported) / 1000 > maxPhaseSkewS) {
    errors.push(issue("PHASE_UNCERTAIN", `${REPORT}/observedAt`,
      `Bản tin pha và hàng chờ lệch quá ${maxPhaseSkewS} giây.`,
      "Nạp hai bản tin gần thời điểm nhau hơn theo giới hạn cấu hình."));
  }
}

export function validateE1Profile(payload) {
  const errors = validateEnvelope(payload, "E1");
  if (errors.length) return errors;
  const { profile } = payload.input;
  if (!isRecord(profile) || !isText(profile.id)) errors.push(invalid(PROFILE, "Thiếu đối tượng hoặc mã hồ sơ."));
  else validateSource(profile.source, `${PROFILE}/source`, errors);
  if (errors.length) return errors;
  validateProfile(profile, errors);
  validateGreenRule(profile, errors);
  validateFallback(profile, errors);
  return errors;
}

export function validateE1(payload) {
  const errors = validateE1Profile(payload);
  if (errors.length) return errors;
  const { profile, observation, phaseReport: report } = payload.input;
  for (const [entry, path] of [[observation, OBS], [report, REPORT]]) {
    if (!isRecord(entry) || !isText(entry.id)) errors.push(invalid(path, "Thiếu đối tượng hoặc mã bản tin."));
    else validateSource(entry.source, `${path}/source`, errors);
  }
  if (errors.length) return errors;
  for (const [entry, path] of [[observation, OBS], [report, REPORT]]) {
    for (const [field, expected] of Object.entries({
      profileId: profile.id, profileVersion: profile.source.version, nodeId: profile.nodeId,
    })) {
      if (entry[field] !== expected) errors.push(issue("PROFILE_MISMATCH", `${path}/${field}`,
        `Tham chiếu ${field} khác hồ sơ đang xét.`, `Dùng giá trị ${expected} từ hồ sơ.`));
    }
  }
  if (observation.phaseReportId !== report.id) errors.push(issue("PROFILE_MISMATCH", `${OBS}/phaseReportId`,
    "Quan sát trỏ đến bản tin pha khác.", "Ghép lại đúng bản tin pha của quan sát."));
  validateTime(observation, report, profile.freshnessLimitS, profile.maxPhaseSkewS, errors);
  validateMeasurements(observation, profile, errors);
  const current = profile.phases.find(phase => phase.id === report.phaseId);
  if (!current) errors.push(issue("PHASE_UNCERTAIN", `${REPORT}/phaseId`,
    "Chưa xác nhận được pha hiện tại trong cấu hình.", "Cung cấp mã pha hiện tại có trong hồ sơ."));
  if (report.state !== "green") errors.push(issue("PHASE_UNCERTAIN", `${REPORT}/state`,
    "Demo cần ảnh pha đang xanh để xét giữ hoặc chuyển.", "Nạp bản tin pha đang xanh đã được xác nhận."));
  if (!isNonnegative(report.elapsedS) || (current && report.elapsedS > current.maxGreenS)) {
    errors.push(issue("PHASE_UNCERTAIN", `${REPORT}/elapsedS`, "Thời gian pha đã xanh thiếu hoặc ngoài giới hạn.",
      "Kiểm tra lại bộ đếm pha và thời điểm của bản tin."));
  }
  return errors;
}

// Lanes empty side by side, so the fullest lane sets the time. A direction spreads evenly over its lanes.
function fullestLaneQueue(profile, phase, queue) {
  const lanesOf = id => profile.lanes.filter(lane => lane.directionIds.includes(id)).length;
  return Math.ceil(Math.max(...profile.lanes.map(lane => lane.directionIds.filter(id => phase.directionIds.includes(id))
    .reduce((total, id) => total + queue.get(id) / lanesOf(id), 0))));
}

function greenTime(profile, report, phase, hold, queue) {
  const clamp = seconds => Math.min(phase.maxGreenS, Math.max(phase.minGreenS, seconds));
  // With no vehicle waiting for any phase there is nothing to clear, so the declared target applies.
  const served = profile.phases.flatMap(row => row.directionIds);
  if (!byQueue(profile) || served.every(id => queue.get(id) === 0)) return { greenTotalS: clamp(profile.targetGreenTotalS), clearance: null };
  const { headwayS, startupS } = profile.greenRule;
  const laneQueue = fullestLaneQueue(profile, phase, queue);
  const leadS = hold ? report.elapsedS : startupS;
  // Rounding first keeps 50 × 1.1 at 55 rather than 55.00000000000001, which would add a second.
  const neededS = Math.ceil(Number((leadS + laneQueue * headwayS).toFixed(6)));
  return { greenTotalS: clamp(neededS), clearance: { laneQueue, headwayS, leadS, neededS } };
}

function propose(profile, report, phaseScores, queue) {
  const current = profile.phases.find(phase => phase.id === report.phaseId);
  const transitions = new Map(profile.transitions.filter(rule => rule.fromPhaseId === current.id)
    .map(rule => [rule.toPhaseId, rule]));
  const eligible = [];
  for (const phase of profile.phases) {
    const hold = phase.id === current.id;
    const { greenTotalS, clearance } = greenTime(profile, report, phase, hold, queue);
    const remainingGreenS = greenTotalS - (hold ? report.elapsedS : 0);
    if (remainingGreenS <= 0) continue;
    if (!hold && (report.elapsedS < current.minGreenS || !transitions.has(phase.id))) continue;
    eligible.push({ phase, hold, greenTotalS, remainingGreenS, clearance, transition: transitions.get(phase.id) });
  }
  eligible.sort((left, right) => phaseScores[right.phase.id] - phaseScores[left.phase.id]
    || Number(right.hold) - Number(left.hold) || byId(left.phase.id, right.phase.id));
  return eligible[0];
}

function validAdvice(choice, profile, report) {
  if (!choice || choice.greenTotalS < choice.phase.minGreenS || choice.greenTotalS > choice.phase.maxGreenS
    || choice.remainingGreenS <= 0) return false;
  if (choice.hold) return choice.phase.id === report.phaseId
    && choice.remainingGreenS === choice.greenTotalS - report.elapsedS;
  const current = profile.phases.find(phase => phase.id === report.phaseId);
  return choice.phase.id !== current.id && report.elapsedS >= current.minGreenS
    && profile.transitions.some(rule => rule.fromPhaseId === current.id && rule.toPhaseId === choice.phase.id)
    && choice.remainingGreenS === choice.greenTotalS;
}

// Fallback ignores the queue, so only queue problems may lead to it. The phase report must still be usable.
function isQueueProblem({ code, path }) {
  return path.startsWith(`${OBS}/measurements`) || path === `${OBS}/measuredAt`
    || (code === "PHASE_UNCERTAIN" && path === `${REPORT}/observedAt`);
}

function proposeFallback(profile, report) {
  const { steps } = profile.fallback;
  const currentIndex = steps.findIndex(step => step.phaseId === report.phaseId);
  if (currentIndex < 0) return null;
  const hold = report.elapsedS < steps[currentIndex].greenTotalS;
  const step = hold ? steps[currentIndex] : steps[(currentIndex + 1) % steps.length];
  return {
    hold, greenTotalS: step.greenTotalS,
    phase: profile.phases.find(phase => phase.id === step.phaseId),
    remainingGreenS: step.greenTotalS - (hold ? report.elapsedS : 0),
    transition: profile.transitions.find(rule => rule.fromPhaseId === report.phaseId && rule.toPhaseId === step.phaseId),
  };
}

function attempt(branch, choice, accepted, reason) {
  return { branch, phaseId: choice?.phase.id ?? null, action: choice ? (choice.hold ? "hold" : "change") : null,
    greenTotalS: choice?.greenTotalS ?? null, accepted, reason };
}

function adviceResult(profile, observation, report, choice, details) {
  const { phase, hold, greenTotalS, remainingGreenS, transition } = choice;
  const base = timeBaseOf(observation);
  const observedAt = clockMs(observation.measuredAt, base);
  const evaluatedAt = clockMs(observation.evaluatedAt, base);
  return {
    kind: "recommendation", nodeId: profile.nodeId, currentPhaseId: report.phaseId,
    targetPhaseId: phase.id, action: hold ? "hold" : "change",
    greenTotalS, elapsedS: report.elapsedS, remainingGreenS, applied: false,
    reportedPhaseState: report.state, durationSemantics: "total_green",
    transitionYellowS: hold ? null : transition.yellowS,
    ...details,
    quality: {
      inputStatus: details.fallbackReasons?.some(isQueueProblem) ? "queue_unusable" : "validated",
      observationAgeS: Number.isFinite(observedAt) ? (evaluatedAt - observedAt) / 1000 : null,
      phaseReportAgeS: (evaluatedAt - clockMs(report.observedAt, base)) / 1000,
    },
  };
}

// FR-W5-20: consider the declared program once, then check it with the same rules as normal advice.
function runFallback(payload, reasons, attempts, basis) {
  const { profile, observation, phaseReport: report } = payload?.input ?? {};
  const blocked = (status, reason) => ({
    ...response(payload, "E1", "advice", reasons, null, basis), fallback: { status, reason }, attempts,
  });
  if (!reasons.every(error => error.code === "INVALID_ADVICE" || isQueueProblem(error))) {
    return blocked("not_eligible", "Không xét dự phòng vì hồ sơ hoặc trạng thái pha hiện tại chưa đủ tin cậy.");
  }
  if (!profile.fallback) return blocked("not_configured", "Hồ sơ giao lộ chưa khai báo chương trình dự phòng.");
  const { id } = profile.fallback;
  const choice = proposeFallback(profile, report);
  if (!choice) return blocked("not_applicable", `Chương trình dự phòng ${id} không có pha hiện tại ${report.phaseId}.`);
  if (!validAdvice(choice, profile, report)) {
    const reason = `Phương án của chương trình dự phòng ${id} vi phạm giới hạn xanh hoặc chuyển tiếp của hồ sơ.`;
    attempts.push(attempt("fallback", choice, false, reason));
    return blocked("rejected", reason);
  }
  const rationale = `Dùng chương trình dự phòng ${id} đã khai báo trong hồ sơ, không dựa trên hàng chờ. Phương án đã qua kiểm tra giới hạn xanh và chuyển tiếp.`;
  attempts.push(attempt("fallback", choice, true, rationale));
  return {
    ...response(payload, "E1", "advice", [], adviceResult(profile, observation, report, choice, {
      origin: "fallback", phaseScores: null, fallbackProgramId: id, fallbackReasons: reasons, rationale,
    }), basis),
    fallback: { status: "used", reason: rationale }, attempts,
  };
}

// FR-W5-13: keep the observed part of each phase total and name the directions that are missing.
function summarizeQueue(profile, observation) {
  const measurements = Array.isArray(observation?.measurements) ? observation.measurements.filter(isRecord) : [];
  return profile.phases.map(phase => {
    const queues = new Map(measurements.filter(row => row.metric === "queue" && row.status === "measured" && isCount(row.value))
      .map(row => [row.directionId, row.value]));
    return { phaseId: phase.id,
      observedTotal: phase.directionIds.reduce((total, id) => total + (queues.get(id) ?? 0), 0),
      missingDirectionIds: phase.directionIds.filter(id => !queues.has(id)) };
  });
}

// chooseAdvice is the 4.2 rule. Tests replace it to check that 4.3 rejects an invalid normal choice.
export function runE1(payload, chooseAdvice = propose) {
  const output = advise(payload, chooseAdvice);
  const { profile, observation } = payload?.input ?? {};
  return { ...output, queueSummary: validateE1Profile(payload).length ? null : summarizeQueue(profile, observation) };
}

function advise(payload, chooseAdvice) {
  const errors = validateE1(payload);
  const { profile, observation, phaseReport: report } = payload?.input ?? {};
  const basis = [profile, observation, report].filter(isRecord);
  if (errors.length) return runFallback(payload, errors, [], basis);
  const queue = new Map(observation.measurements.filter(row => row.metric === "queue").map(row => [row.directionId, row.value]));
  const scores = Object.fromEntries(profile.phases.map(phase =>
    [phase.id, phase.directionIds.reduce((total, id) => total + queue.get(id), 0)]));
  if (Object.values(scores).some(score => !isCount(score))) {
    return runFallback(payload, [invalid(`${OBS}/measurements`, "Tổng hàng chờ ngoài miền số nguyên an toàn.")], [], basis);
  }
  const choice = chooseAdvice(profile, report, scores, queue);
  // FR-W5-17 and 18: without an action or a duration the request ends at 4.2. Fallback is only for a choice rejected at 4.3.
  if (!choice) {
    const error = issue("NO_NORMAL_ACTION", `${PROFILE}/transitions`,
      `Chưa xác định được hành động thường: pha ${report.phaseId} đã xanh ${report.elapsedS} giây, không thể giữ tiếp và chưa có pha nào được phép chuyển tới.`,
      "Kiểm tra mục tiêu tổng xanh và chuyển tiếp trong hồ sơ, hoặc gửi bản tin pha mới, rồi tạo yêu cầu tư vấn mới.");
    return {
      ...response(payload, "E1", "advice", [error], null, basis),
      fallback: { status: "not_considered", reason: "Lượt tư vấn dừng ở bước đề xuất hành động nên không xét dự phòng." },
      attempts: [attempt("normal", null, false, error.message)],
    };
  }
  if (!validAdvice(choice, profile, report)) {
    const error = issue("INVALID_ADVICE", PROFILE,
      "Phương án thường vi phạm giới hạn xanh hoặc chuyển tiếp của hồ sơ.",
      "Kiểm tra mục tiêu tổng xanh, chuyển tiếp cho phép và bản tin pha.");
    return runFallback(payload, [error], [attempt("normal", choice, false, error.message)], basis);
  }
  const { phase, clearance } = choice;
  const vn = value => String(value).replace(".", ",");
  const duration = clearance
    ? `Làn đông nhất có ${clearance.laneQueue} xe: ${vn(clearance.leadS)} giây ${choice.hold ? "đã xanh" : "khởi động"} + ${clearance.laneQueue} × ${vn(clearance.headwayS)} giây = ${clearance.neededS} giây, được`
    : `Tổng xanh mục tiêu ${profile.targetGreenTotalS} giây được`;
  const rationale = `${phase.id} đứng đầu trong các pha hợp lệ với ${scores[phase.id]} xe hàng chờ. ${duration} giới hạn trong [${phase.minGreenS}, ${phase.maxGreenS}] giây. Khi bằng điểm, ưu tiên giữ pha hiện tại nếu còn hợp lệ.`;
  return {
    ...response(payload, "E1", "advice", [], adviceResult(profile, observation, report, choice,
      { origin: "normal", phaseScores: scores, rationale, ...(clearance && { clearance }) }), basis),
    fallback: { status: "not_needed", reason: null },
    attempts: [attempt("normal", choice, true, rationale)],
  };
}
