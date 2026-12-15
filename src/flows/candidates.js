import { byId, invalid, isRecord, isText, issue, response, validateEnvelope, validateSource } from "./common.js";

const NETWORK = "/input/network";
const SCOPE = "/input/scope";

function validateNetwork(network, errors) {
  if (!isRecord(network) || !isText(network.id)) {
    errors.push(invalid(NETWORK, "Thiếu hồ sơ mạng hoặc mã hồ sơ."));
    return;
  }
  validateSource(network.source, `${NETWORK}/source`, errors);
  if (!Array.isArray(network.nodes) || network.nodes.length === 0) {
    errors.push(invalid(`${NETWORK}/nodes`, "Hồ sơ mạng cần ít nhất một nút giao."));
    return;
  }
  const seen = new Set();
  for (const [index, node] of network.nodes.entries()) {
    const path = `${NETWORK}/nodes/${index}`;
    if (!isRecord(node) || !isText(node.nodeId) || seen.has(node.nodeId) || !isText(node.areaId)) {
      errors.push(invalid(path, "Mỗi nút cần mã riêng và mã khu vực."));
      continue;
    }
    seen.add(node.nodeId);
    if (typeof node.signalized !== "boolean" || !isText(node.signalSource)) {
      errors.push(invalid(`${path}/signalized`, `Chưa xác định nút ${node.nodeId} có đèn hay không.`,
        "Khai signalized là true hoặc false, kèm nguồn trong signalSource."));
    }
  }
}

export function validateCandidateScope(payload) {
  const errors = validateEnvelope(payload, "E1");
  if (errors.length) return errors;
  const { network, scope, candidateSet } = payload.input;
  validateNetwork(network, errors);
  if (!isRecord(candidateSet) || !isText(candidateSet.id)) {
    errors.push(invalid("/input/candidateSet", "Thiếu mã tập ứng viên cần công bố."));
  } else validateSource(candidateSet.source, "/input/candidateSet/source", errors);
  if (!isRecord(scope) || !isText(scope.areaId)) {
    errors.push(invalid(`${SCOPE}/areaId`, "Thiếu mã khu vực cần xét."));
    return errors;
  }
  if (scope.criterion !== "existing_signals") {
    errors.push(invalid(`${SCOPE}/criterion`, "Tiêu chí ứng viên phải là nút đang có đèn (existing_signals)."));
  }
  if (errors.length) return errors;
  if (scope.networkId !== network.id || scope.networkVersion !== network.source.version) {
    errors.push(issue("PROFILE_MISMATCH", `${SCOPE}/networkVersion`, "Phạm vi trỏ tới hồ sơ mạng hoặc phiên bản khác.",
      `Dùng hồ sơ ${network.id} phiên bản ${network.source.version}, hoặc nạp đúng hồ sơ được yêu cầu.`));
  }
  if (!network.nodes.some(node => node.areaId === scope.areaId)) {
    errors.push(issue("SCOPE_NOT_FOUND", `${SCOPE}/areaId`, `Hồ sơ ${network.id} không có khu vực ${scope.areaId}.`,
      "Chọn mã khu vực có trong hồ sơ mạng."));
  }
  return errors;
}

// FR-W5-05: keep signalized nodes inside the scope and give a reason for every other node.
export function runCandidates(payload) {
  const errors = validateCandidateScope(payload);
  const { network, scope, candidateSet } = payload?.input ?? {};
  const basis = [network, candidateSet].filter(isRecord);
  if (errors.length) return response(payload, "E1", "candidates", errors, null, basis);
  const nodes = [...network.nodes].sort((left, right) => byId(left.nodeId, right.nodeId)).map(node => {
    const inScope = node.areaId === scope.areaId;
    return {
      nodeId: node.nodeId, name: isText(node.name) ? node.name : node.nodeId, eligible: inScope && node.signalized,
      reason: !inScope ? `Ngoài phạm vi ${scope.areaId}` : node.signalized ? "Có đèn trong phạm vi" : "Không có đèn",
    };
  });
  return response(payload, "E1", "candidates", [], {
    kind: "candidate_set", candidateSetId: candidateSet.id, version: candidateSet.source.version,
    networkId: network.id, networkVersion: network.source.version, areaId: scope.areaId, criterion: scope.criterion,
    nodes, eligibleNodeIds: nodes.filter(node => node.eligible).map(node => node.nodeId),
    rationale: "Tập ứng viên gồm mọi nút đang có đèn trong phạm vi. Giá, ngân sách và lợi ích không dùng để loại nút ở bước này.",
  }, basis);
}
