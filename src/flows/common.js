export const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
export const isText = value => typeof value === "string" && value.trim().length > 0;
export const isNonnegative = value => Number.isFinite(value) && value >= 0;
export const isCount = value => Number.isSafeInteger(value) && value >= 0;
// Whole numbers that fit the database integer columns.
export const isStoredInteger = value => isCount(value) && value < 2 ** 31;
export const byId = (left, right) => left < right ? -1 : Number(left > right);

export function issue(code, path, message, missingOrFix) {
  return { code, path, message, missingOrFix };
}

export function invalid(path, message, fix = "Kiểm tra kiểu và giá trị theo hợp đồng dữ liệu v1.") {
  return issue("INVALID_INPUT", path, message, fix);
}

export function timeMs(value) {
  if (typeof value !== "string") return NaN;
  const parts = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!parts) return NaN;
  const day = new Date(parts[1] + "T00:00:00Z");
  if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== parts[1]) return NaN;
  return Date.parse(value);
}

function provenanceRecord(value, recordTime) {
  if (!isRecord(value) || !["assumed", "simulated", "observed"].includes(value.kind)
    || !isText(value.reference) || !isText(value.version)) return null;
  const record = { kind: value.kind, reference: value.reference, version: value.version };
  if (!recordTime) return record;
  return Number.isFinite(timeMs(value.recordedAt)) ? { ...record, recordedAt: value.recordedAt } : null;
}

export function validateSource(source, path, errors) {
  if (!provenanceRecord(source, true)) {
    errors.push(invalid(path, "Thiếu hoặc sai thông tin nguồn.", "Ghi loại dữ liệu, tham chiếu, phiên bản và thời điểm ISO có độ lệch UTC."));
  } else if (!/^\d+$/.test(source.version) || !isStoredInteger(Number(source.version)) || Number(source.version) < 1) {
    errors.push(invalid(`${path}/version`, "Phiên bản của một nguồn dữ liệu cần là số nguyên dương.",
      "Dùng phiên bản số nguyên tăng dần cho từng hồ sơ, tập ứng viên hoặc lần chạy."));
  }
}

export function validateEnvelope(payload, role) {
  if (!isRecord(payload)) return [invalid("", "Tệp phải chứa một đối tượng JSON.")];
  const errors = [];
  if (payload.schemaVersion !== 1) errors.push(invalid("/schemaVersion", "Phiên bản dữ liệu phải là 1."));
  if (!isText(payload.caseId)) errors.push(invalid("/caseId", "Thiếu mã ca."));
  if (payload.role !== role) errors.push(invalid("/role", `Ca này cần vai trò ${role}.`));
  if (!provenanceRecord(payload.provenance, false)) errors.push(invalid("/provenance", "Thiếu nhãn, tham chiếu hoặc phiên bản của bộ dữ liệu."));
  if (!isRecord(payload.input)) errors.push(invalid("/input", "Thiếu đối tượng đầu vào."));
  else if (!isText(payload.input.requestId)) errors.push(invalid("/input/requestId", "Thiếu mã lượt yêu cầu."));
  return errors;
}

export function response(payload, role, stage, errors, result = null, records = []) {
  return {
    schemaVersion: 1,
    caseId: isText(payload?.caseId) ? payload.caseId : null,
    requestId: isText(payload?.input?.requestId) ? payload.input.requestId : null,
    role, stage,
    status: errors.length ? "blocked" : "ok",
    provenance: provenanceRecord(payload?.provenance, false),
    basis: records.flatMap(({ id, source }) => {
      const record = provenanceRecord(source, true);
      return isText(id) && record ? [{ id, source: record }] : [];
    }),
    result: errors.length ? null : result,
    errors,
  };
}
