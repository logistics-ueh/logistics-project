import {
  byId, invalid, isCount, isNonnegative, isRecord, isText, issue, response, timeMs, validateEnvelope, validateSource,
} from "./common.js";

const PROFILE = "/input/profile";
const OBS = "/input/observation";
const REPORT = "/input/phaseReport";

function uniqueIds(values) {
  return Array.isArray(values) && values.length > 0 && values.every(isText) && new Set(values).size === values.length;
}

function validateProfile(profile, errors) {
  for (const key of ["freshnessLimitS", "targetGreenTotalS"]) {
    if (!isNonnegative(profile[key]) || profile[key] === 0) {
      errors.push(invalid(`${PROFILE}/${key}`, "Cấu hình phải có số giây lớn hơn 0."));
    }
  }
  if (!isNonnegative(profile.maxPhaseSkewS)) {
    errors.push(invalid(`${PROFILE}/maxPhaseSkewS`, "Giới hạn lệch thời điểm phải là số giây không âm."));
  }
  if (!isText(profile.nodeId)) errors.push(invalid(`${PROFILE}/nodeId`, "Thiếu mã nút trong cấu hình."));
  if (!uniqueIds(profile.directionIds)) {
    errors.push(invalid(`${PROFILE}/directionIds`, "Cấu hình cần danh sách mã hướng riêng biệt."));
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
      if (!isNonnegative(phase.minGreenS) || !isNonnegative(phase.maxGreenS) || phase.maxGreenS === 0 || phase.minGreenS > phase.maxGreenS) {
        errors.push(invalid(path, `Giới hạn xanh của ${phase.id} thiếu hoặc sai.`, "Khai minGreenS và maxGreenS hợp lệ, với min ≤ max."));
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
        || transition.fromPhaseId === transition.toPhaseId || !isNonnegative(transition.yellowS)) {
        errors.push(invalid(path, "Chuyển pha phải nối hai pha khác nhau trong cấu hình và có thời gian vàng hợp lệ."));
        continue;
      }
      const pair = JSON.stringify([transition.fromPhaseId, transition.toPhaseId]);
      if (seen.has(pair)) errors.push(invalid(path, "Trùng cặp chuyển pha."));
      seen.add(pair);
    }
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
  for (const [index, measurement] of observation.measurements.entries()) {
    const row = `${path}/${index}`;
    if (!isRecord(measurement) || !directions.has(measurement.directionId) || reported.has(measurement.directionId)) {
      errors.push(invalid(row, "Mã hướng bị thiếu, trùng hoặc ngoài cấu hình."));
      continue;
    }
    const { directionId, metric, unit, definition, status, value } = measurement;
    reported.add(directionId);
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
    if (!reported.has(direction)) errors.push(issue("MEASUREMENT_MISSING", path, `Thiếu dòng đo hàng chờ cho ${direction}.`,
      `Thêm bản ghi số xe hàng chờ đã đo cho ${direction}.`));
  }
}

function validateTime(observation, report, freshnessLimitS, maxPhaseSkewS, errors) {
  const evaluation = timeMs(observation.evaluatedAt);
  if (!Number.isFinite(evaluation)) errors.push(invalid(`${OBS}/evaluatedAt`, "Giờ đánh giá cần thời điểm ISO có độ lệch UTC."));
  const observed = timeMs(observation.measuredAt);
  const reported = timeMs(report.observedAt);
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

function propose(profile, report, phaseScores) {
  const current = profile.phases.find(phase => phase.id === report.phaseId);
  const transitions = new Map(profile.transitions.filter(rule => rule.fromPhaseId === current.id)
    .map(rule => [rule.toPhaseId, rule]));
  const eligible = [];
  for (const phase of profile.phases) {
    const hold = phase.id === current.id;
    const greenTotalS = Math.min(phase.maxGreenS, Math.max(phase.minGreenS, profile.targetGreenTotalS));
    const remainingGreenS = greenTotalS - (hold ? report.elapsedS : 0);
    if (remainingGreenS <= 0) continue;
    if (!hold && (report.elapsedS < current.minGreenS || !transitions.has(phase.id))) continue;
    eligible.push({ phase, hold, greenTotalS, remainingGreenS, transition: transitions.get(phase.id) });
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

export function runE1(payload) {
  const errors = validateE1(payload);
  const { profile, observation, phaseReport: report } = payload?.input ?? {};
  const basis = [profile, observation, report].filter(isRecord);
  if (errors.length) return response(payload, "E1", "advice", errors, null, basis);
  const queue = new Map(observation.measurements.map(row => [row.directionId, row.value]));
  const scores = Object.fromEntries(profile.phases.map(phase =>
    [phase.id, phase.directionIds.reduce((total, id) => total + queue.get(id), 0)]));
  if (Object.values(scores).some(score => !isCount(score))) {
    return response(payload, "E1", "advice", [invalid(`${OBS}/measurements`, "Tổng hàng chờ ngoài miền số nguyên an toàn.")], null, basis);
  }
  const choice = propose(profile, report, scores);
  if (!validAdvice(choice, profile, report)) {
    return response(payload, "E1", "advice", [issue("INVALID_ADVICE", PROFILE,
      "Không có phương án giữ hoặc chuyển pha hợp lệ theo cấu hình và thời gian đã chạy.",
      "Kiểm tra mục tiêu tổng xanh, chuyển tiếp cho phép và bản tin pha.")], null, basis);
  }
  const { phase, hold, greenTotalS, remainingGreenS, transition } = choice;
  return response(payload, "E1", "advice", [], {
    kind: "recommendation", nodeId: profile.nodeId, currentPhaseId: report.phaseId,
    targetPhaseId: phase.id, action: hold ? "hold" : "change", origin: "normal",
    greenTotalS, elapsedS: report.elapsedS, remainingGreenS, phaseScores: scores, applied: false,
    reportedPhaseState: report.state, durationSemantics: "total_green",
    transitionYellowS: hold ? null : transition.yellowS,
    quality: {
      inputStatus: "validated",
      observationAgeS: (timeMs(observation.evaluatedAt) - timeMs(observation.measuredAt)) / 1000,
      phaseReportAgeS: (timeMs(observation.evaluatedAt) - timeMs(report.observedAt)) / 1000,
    },
    rationale: `${phase.id} đứng đầu trong các pha hợp lệ với ${scores[phase.id]} xe hàng chờ. Tổng xanh mục tiêu ${profile.targetGreenTotalS} giây được giới hạn trong [${phase.minGreenS}, ${phase.maxGreenS}] giây. Khi bằng điểm, ưu tiên giữ pha hiện tại nếu còn hợp lệ.`,
  }, basis);
}
