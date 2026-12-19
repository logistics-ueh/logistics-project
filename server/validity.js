import { seedCountOf } from "../src/flows/e2.js";
import { canonicalJson } from "./eupor.js";

const same = (left, right) => canonicalJson(left ?? null) === canonicalJson(right ?? null);
const runEvidence = run => run && { id: run.id, version: run.source?.version, conditions: run.conditions, metrics: run.metrics };
const runRef = run => `${run.id} phiên bản ${run.source?.version ?? "?"}`;
const money = amount => `${amount.toLocaleString("vi-VN")} VND`;
const milli = run => Math.round(run.metrics.totalTimeLossVehicleS * 1000);
const groupEvidence = groups => (groups ?? []).map(({ nodeIds, trial }) => ({ nodeIds: [...nodeIds].sort(), run: runEvidence(trial) }))
  .sort((left, right) => left.nodeIds.join() < right.nodeIds.join() ? -1 : 1);
const requestedNodes = input => [...(input.requestedNodeIds ?? input.candidateSet.nodeIds)].sort();
const constraints = input => input.candidates
  .map(({ nodeId, required, excluded }) => ({ nodeId, required, excluded }))
  .sort((left, right) => left.nodeId < right.nodeId ? -1 : 1);

async function compareVersions(database, input, changes, missing) {
  const { id, source } = input.candidateSet;
  const setRow = `${id}@${Number.parseInt(source.version, 10)}`;
  const saved = (await database.query(
    `SELECT t.phien_ban, h.ma_ho_so, h.phien_ban AS ban_ho_so,
       (SELECT max(phien_ban) FROM tap_ung_vien WHERE ma_tap=t.ma_tap) AS tap_moi,
       (SELECT max(phien_ban) FROM ho_so WHERE ma_ho_so=h.ma_ho_so) AS ho_so_moi
     FROM tap_ung_vien t JOIN ho_so h ON h.ma_ban_hs=t.ma_ban_hs WHERE t.ma_ban_tap=$1`, [setRow])).rows[0];
  if (!saved) {
    missing.push(`Tập ứng viên ${setRow}`);
    return;
  }
  if (saved.tap_moi > saved.phien_ban) changes.push({ component: "candidateSet", label: `Tập ứng viên ${id}`,
    saved: `phiên bản ${saved.phien_ban}`, current: `phiên bản ${saved.tap_moi}` });
  if (saved.ho_so_moi > saved.ban_ho_so) changes.push({ component: "configuration", label: `Hồ sơ cấu hình ${saved.ma_ho_so}`,
    saved: `phiên bản ${saved.ban_ho_so}`, current: `phiên bản ${saved.ho_so_moi}` });
}

async function compareEvidence(database, input, changes, missing) {
  const scope = [input.contextId, input.candidateSetId];
  const latest = (await database.query(
    `SELECT p.payload->'input'->'baseline' AS run, p.payload->'input'->'groupTrials' AS groups
     FROM eupor_request_payloads p JOIN yeu_cau q ON q.ma_yc=p.ma_yc
     WHERE q.vai_tro='E2' AND p.payload->'input'->>'contextId'=$1 AND p.payload->'input'->>'candidateSetId'=$2
       AND p.response->>'status'='ok'
     ORDER BY q.luc_nhan DESC LIMIT 1`, scope)).rows[0];
  const baseline = latest?.run;
  const trials = new Map((await database.query(
    `SELECT DISTINCT ON (c->>'nodeId') c->>'nodeId' AS node, c->>'packageId' AS package, c->'trial' AS run
     FROM eupor_request_payloads p JOIN yeu_cau q ON q.ma_yc=p.ma_yc,
       jsonb_array_elements(p.payload->'input'->'candidates') c
     WHERE q.vai_tro='E2' AND p.payload->'input'->>'contextId'=$1 AND p.payload->'input'->>'candidateSetId'=$2
       AND p.response->>'status'='ok'
     ORDER BY c->>'nodeId', q.luc_nhan DESC`, scope)).rows.map(row => [row.node, row]));
  if (!baseline) {
    missing.push(`Hồ sơ đối chứng của bối cảnh ${input.contextId}`);
    return;
  }
  for (const [key, label] of [["baseConfigId", "Cấu hình nền"], ["networkId", "Mạng"]]) {
    const [before, now] = [input.baseline.conditions[key], baseline.conditions[key]];
    if (before !== now) changes.push({ component: "configuration", label, saved: before, current: now });
  }
  if (!same(runEvidence(input.baseline), runEvidence(baseline))) changes.push({ component: "evidence",
    label: "Lần chạy mốc", saved: runRef(input.baseline), current: runRef(baseline) });
  if (!same(groupEvidence(input.groupTrials), groupEvidence(latest.groups))) changes.push({ component: "evidence",
    label: "Lần chạy cả nhóm", saved: `${input.groupTrials?.length ?? 0} nhóm`, current: `${latest.groups?.length ?? 0} nhóm, nội dung khác` });
  for (const { nodeId, packageId, trial } of input.candidates) {
    const current = trials.get(nodeId);
    if (!current) {
      missing.push(`Lần chạy thử của nút ${nodeId}`);
      continue;
    }
    if (packageId !== current.package || !same(runEvidence(trial), runEvidence(current.run))) changes.push({ component: "evidence",
      label: `Lần chạy thử nút ${nodeId}`, saved: `${runRef(trial)}, gói ${packageId}`, current: `${runRef(current.run)}, gói ${current.package}` });
    const before = Math.round((milli(input.baseline) - milli(trial)) / seedCountOf(input.baseline));
    const now = Math.round((milli(baseline) - milli(current.run)) / seedCountOf(baseline));
    if (before !== now) changes.push({ component: "benefit", label: `Lợi ích nút ${nodeId}`,
      saved: `${before / 1000} giây-xe`, current: `${now / 1000} giây-xe` });
  }
}

// Conditions belong to one planner, so another E2 account trying a different budget has no effect here.
async function compareConditions(database, input, ownerId, changes, missing) {
  const latest = (await database.query(
    `SELECT p.payload->'input' AS input
     FROM eupor_request_payloads p JOIN yeu_cau q ON q.ma_yc=p.ma_yc
     WHERE q.vai_tro='E2' AND q.loai_yc='plan' AND q.created_by IS NOT DISTINCT FROM $3::uuid
       AND p.payload->'input'->>'contextId'=$1 AND p.payload->'input'->>'candidateSetId'=$2
       AND (p.response->>'status'='ok'
         OR (p.response->'errors'->0->>'code'='NO_FEASIBLE_PLAN' AND p.response->'errors'->0->>'path'='/input/budget/amountVnd'))
     ORDER BY q.luc_nhan DESC LIMIT 1`, [input.contextId, input.candidateSetId, ownerId])).rows[0]?.input;
  if (!latest) {
    missing.push("Điều kiện đầu tư đã lưu");
    return;
  }
  if (input.budget.amountVnd !== latest.budget.amountVnd) changes.push({ component: "budget", label: "Ngân sách",
    saved: money(input.budget.amountVnd), current: money(latest.budget.amountVnd) });
  if (!same(requestedNodes(input), requestedNodes(latest))) changes.push({ component: "scope", label: "Nút được yêu cầu",
    saved: requestedNodes(input).join(", "), current: requestedNodes(latest).join(", ") });
  else if (!same(constraints(input), constraints(latest))) changes.push({ component: "constraints", label: "Nút bắt buộc hoặc bị cấm",
    saved: "theo bản đã lưu", current: "đã đổi ở yêu cầu mới hơn" });
  for (const { nodeId, packageId, cost } of input.candidates) {
    const now = latest.candidates.find(candidate => candidate.nodeId === nodeId);
    if (now && (now.packageId !== packageId || now.cost.amountVnd !== cost.amountVnd)) changes.push({ component: "price",
      label: `Giá gói nút ${nodeId}`, saved: `${packageId}: ${money(cost.amountVnd)}`, current: `${now.packageId}: ${money(now.cost.amountVnd)}` });
  }
}

const validityLabels = {
  current: "Hiện hành", outdated: "Lịch sử, cần tính lại", unverified: "Chưa xác minh được", not_applicable: "Bản lưu tại thời điểm lập",
};

// FR-W5-45: compare a saved E2 result with the newest stored data. The saved report itself never changes.
export async function reportValidity(database, report) {
  const changes = [];
  const missing = [];
  const { payload, response } = report.ban_chup_bang ?? {};
  const isE2Result = report.vai_tro === "E2" && ["benefit", "plan"].includes(response?.stage) && response.result;
  if (isE2Result) {
    const { input } = payload;
    await compareVersions(database, input, changes, missing);
    await compareEvidence(database, input, changes, missing);
    if (response.stage === "plan") await compareConditions(database, input, report.created_by, changes, missing);
  }
  const status = !isE2Result ? "not_applicable" : missing.length ? "unverified" : changes.length ? "outdated" : "current";
  return { status, label: validityLabels[status], changes, missing };
}
