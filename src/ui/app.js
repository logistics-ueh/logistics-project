import { runE1, validateE1Profile } from "../flows/e1.js";
import { runCandidates } from "../flows/candidates.js";
import { crossCheckText, seedCountOf, evaluateE2, runE2, validateE2 } from "../flows/e2.js";
import { icon } from "./icons.js";
import { areas, currentAccount, apiRequest, authenticate, endSession, loadReportHistory, loginForm, onSessionEnded, restoreSession, roleSections, profileDialog, wireProfileTabs } from "./accounts.js";

const routes = {
  "/e1/ho-so": ["E1", "Hồ sơ giao lộ", "Kiểm tra cấu hình trước khi xem quan sát và đề xuất pha.", "document"],
  "/e1/ung-vien": ["E1", "Giao lộ ứng viên", "Lọc các nút có đèn trong phạm vi nghiên cứu để chuyển sang đối chứng và đầu tư.", "map", "E1-candidates"],
  "/e1/quan-sat": ["E1", "Quan sát và khuyến nghị", "Đối chiếu hàng chờ theo hướng với pha đã báo cáo để tạo khuyến nghị.", "signal"],
  "/e2/doi-chung": ["E2", "Đối chứng và lợi ích", "So các lần chạy cùng bối cảnh trước khi tính lợi ích theo nút.", "chart"],
  "/e2/chon-nut": ["E2", "Chọn nút đầu tư", "Xem danh mục theo ngân sách, giá gói và ràng buộc của tập ứng viên.", "wallet"],
};
const labels = {
  "e1-hop-le": "Hàng chờ hợp lệ — QS1", "e1-thieu-h2": "Thiếu số đo hướng H2",
  "e1-du-phong": "Thiếu H2, có chương trình dự phòng", "e1-ung-vien": "Khu mẫu, 6 nút",
  "e2-hop-le": "Đối chứng hợp lệ — 100 triệu", "e2-ngan-sach-50tr": "Ngân sách 50 triệu",
  "e2-lech-seed": "Đối chứng lệch seed",
  "e1-so-dem": "H2 chỉ có số đếm xe", "e1-dong-ho-mo-phong": "Mốc giờ theo đồng hồ mô phỏng",
  "e1-theo-hang-cho": "Thời lượng theo số xe — 4 hướng",
  "e2-nhieu-nut": "SUMO, 4 nút — 200 triệu", "e2-thieu-doi-chung": "4 nút, nút D thiếu đối chứng",
};
const kind = { assumed: "Dữ liệu giả định", simulated: "Dữ liệu mô phỏng", observed: "Dữ liệu quan sát" };
// A workspace is the role, except for views that open a different kind of file.
const states = { E1: {}, "E1-candidates": {}, E2: {} };
const defaultCases = { E1: "e1-hop-le", "E1-candidates": "e1-ung-vien", E2: "e2-hop-le" };
const workspaceOf = entry => entry.workspace ?? entry.role;
const format = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 3 });
const app = document.querySelector("#app");
const dialog = document.querySelector("#detail");
const show = value => String(value ?? "—").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const list = value => Array.isArray(value) ? value : [];
const num = value => Number.isFinite(value) ? format.format(value) : "—";
// Whole numbers are enough on screen for large totals. Reports and CSV keep every digit.
const vehicleS = value => `${num(Math.abs(value) >= 100 ? Math.round(value) : value)} giây-xe`;
const withCi = (value, ci) => `${vehicleS(value)}${Number.isFinite(ci) ? ` ± ${num(Math.round(ci))}` : ""}`;
const seedText = run => { const { seed, seedCount = 1 } = run?.conditions ?? {}; return seedCount > 1 ? `${show(seed)} và ${num(seedCount - 1)} seed kế tiếp` : show(seed); };
const money = value => Number.isFinite(value) ? `${num(value)} ₫` : "—";
const txtList = values => list(values).map(show).join(", ") || "—";
const locationRoute = () => location.hash.slice(1) || "/";
let fixtures = [];
let opener;
let reportHistory = [];
let reportSearch = "";
const reportKinds = { operational: "Vận hành", comparison: "Đối chứng và lợi ích", investment: "Đầu tư", candidate_set: "Giao lộ ứng viên" };
const reportStates = { ok: "Có kết quả", blocked: "Bị chặn" };
const label = (labels, value) => show(labels[value] ?? value);
const localTime = value => Number.isNaN(Date.parse(value)) ? String(value ?? "—") : new Date(value).toLocaleString("vi-VN");
const moment = (value, entry) => String(entry?.timeBase ?? "").startsWith("SIM:") ? `giây ${value} trên đồng hồ ${entry.timeBase}` : value;
const tableLabels = { result: "Xuất CSV kết quả", observation: "Xuất CSV quan sát", comparison: "Xuất CSV đối chứng" };

function active() {
  const route = locationRoute();
  const meta = routes[route];
  const workspace = meta?.[4] ?? meta?.[0];
  return { route, role: meta?.[0], workspace, meta, state: states[workspace] };
}

// The last person signed in on this page, and why the sign-in form is showing.
let lastAccountId = null;
let signInNotice = "";

function resetWork() {
  reportHistory = [];
  reportSearch = "";
  for (const workspace of Object.keys(defaultCases)) useCase(workspace, defaultCases[workspace]);
}

onSessionEnded(message => {
  signInNotice = message;
  reportHistory = [];
  dialog.close();
  render(true);
});

function useCase(workspace, caseId) {
  const entry = fixtures.find(item => workspaceOf(item) === workspace && item.caseId === caseId);
  if (!entry) return;
  states[workspace] = { payload: structuredClone(entry.payload), sampleId: entry.caseId };
}

function button(action, label, secondary = false) {
  const actionIcons = {"profile-check":"check", "compare-check":"check", candidates:"check", advice:"signal", benefit:"chart", plan:"wallet"};
  const emphasis = action === "advice" || action === "plan" ? " priority" : "";
  return `<button type="button" class="button${secondary ? " secondary" : ""}${emphasis}" data-action="${action}">${actionIcons[action] ? icon(actionIcons[action]) : ""}${label}</button>`;
}
function link(route, label, secondary = false) {
  return `<a class="button${secondary ? " secondary" : " next"}" href="#${route}">${label}${secondary ? "" : icon("arrow")}</a>`;
}
function pill(text, variant = "") {
  return `<span class="pill ${variant}">${variant === "bad" ? icon("alert") : variant === "ok" ? icon("check") : '<i aria-hidden="true"></i>'}${show(text)}</span>`;
}
function fact(label, value, foot, symbol) {
  return `<div class="card"><div class="stat-label"><span>${label}</span><span class="stat-icon">${icon(symbol)}</span></div><strong>${show(value)}</strong><small>${show(foot)}</small></div>`;
}
function definitions(rows) {
  return `<dl>${rows.map(([key, value]) => `<dt>${show(key)}</dt><dd>${show(value)}</dd>`).join("")}</dl>`;
}
function table(headers, rows) {
  return `<div class="table-scroll"><table><thead><tr>${headers.map(item => `<th scope="col">${item}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(value => `<td>${value}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
const brand = `<span class="brand-icon" aria-hidden="true"><i></i><i></i><i></i></span><span>EUPOR</span>`;

function signalPreview() {
  const colors = [["red","Đỏ"], ["amber","Vàng"], ["green","Xanh"]];
  return `<fieldset class="signal-preview"><legend class="sr-only">Thử màu đèn tín hiệu minh họa</legend>
    <div class="signal-head">${icon("signal")}<span>Đèn tín hiệu<small>Chỉ minh họa</small></span></div>
    <div class="signal-choices">${colors.map(([color,label]) => `<label class="signal-choice ${color}">
      <input type="radio" name="signal-preview" value="${color}"${color === "green" ? " checked" : ""}>
      <span class="signal-lamp" aria-hidden="true"></span><span>${label}</span></label>`).join("")}</div>
  </fieldset>`;
}

function welcome() {
  return `<main id="main" class="welcome login-page" tabindex="-1">
    <header class="welcome-header">
      <div class="brand">${brand}</div>
      ${pill("Dữ liệu giả định", "warn")}
    </header>
    <div class="login-grid">${loginForm()}<section class="welcome-cover" aria-labelledby="cover-title">
      <img class="cover-photo" src="assets/giao-lo-signal.png" alt="" fetchpriority="high">
      <div class="cover-copy">
        <p class="overline">Hỗ trợ quyết định giao thông</p>
        <h1 id="cover-title">Vận hành và<br><em>đầu tư giao thông</em></h1>
        <p>Kiểm tra căn cứ, đề xuất pha đèn và chọn nút nâng cấp theo ngân sách.</p>
      </div>
      ${signalPreview()}
    </section></div>
  </main>`;
}

function toolbar(workspace, state) {
  const options = fixtures.filter(entry => workspaceOf(entry) === workspace).map(entry =>
    `<option value="${show(entry.caseId)}"${entry.caseId === state.sampleId ? " selected" : ""}>${show(labels[entry.caseId] || entry.caseId)}</option>`);
  return `<div class="toolbar">
    <label class="field">Bộ dữ liệu mẫu<select id="sample-select">${state.sampleId ? "" : '<option selected value="">Tệp JSON đã mở</option>'}${options.join("")}</select></label>
    ${button("load", "Nạp ca mẫu", true)}
    <label class="field file-label"><span>Mở JSON</span><span class="file-control"><b>${icon("upload")}Chọn tệp</b><span>${state.fileName ? show(state.fileName) : "Chưa chọn tệp"}</span></span>
    <input class="json-input" id="json-file" type="file" accept=".json,application/json" aria-label="Mở JSON"></label>
  </div><div id="file-note" role="status">${state.notice ? `<div class="notice${state.fileError ? " error" : ""}">${show(state.notice)}</div>` : ""}</div>`;
}

function profilePanel(data) {
  const profile = data.profile ?? {};
  return `<section class="panel"><h2>Hướng, làn và pha</h2>
    ${definitions([["Đèn tín hiệu", profile.signalized === true ? "Có, khai báo trong hồ sơ" : profile.signalized === false ? "Không có đèn" : "Suy ra từ chương trình pha"],
      ["Các hướng", list(profile.directionIds).join(", ") || "—"],
      ["Các làn", list(profile.lanes).map(lane => `${lane?.id ?? "—"} → ${list(lane?.directionIds).join(", ")}`).join(" · ") || "—"],
      ["Giới hạn lệch mốc", `${num(profile.maxPhaseSkewS)} giây`]])}
    ${table(["Pha", "Hướng phục vụ", "Min–max xanh"], list(profile.phases).map(phase =>
      [show(phase?.id), txtList(phase?.directionIds), `${num(phase?.minGreenS)}–${num(phase?.maxGreenS)} giây`]))}
    <div class="actions">${button("profile-check", "Kiểm tra hồ sơ")}${button("profile-detail", "Xem cấu hình", true)}${link("/e1/quan-sat", "Tiếp tục đến quan sát")}</div>
  </section>`;
}

function candidatePanel(data) {
  const scope = data.scope ?? {};
  return `<section class="panel"><h2>Nút trong hồ sơ mạng</h2>
    ${definitions([["Khu vực xét", scope.areaId], ["Hồ sơ mạng", `${scope.networkId ?? "—"} phiên bản ${scope.networkVersion ?? "—"}`],
      ["Tiêu chí", scope.criterion === "existing_signals" ? "Nút đang có đèn" : scope.criterion]])}
    ${table(["Nút", "Khu vực", "Đèn tín hiệu"], list(data.network?.nodes).map(node => [show(node?.name ?? node?.nodeId), show(node?.areaId),
      node?.signalized === true ? "Có" : node?.signalized === false ? "Không" : pill("Chưa rõ", "bad")]))}
    <div class="actions">${button("candidates", "Lọc ứng viên")}${button("source", "Xem nguồn", true)}</div>
  </section>`;
}

function validityHtml({ status, label, changes, missing }) {
  if (status === "not_applicable") return "";
  const tone = status === "current" ? "ok" : status === "outdated" ? "warn" : "bad";
  return `<p>${pill(label, tone)}</p>${missing.length ? `<p>Không đọc được: ${missing.map(show).join(", ")}</p>` : ""}
    ${changes.length ? table(["Thành phần đã đổi", "Trong báo cáo", "Hiện tại"], changes.map(change => [show(change.label), show(change.saved), show(change.current)])) : ""}`;
}

function measureState(row) {
  if (row?.status === "missing" || row?.value === null) return pill("Thiếu số đo", "bad");
  if (!Number.isSafeInteger(row?.value) || row.value < 0 || row.status !== "measured") return pill("Số đo sai", "bad");
  return row.value === 0 ? pill("0 đã đo", "ok") : pill("Đã đo", "ok");
}

function observationPanel(data) {
  const report = data.phaseReport ?? {};
  const observation = data.observation ?? {};
  return `<section class="panel"><h2>Hàng chờ theo hướng</h2>
    <p>${show(observation.id)} · ${show(moment(observation.measuredAt, observation))}</p>
    ${table(["Hướng", "Loại số đo", "Số xe", "Trạng thái"], list(observation.measurements).map((row, index) => [
      show(row?.directionId),
      row?.metric === "count" ? `Số đếm trong ${num(row.intervalS)} giây` : "Hàng chờ",
      row && typeof row === "object" ? `<input class="measure" type="number" min="0" step="1" aria-label="Số xe ${show(row.directionId ?? index + 1)}" data-measure="${index}" value="${show(row.value ?? "")}">` : "—",
      `<span id="measure-state-${index}">${measureState(row)}</span>`,
    ]))}
    <div class="phase-block">
      <h3>Pha đang được báo cáo</h3>
      ${definitions([["Pha", report.phaseId], ["Đã xanh", `${num(report.elapsedS)} giây`], ["Bản tin", report.id], ["Mốc bản tin", moment(report.observedAt, report)]])}
    </div>
    <div class="actions">${button("advice", "Tạo khuyến nghị")}${button("source", "Xem nguồn", true)}</div>
  </section>`;
}

function comparePanel(data) {
  const base = data.baseline ?? {};
  const candidates = list(data.candidates);
  return `<section class="panel"><h2>Cặp lần chạy</h2>
    <p>Bối cảnh ${show(data.contextId)} · Tập ${show(data.candidateSetId)}</p>
    ${table(["Mã lần chạy", "Seed", base.conditions?.seedCount > 1 ? "timeLoss toàn mạng, trung bình một seed" : "timeLoss toàn mạng"], [base, ...candidates.map(row => row?.trial), ...list(data.groupTrials).map(row => row?.trial)]
      .map(run => [show(run?.id), seedText(run), vehicleS(run?.metrics?.totalTimeLossVehicleS / seedCountOf(run))]))}
    <div class="actions">${button("compare-check", "Kiểm tra đối chứng", true)}${button("benefit", "Tính lợi ích")}${button("compare-detail", "Xem điều kiện", true)}${link("/e2/chon-nut", "Sang chọn nút")}</div>
  </section>`;
}

function investmentPanel(data) {
  const value = data.budget?.amountVnd;
  return `<section class="panel"><h2>Ngân sách và giá gói</h2>
    <label class="field">Ngân sách (VND)<input id="budget" type="number" min="0" step="1" value="${show(value ?? "")}"></label>
    <h3>Ứng viên trong yêu cầu</h3>
    ${table(["Nút / gói", "Giá trọn gói (VND)", "Ràng buộc"], list(data.candidates).map((row, index) => [
      `${show(row?.nodeId)} / ${show(row?.packageId)}`,
      row && typeof row === "object" ? `<input class="cost" type="number" min="0" step="1" aria-label="Giá gói ${show(row.packageId ?? index + 1)}" data-cost="${index}" value="${show(row.cost?.amountVnd ?? "")}">` : "—",
      row?.required && row?.excluded ? "Bắt buộc và bị cấm" : row?.required ? "Bắt buộc" : row?.excluded ? "Bị cấm" : "Tùy chọn",
    ]))}
    <div class="actions">${button("plan", "Tạo phương án")}${button("source", "Xem nguồn", true)}${link("/e2/doi-chung", "Quay lại đối chứng", true)}</div>
  </section>`;
}

function errorsHtml(errors) {
  return `<ul class="error-list">${errors.map(error => `<li><strong>${show(error.message)}</strong><br>${show(error.missingOrFix)}<code>${show(error.code)} ${show(error.path)}</code></li>`).join("")}</ul>`;
}

const resultTitles = { "ho-so": "Kết quả kiểm tra", "ung-vien": "Tập ứng viên", "quan-sat": "Khuyến nghị vận hành", "doi-chung": "Lợi ích theo nút", "chon-nut": "Phương án đầu tư" };
const resultTitle = (view, status) => `<div class="status-title"><h2>${resultTitles[view]}</h2>${status}</div>`;

function readinessHtml(rows) {
  const requested = rows.filter(row => row.status !== "not_requested");
  return `<h3>Mức sẵn sàng của từng nút</h3><p>Đủ dữ liệu ${num(requested.filter(row => row.status === "ready").length)}/${num(requested.length)} nút được yêu cầu.</p>
    ${table(["Nút", "Trạng thái", "Lợi ích hoặc lý do thiếu"], rows.map(row => [show(row.nodeId),
      row.status === "ready" ? pill("Đủ dữ liệu", "ok") : row.status === "missing" ? pill("Còn thiếu", "bad") : pill("Không yêu cầu"),
      row.status === "ready" ? vehicleS(row.benefitVehicleS) : show(row.reason)]))}`;
}

function queueSummaryHtml(rows) {
  return `<h3>Hàng chờ đã quan sát theo pha</h3>${table(["Pha", "Tổng đã đo", "Hướng còn thiếu"], rows.map(row =>
    [show(row.phaseId), `${num(row.observedTotal)} xe`, row.missingDirectionIds.length ? txtList(row.missingDirectionIds) : "Đủ"]))}`;
}

function traceHtml({ requestId, versionNotices }) {
  return `${list(versionNotices).map(notice => `<div class="notice">${show(notice.message)}</div>`).join("")}
    ${requestId ? `<p class="request-code">Mã yêu cầu: <code>${show(requestId)}</code></p>` : ""}`;
}

function groupHtml(comparison) {
  if (!comparison) return "";
  const { chosen, bySum } = comparison;
  const same = chosen.nodeIds.join() === bySum.nodeIds.join();
  const rows = same ? [chosen] : [chosen, bySum];
  const cells = (name, value) => [name, ...rows.map(value)];
  // Overlapping intervals mean the runs do not separate the two choices clearly.
  const overlap = !same && Math.abs(chosen.runVehicleS - bySum.runVehicleS) < (chosen.ci95VehicleS ?? 0) + (bySum.ci95VehicleS ?? 0);
  const saved = bySum.costVnd - chosen.costVnd;
  const notes = [same ? "Hai cách cho cùng danh mục." : "Cộng từng nút bỏ qua tác động qua lại giữa các nút nên chọn danh mục khác.",
    overlap ? `Hai khoảng ± còn chồng nhau, nên chưa thể nói lợi ích hai danh mục khác nhau rõ rệt${saved > 0 ? `; danh mục được chọn rẻ hơn ${money(saved)}` : ""}.` : "",
    Number.isFinite(chosen.ci95VehicleS) ? "± là khoảng tin cậy 95% qua các seed." : ""];
  return `<h3>So hai cách chọn</h3>
    ${table(["", "Theo mô phỏng cả nhóm", ...(same ? [] : ["Nếu chỉ cộng từng nút"])], [
      cells("Nút", row => row.nodeIds.map(show).join(" + ") || "Không chọn"),
      cells("Tổng chi", row => money(row.costVnd)),
      cells("Cộng từng nút", row => vehicleS(row.sumVehicleS)),
      cells("Mô phỏng cả nhóm", row => withCi(row.runVehicleS, row.ci95VehicleS))])}
    <p>${notes.filter(Boolean).join(" ")}</p>`;
}

function freightHtml(row) {
  if (row.freightStatus === "available") return `${vehicleS(row.freightBenefitVehicleS)}${row.freightVehicleCount ? ` (${num(row.freightVehicleCount)} xe)` : ""}`;
  return row.freightStatus === "incomplete" ? "Thiếu chỉ số xe hàng" : "Không có dữ liệu";
}

function resultHtml(route, state, readOnly = false) {
  const view = route.split("/").at(-1);
  const outcome = state.result?.view === view ? state.result : null;
  if (!outcome) return resultTitle(view, pill("Chờ thao tác")) + `<div class="result-placeholder">${icon("pulse")}<p>Chạy kiểm tra hoặc tính toán để xem kết quả từ dữ liệu đang mở.</p></div>`;
  const trace = readOnly ? "" : traceHtml(outcome);
  const saved = outcome.reportId && !readOnly ? button("save", "Xem báo cáo đã lưu", true) : "";
  const { errors, stage } = outcome;
  const actions = errors.length ? button("warnings", "Xem cảnh báo", true) + saved
    : stage === "check" ? saved
      : button("result-detail", "Xem căn cứ", true) + saved + (["plan", "advice"].includes(stage) && !readOnly ? button("csv", "Xuất CSV", true) : "");
  return outcomeHtml(view, outcome, state.payload) + trace + (actions ? `<div class="actions">${actions}</div>` : "");
}

// Shared by the result panel and by saved reports, so both show the same content.
function outcomeHtml(view, outcome, payload) {
  const title = status => resultTitle(view, status);
  const { result, errors, stage, fallback, readiness, queueSummary } = outcome;
  const partial = errors.length || stage === "check";
  const evidence = (partial && readiness ? readinessHtml(readiness) : "")
    + (queueSummary?.some(row => row.missingDirectionIds.length) ? queueSummaryHtml(queueSummary) : "");
  if (errors.length) return title(pill("Bị chặn", "bad")) + `<div class="result-error">${errorsHtml(errors)}</div>`
    + (fallback ? `<p>Dự phòng: ${show(fallback.reason)}</p>` : "")
    + (outcome.crossCheck ? `<p>Đối chiếu độc lập: ${show(crossCheckText(outcome.crossCheck))}</p>` : "") + evidence;
  if (stage === "check") return title(pill("Đã kiểm tra", "ok")) + '<div class="result-hero"><strong>Đạt điều kiện</strong><p>Có thể tiếp tục sang bước tiếp theo.</p></div>' + evidence;
  let content = "";
  if (stage === "candidates") {
    const { eligibleNodeIds, nodes, candidateSetId, version } = result;
    content = `<div class="result-hero${eligibleNodeIds.length ? "" : " result-empty"}"><strong>${eligibleNodeIds.length ? `Ứng viên: ${txtList(eligibleNodeIds)}` : "Tập rỗng hợp lệ"}</strong>
      <p>${num(eligibleNodeIds.length)}/${num(nodes.length)} nút đạt · Tập ${show(candidateSetId)} phiên bản ${show(version)}</p></div>
      ${table(["Nút", "Kết luận", "Lý do"], nodes.map(node => [show(node.name), node.eligible ? pill("Ứng viên", "ok") : pill("Loại"), show(node.reason)]))}`;
  } else if (stage === "advice") {
    const holding = result.action === "hold";
    const targetPhase = show(result.targetPhaseId);
    const greenTotal = `<b data-testid="green-total">${num(result.greenTotalS)} giây</b>`;
    const recommendation = holding ? `Giữ pha ${targetPhase}`
      : `Đề xuất chuyển pha ${show(result.currentPhaseId)} → ${targetPhase}`;
    const timing = holding ? `Tổng xanh ${greenTotal} · Còn ${num(result.remainingGreenS)} giây tại mốc bản tin`
      : `Chuyển tiếp ${num(result.transitionYellowS)} giây vàng, sau đó ${targetPhase} xanh ${greenTotal}.`;
    content = `<div class="result-hero"><strong>${recommendation}</strong><p>${timing}</p></div>
      ${definitions([["Pha đã báo cáo", result.currentPhaseId], ["Đã xanh", `${num(result.elapsedS)} giây`],
        ...(result.origin === "fallback" ? [["Chương trình dự phòng", result.fallbackProgramId]] : [
          ["Điểm hàng chờ", Object.entries(result.phaseScores).map(([id, count]) => `${id} = ${num(count)} xe`).join(", ")],
          ...(result.clearance ? [["Cách tính thời lượng", `${num(result.clearance.leadS)} + ${num(result.clearance.laneQueue)} xe × ${num(result.clearance.headwayS)} = ${num(result.clearance.neededS)} giây`]] : []),
          ["Lệch mốc", `${num(Math.abs(result.quality.observationAgeS - result.quality.phaseReportAgeS))} giây`]])])}
      ${result.origin === "fallback" ? `<p>Không dùng phương án thường vì:</p><div class="result-error">${errorsHtml(result.fallbackReasons)}</div>` : ""}${evidence}`;
  } else {
    if (stage === "plan") {
      const budget = payload.input.budget.amountVnd;
      content = `<div class="result-hero${result.selectedNodeIds.length ? "" : " result-empty"}"><strong data-testid="selected-nodes">${result.selectedNodeIds.length ? `Chọn ${txtList(result.selectedNodeIds)}` : "Danh mục rỗng hợp lệ"}</strong>
        <p>Còn lại <b data-testid="remaining-budget">${money(result.remainingBudgetVnd)}</b></p></div>
        <div class="budget-meter"><div><span>Đã dùng ngân sách</span><b>${budget > 0 ? num(100 * result.totalCostVnd / budget) : "0"}%</b></div>
        <meter min="0" max="${Math.max(1, budget)}" value="${result.totalCostVnd}" aria-label="Ngân sách đã dùng">${money(result.totalCostVnd)}</meter></div>
        ${definitions([["Ngân sách", money(budget)], ["Tổng chi", money(result.totalCostVnd)], [result.groupComparison ? "Lợi ích mô phỏng cả nhóm" : "Tổng lợi ích ước tính", withCi(result.totalBenefitVehicleS, result.groupComparison?.chosen.ci95VehicleS)],
          ["Đối chiếu độc lập", crossCheckText(result.crossCheck)]])}
        ${groupHtml(result.groupComparison)}
        ${table(["Nút / gói", "Giá gói", "Trong phương án"], payload.input.candidates.map(row => [`${show(row.nodeId)} / ${show(row.packageId)}`,
          money(row.cost.amountVnd), result.selectedNodeIds.includes(row.nodeId) ? pill("Chọn", "ok") : pill("Không chọn")]))}`;
    }
    const coverage = result.coverage;
    content += `<p>Độ phủ ${show(coverage.evaluatedCount)}/${show(coverage.requestedCount)} nút yêu cầu · ${show(coverage.candidateSetCount)} nút trong tập</p>
      ${table(["Nút / gói", "Lần mốc / thử", "Lợi ích toàn bộ xe", "Lợi ích xe hàng"], result.benefits.map(row => [
        `${show(row.nodeId)} / ${show(row.packageId)}`, `${show(row.baselineRunId)} / ${show(row.trialRunId)}`,
        `<b data-testid="benefit-value">${withCi(row.benefitVehicleS, row.ci95VehicleS)}</b>`,
        freightHtml(row),
      ]))}`;
  }
  const status = stage === "candidates" ? pill("Đã lọc", "ok") : result.origin === "fallback" ? pill("Phương án dự phòng", "warn")
    : pill(stage === "advice" ? "Có khuyến nghị" : "Kết quả ước tính", "ok");
  return title(status) + content;
}

function reportHtml({ report, validity, tables }) {
  const { payload, response } = report.ban_chup_bang ?? {};
  const view = { comparison: "doi-chung", investment: "chon-nut", candidate_set: "ung-vien" }[report.loai_bao_cao]
    ?? (response?.stage === "check" ? "ho-so" : "quan-sat");
  const { observation } = payload.input ?? {};
  const codes = [["Mã báo cáo", report.ma_b_cao], ["Mã yêu cầu", report.ma_yc], ["Lưu lúc", localTime(report.moc_chot)],
    ...(report.ma_tu_van ? [["Mã tư vấn", report.ma_tu_van]] : []),
    ...(report.ma_ban_pa ? [["Mã phương án", `${report.ma_ban_pa} · phiên bản ${report.ban_phuong_an}`]] : []),
    ["Nguồn dữ liệu", `${kind[payload.provenance?.kind] ?? "Nguồn chưa xác nhận"} · ${payload.provenance?.reference ?? "—"}`]];
  const observed = view === "quan-sat" && list(observation?.measurements).length
    ? `<h3>Quan sát ${show(observation.id)}</h3><p>Mốc đo ${show(moment(observation.measuredAt, observation))}</p>
      ${table(["Hướng", "Loại số đo", "Số xe", "Chất lượng"], observation.measurements.map(row => [show(row?.directionId),
        row?.metric === "count" ? `Số đếm trong ${num(row.intervalS)} giây` : "Hàng chờ", show(row?.value), measureState(row)]))}` : "";
  const exports = currentAccount()?.readOnly ? "" : list(tables).map(name =>
    `<button type="button" class="button secondary" data-export-report="${show(report.ma_b_cao)}" data-export-table="${name}">${tableLabels[name]}</button>`).join("");
  return `${definitions(codes)}${validityHtml(validity)}<div class="saved-result">${outcomeHtml(view, response, payload)}</div>${observed}
    ${response.result?.rationale ? `<h3>Căn cứ</h3><p>${show(response.result.rationale)}</p>` : ""}
    ${list(response.basis).length ? `<h3>Nguồn đã dùng</h3>${sourceTable(response.basis)}` : ""}
    <p class="login-error" id="export-error" role="alert" hidden></p>${exports ? `<div class="actions">${exports}</div>` : ""}`;
}

async function openReport(reportId) {
  try {
    const response = await apiRequest(`/api/reports/${encodeURIComponent(reportId)}`);
    openDetail("Báo cáo đã lưu", reportHtml(await response.json()));
  } catch (error) {
    if (!currentAccount()) return;
    openDetail("Không đọc được báo cáo", `<p>${show(error.message)}</p>`);
  }
}

const exporting = new Set();
async function exportReport(reportId, tableName = "result") {
  const key = `${reportId}/${tableName}`;
  if (exporting.has(key)) return null;
  exporting.add(key);
  try {
    return await downloadReport(reportId, tableName);
  } finally {
    exporting.delete(key);
  }
}

async function downloadReport(reportId, tableName) {
  const response = await apiRequest(`/api/reports/${encodeURIComponent(reportId)}/export.csv?table=${tableName}`, { method: "POST" });
  download(await response.blob(), "text/csv;charset=utf-8", `eupor-${tableName}-${reportId}.csv`);
  return response.headers.get("x-export-log") === "failed"
    ? `Tệp CSV đã tải về, nhưng chưa ghi được nhật ký xuất. Mã xuất: ${response.headers.get("x-export-id")}.` : null;
}

function sidebar(account, route) {
  const navLink = (path,label,symbol) => `<a href="#${path}"${path === route ? ' aria-current="page"' : ""}>${icon(symbol)}${label}</a>`;
  return `<aside class="sidebar"><a class="brand" href="#/dashboard">${brand}</a>
    <button class="scope account-chip" type="button" data-action="account-profile"><strong>${account.role}</strong><span>${account.id}<small>Hồ sơ tài khoản</small></span></button>
    <nav aria-label="Màn theo vai trò">${navLink("/dashboard","Dashboard","dashboard")}
    ${account.access.map(key=>`<div class="nav-group"><span>${key} · ${areas[key].label}</span>
      ${areas[key].views.map(([path,label,,symbol])=>navLink(path,label,symbol)).join("")}</div>`).join("")}</nav>
    <div class="sidebar-foot"><img class="sidebar-photo" src="assets/giao-lo-signal.png" alt="">
    <button class="logout" type="button" data-action="logout">${icon("logout")}Đăng xuất</button></div></aside>`;
}

function dashboard(account) {
  const scope = account.readOnly ? "Theo dõi hai khu vực nghiệp vụ và xem kết quả mẫu." :
    account.role === "E1" ? "Mở hồ sơ giao lộ, kiểm tra số đo và tạo khuyến nghị pha." : "Kiểm tra đối chứng, tính lợi ích và xem phương án theo ngân sách.";
  const sample = account.role === "E1" ? states.E1.payload.input : states.E2.payload.input;
  const cards = account.readOnly ? [
    ["Khu vực xem được", String(account.access.length), "Vận hành và đầu tư", "network"],
    ["Chế độ", "Chỉ xem", "Dữ liệu và kết quả mẫu", "eye"],
  ] : account.role === "E1" ? [
    ["Hồ sơ đang mở", sample.profile?.id, "Cấu hình pha đèn", "document"],
    ["Giao lộ", sample.profile?.nodeId, "Nút trong hồ sơ đang mở", "map"],
  ] : [
    ["Bối cảnh đang mở", sample.contextId, "Dữ liệu đối chứng", "map"],
    ["Lần chạy mốc", sample.baseline?.id, "Mốc để tính lợi ích", "pulse"],
  ];
  const historyPanel = `<section class="panel report-history"><h2>Lịch sử báo cáo</h2>
    <form id="report-search" class="report-search" role="search"><label class="field">Tìm theo mã<input name="q" type="search" maxlength="100" value="${show(reportSearch)}" placeholder="Ví dụ QS1, BC1, RPT-…, TV-…, PA-…"></label>
    <button class="button secondary" type="submit">Tìm</button></form>
    ${reportHistory.length ? `<ul>${reportHistory.map(row => `<li><button type="button" class="history-link" data-report-id="${show(row.ma_b_cao)}"><strong>${label(reportKinds, row.loai_bao_cao)} · ${label(reportStates, row.trang_thai)}</strong><span>${show(localTime(row.moc_chot))} · ${show(row.ma_b_cao)}</span></button></li>`).join("")}</ul>`
      : `<p>${reportSearch ? `Không tìm thấy báo cáo nào có mã “${show(reportSearch)}”.` : "Chưa có báo cáo đã lưu."}</p>`}</section>`;
  return `<div class="workspace">${sidebar(account,"/dashboard")}
    <main id="main" class="work-main route-enter dashboard" tabindex="-1">
      <div class="topline"><span>EUPOR / ${account.role} / Dashboard</span>${pill("Đã xác thực")}</div>
      <header class="work-header"><p class="overline">${account.role}</p><h1 class="title">Dashboard ${account.readOnly ? "quản trị viên" : account.role}</h1><p class="intro">${scope}</p></header>
      <div class="cards dashboard-cards">${cards.map(row=>fact(...row)).join("")}</div>
      ${roleSections(account)}
      ${historyPanel}
    </main></div>`;
}

function readOnlyResult(view, payload) {
  if (view === "ho-so") return {view, stage:"check", errors:validateE1Profile(payload)};
  const run = {"ung-vien":runCandidates,"quan-sat":runE1,"doi-chung":evaluateE2,"chon-nut":runE2}[view];
  return {view, ...run(payload)};
}

async function refreshReportHistory() {
  if (!currentAccount()) {
    reportHistory = [];
    return;
  }
  try {
    reportHistory = await loadReportHistory(25, reportSearch);
  } catch {
    reportHistory = [];
  }
}

function render(moveFocus = false) {
  const { route, role, workspace, meta, state } = active();
  const account = currentAccount();
  if (!account) {
    if (route !== "/") history.replaceState(null,"","#/");
    app.innerHTML = welcome();
    const notice = document.querySelector("#login-error");
    notice.textContent = signInNotice;
    notice.hidden = !signInNotice;
  } else if (!meta || !account.access.includes(role)) {
    if (route !== "/dashboard") history.replaceState(null,"","#/dashboard");
    app.innerHTML = dashboard(account);
  }
  else {
    if (!state.payload) {
      useCase(workspace, defaultCases[workspace]);
      return render(moveFocus);
    }
    const [ , title, description] = meta;
    const { input = {}, provenance } = state.payload;
    const data = input ?? {};
    const view = route.split("/").at(-1);
    const sourceLabel = kind[provenance?.kind] ?? "Nguồn chưa xác nhận";
    const e1Cards = [
      ["Hồ sơ", data.profile?.id, `Phiên bản ${data.profile?.source?.version ?? "—"}`, "document"],
      ["Giao lộ", data.profile?.nodeId, `${list(data.profile?.directionIds).length} hướng trong cấu hình`, "map"],
      data.profile?.greenRule ? ["Thời lượng xanh", "Theo hàng chờ", `${num(data.profile.greenRule.headwayS)} giây mỗi xe, khởi động ${num(data.profile.greenRule.startupS)} giây`, "clock"]
        : ["Tổng xanh mục tiêu", `${num(data.profile?.targetGreenTotalS)} giây`, "Tham số hồ sơ", "clock"],
    ];
    const candidateCards = [
      ["Hồ sơ mạng", data.network?.id, `Phiên bản ${data.network?.source?.version ?? "—"}`, "network"],
      ["Khu vực", data.scope?.areaId, `${list(data.network?.nodes).length} nút trong hồ sơ`, "map"],
      ["Tập ứng viên", data.candidateSet?.id, `Phiên bản ${data.candidateSet?.source?.version ?? "—"}`, "document"],
    ];
    const e2Cards = [
      ["Bối cảnh", data.contextId, `Tập ${data.candidateSetId ?? "—"}`, "map"],
      ["Lần chạy mốc", data.baseline?.id, `Phiên bản ${data.baseline?.source?.version ?? "—"}`, "pulse"],
      ["Ứng viên đã nạp", list(data.candidates).length, "Dữ liệu đối chứng ngoại tuyến", "network"],
    ];
    const panels = { "ho-so": profilePanel, "ung-vien": candidatePanel, "quan-sat": observationPanel, "doi-chung": comparePanel, "chon-nut": investmentPanel };
    if (account.readOnly) state.result = readOnlyResult(view, state.payload);
    app.innerHTML = `<div class="workspace ${role.toLowerCase()}">${sidebar(account,route)}
      <main id="main" class="work-main${moveFocus ? " route-enter" : ""}" tabindex="-1">
        <div class="topline"><span>EUPOR / ${role} / ${title}</span>${pill(sourceLabel, provenance?.kind === "assumed" ? "warn" : "")}</div>
        <header class="work-header"><p class="overline">${role === "E1" ? "Vận hành giao thông" : "Kế hoạch đầu tư"}</p>
        <h1 class="title">${title}</h1><p class="intro">${description}</p></header>
        ${account.readOnly ? '<p class="read-only-note">Chỉ xem · Đang hiển thị dữ liệu và kết quả mẫu của khu vực này.</p>' : toolbar(workspace, state)}
        <div class="cards">${(view === "ung-vien" ? candidateCards : role === "E1" ? e1Cards : e2Cards).map(row => fact(...row)).join("")}</div>
        <div class="layout">${panels[view](data)}<section class="panel" id="result-panel" aria-live="polite">${resultHtml(route, state, account.readOnly)}</section></div>
        <p class="page-note">${view === "ung-vien" ? "Bước này chỉ xét nút có đèn trong phạm vi. Giá và lợi ích được xét ở phần đầu tư." : role === "E1" ? "Khuyến nghị để xem xét. Pha hiện tại lấy từ bản tin đã nạp." : "Lợi ích là ước tính từ hồ sơ đối chứng đã nạp. SUMO dùng ở bước chuẩn bị và thử nghiệm ngoại tuyến."}</p>
      </main></div>`;
    if (account.readOnly) {
      app.querySelectorAll(".layout input,[data-action='profile-check'],[data-action='candidates'],[data-action='advice'],[data-action='compare-check'],[data-action='benefit'],[data-action='plan']")
        .forEach(element=>element.disabled=true);
    }
  }
  if (moveFocus) document.querySelector("#main").focus();
}

function updateResult(route, state, highlight = false) {
  const panel = document.querySelector("#result-panel");
  panel.innerHTML = resultHtml(route, state);
  if (highlight && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    panel.getAnimations().forEach(animation => animation.cancel());
    panel.animate([{opacity: .72, transform: "translateY(5px)"}, {opacity: 1, transform: "translateY(0)"}],
      {duration: 220, easing: "ease-out"});
  }
}

function openDetail(title, html) {
  opener = document.activeElement;
  document.querySelector("#dialog-title").textContent = title;
  document.querySelector("#dialog-body").innerHTML = html;
  dialog.showModal();
}

document.querySelector("#back-to-top").addEventListener("click", () => {
  scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
});
document.querySelector("#copy-email").addEventListener("click", async event => {
  const label = event.currentTarget.querySelector("[role='status']");
  const email = document.querySelector("#contact-email");
  try {
    await navigator.clipboard.writeText(email.textContent);
    label.textContent = "Đã sao chép";
  } catch {
    getSelection().selectAllChildren(email);
    label.textContent = "Đã bôi đen, hãy tự sao chép";
  }
  setTimeout(() => { label.textContent = "Sao chép email"; }, 2500);
});

dialog.addEventListener("close", () => opener?.focus());
window.addEventListener("hashchange", () => {
  if (dialog.open) dialog.close();
  render(true);
});
document.querySelector(".skip").addEventListener("click", event => {
  event.preventDefault();
  document.querySelector("#main")?.focus();
});

function sourceTable(records) {
  return table(["Mã", "Nguồn", "Phiên bản", "Mốc ghi nhận"], records.map(row => [
    show(row.id), show(row.source.reference), show(row.source.version), show(row.source.recordedAt),
  ]));
}

function readSources(role, data) {
  const candidates = list(data.candidates);
  const items = role === "E1" ? [data.network, data.candidateSet, data.profile, data.observation, data.phaseReport]
    : [data.candidateSet, data.baseline, ...candidates.map(row => row?.trial), ...list(data.groupTrials).map(row => row?.trial), { id: "Ngân sách", source: data.budget?.source },
      ...candidates.map(row => ({ id: row?.packageId, source: row?.cost?.source }))];
  return items.filter(item => item?.source && typeof item.source === "object");
}

function download(contents, type, name) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const anchor = document.createElement("a");
  anchor.download = name;
  anchor.href = url;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

app.addEventListener("click", async event => {
  const toggle = event.target.closest("[data-password-toggle]");
  if (toggle) {
    const password = toggle.form.elements.password;
    const visible = password.type === "password";
    password.type = visible ? "text" : "password";
    toggle.setAttribute("aria-label",visible ? "Ẩn mật khẩu" : "Hiện mật khẩu");
    toggle.innerHTML = icon(visible ? "eye-off" : "eye");
    return;
  }
  const pick = event.target.closest("[data-demo-user]");
  if (pick) {
    const form = app.querySelector("#login-form");
    form.elements.username.value = pick.dataset.demoUser;
    form.elements.password.focus();
    return;
  }
  const reportLink = event.target.closest("[data-report-id]");
  if (reportLink) return openReport(reportLink.dataset.reportId);
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  const account = currentAccount();
  if (!account) return;
  if (action === "logout") {
    try {
      await endSession();
    } catch (error) {
      if (!currentAccount()) {
        reportHistory = [];
        history.replaceState(null,"","#/");
        render(true);
      } else {
        openDetail("Chưa thể đăng xuất", `<p>${show(error.message)}</p>`);
      }
      return;
    }
    resetWork();
    signInNotice = "";
    history.replaceState(null,"","#/");
    render(true);
    return;
  }
  if (action === "account-profile") {
    openDetail("Hồ sơ tài khoản",profileDialog(account));
    wireProfileTabs(dialog);
    return;
  }
  const { route, role, workspace, state } = active();
  if (!state || !account.access.includes(role)) return;
  if (account.readOnly && !["source","warnings","profile-detail","compare-detail","result-detail"].includes(action)) return;
  const payload = state.payload;
  const input = payload.input ?? {};
  const view = route.split("/").at(-1);
  if (action === "load") {
    const chosen = document.querySelector("#sample-select").value || defaultCases[workspace];
    useCase(workspace, chosen);
    render();
    document.querySelector("#sample-select").focus();
    return;
  }
  const apiRoutes = { "profile-check": "/api/e1/profile/check", advice: "/api/e1/advice", candidates: "/api/e1/candidates",
    "compare-check": "/api/e2/compare/check", benefit: "/api/e2/benefits", plan: "/api/e2/plans" };
  if (apiRoutes[action]) {
    // The same button again while it is working would only save the report twice.
    if (state.run?.action === action) return;
    // An edit, a new sample or another action makes this answer old. It must not replace the newer screen.
    const run = state.run = { action };
    const isLatest = () => state.run === run && states[workspace] === state;
    const drawResult = () => { if (active().route === route && document.querySelector("#result-panel")) updateResult(route, state, true); };
    const resultPanel = document.querySelector("#result-panel");
    resultPanel.innerHTML = '<div class="result-placeholder"><p>Đang xử lý và lưu báo cáo…</p></div>';
    try {
      const response = await apiRequest(apiRoutes[action], {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ payload }),
      });
      const result = { view, ...await response.json() };
      if (isLatest()) {
        state.run = null;
        state.result = result;
        drawResult();
      }
      await refreshReportHistory();
    } catch (error) {
      if (!isLatest()) return;
      state.run = null;
      if (!currentAccount()) return;
      state.result = { view, stage: "request-error", errors: [{ message: error.message, code: error.code ?? "REQUEST_FAILED", path: "", missingOrFix: "Kiểm tra trạng thái máy chủ và dữ liệu đang mở." }] };
      drawResult();
    }
    return;
  }
  const outcome = state.result?.view === view ? state.result : null;
  if (action === "source") openDetail("Nguồn dữ liệu", sourceTable(readSources(role, input)));
  if (action === "warnings" && outcome?.errors.length) openDetail("Cảnh báo dữ liệu", errorsHtml(outcome.errors));
  if (action === "profile-detail") {
    const profile = input.profile ?? {};
    openDetail("Cấu hình giao lộ", definitions([["Hồ sơ", profile.id], ["Giới hạn độ tươi", `${num(profile.freshnessLimitS)} giây`],
      ["Thời lượng xanh", profile.greenRule ? `Theo hàng chờ, ${num(profile.greenRule.headwayS)} giây mỗi xe ở làn đông nhất, khởi động ${num(profile.greenRule.startupS)} giây` : `Mục tiêu cố định ${num(profile.targetGreenTotalS)} giây`]])
      + table(["Pha đi", "Pha đến", "Vàng"], list(profile.transitions).map(row =>
        [show(row?.fromPhaseId), show(row?.toPhaseId), `${num(row?.yellowS)} giây`]))
      + (profile.fallback ? `<h3>Dự phòng ${show(profile.fallback.id)}</h3>` + table(["Pha", "Tổng xanh"], list(profile.fallback.steps).map(step =>
        [show(step?.phaseId), `${num(step?.greenTotalS)} giây`])) : "")
      + '<h3>Nguồn</h3>' + sourceTable(readSources("E1", input).slice(0, 1)));
  }
  if (action === "compare-detail") {
    const base = input.baseline;
    const trials = [...list(input.candidates), ...list(input.groupTrials)].map(row => row?.trial);
    const titles = {
      networkId: "Mạng", baseConfigId: "Cấu hình nền", demandId: "Nhu cầu", observationVersion: "Quan sát",
      vehicleScope: "Tập xe", seed: "seed", seedCount: "Số seed", startS: "Bắt đầu (s)", endS: "Kết thúc (s)", metricDefinition: "Định nghĩa chỉ số",
    };
    // Many runs do not fit side by side, so only the ones that differ from the baseline are named.
    const compact = trials.length > 4;
    const differing = key => trials.filter(run => run?.conditions?.[key] !== base?.conditions?.[key]);
    const summary = key => differing(key).length ? differing(key).map(run => pill(`${run?.id}: ${run?.conditions?.[key] ?? "—"}`, "bad")).join(" ") : `Cả ${trials.length} lần giống mốc`;
    if (compact) openDetail("Điều kiện đối chứng", table(["Điều kiện", show(base?.id), "Các lần chạy thử"],
      Object.entries(titles).map(([key, title]) => [title, show(base?.conditions?.[key]), summary(key)])) + '<h3>Nguồn hồ sơ</h3>' + sourceTable(readSources("E2", input)));
    else openDetail("Điều kiện đối chứng", table(["Điều kiện", show(base?.id), ...trials.map(run => show(run?.id))],
      Object.entries(titles).map(([key, title]) => [title, show(base?.conditions?.[key]), ...trials.map(run => {
        const actual = run?.conditions?.[key];
        return actual !== base?.conditions?.[key] ? pill(actual, "bad") : show(actual);
      })])) + '<h3>Nguồn hồ sơ</h3>' + sourceTable(readSources("E2", input)));
  }
  if (action === "result-detail" && outcome?.result) openDetail("Căn cứ kết quả",
    `<p>${show(outcome.result.rationale ?? "Lợi ích từng nút bằng tổng timeLoss lần mốc trừ tổng timeLoss lần nâng cấp.")}</p>${sourceTable(outcome.basis)}`);
  if (action === "save" && outcome?.reportId) await openReport(outcome.reportId);
  if (action === "csv" && outcome?.result) {
    try {
      const warning = await exportReport(outcome.reportId);
      if (warning) openDetail("Đã xuất, lỗi nhật ký", `<p>${show(warning)}</p>`);
    } catch (error) {
      if (!currentAccount()) return;
      openDetail("Không xuất được báo cáo", `<p>${show(error.message)}</p>${traceHtml({ requestId: outcome.requestId })}`);
    }
  }
});

dialog.addEventListener("click", async event => {
  const target = event.target.closest("[data-export-report]");
  if (!target) return;
  const note = dialog.querySelector("#export-error");
  note.hidden = true;
  try {
    const warning = await exportReport(target.dataset.exportReport, target.dataset.exportTable);
    note.textContent = warning ?? "";
    note.hidden = !warning;
  } catch (error) {
    note.textContent = error.message;
    note.hidden = false;
  }
});

app.addEventListener("submit", async event => {
  if (event.target.id === "report-search") {
    event.preventDefault();
    reportSearch = event.target.elements.q.value.trim();
    await refreshReportHistory();
    render();
    document.querySelector("#report-search input")?.focus();
    return;
  }
  if (event.target.id !== "login-form") return;
  event.preventDefault();
  const {username,password} = event.target.elements;
  const button = event.target.querySelector("[type='submit']");
  button.disabled = true;
  let loginMessage = "";
  const account = await authenticate(username.value,password.value).catch(failure => {
    loginMessage = failure instanceof TypeError ? "Không kết nối được máy chủ." : failure.message;
    return null;
  });
  password.value = "";
  button.disabled = false;
  if (!account) {
    const error = document.querySelector("#login-error");
    error.textContent = loginMessage;
    error.hidden = false;
    password.focus();
    return;
  }
  signInNotice = "";
  if (lastAccountId !== null && lastAccountId !== account.id) resetWork();
  lastAccountId = account.id;
  await refreshReportHistory();
  history.replaceState(null,"","#/dashboard");
  render(true);
});

app.addEventListener("input", event => {
  const target = event.target;
  if (!target.matches("#budget, [data-measure], [data-cost]")) return;
  const { route, state } = active();
  if (currentAccount()?.readOnly) return;
  const data = state.payload.input;
  const value = target.validity.badInput ? "" : target.value === "" ? null : target.valueAsNumber;
  if (target.id === "budget") {
    if (!data.budget || typeof data.budget !== "object" || Array.isArray(data.budget)) data.budget = {};
    data.budget.amountVnd = value;
  }
  if (target.dataset.cost !== undefined) {
    const candidate = data.candidates[Number(target.dataset.cost)];
    if (!candidate.cost || typeof candidate.cost !== "object" || Array.isArray(candidate.cost)) candidate.cost = {};
    candidate.cost.amountVnd = value;
  }
  if (target.dataset.measure !== undefined) {
    const item = data.observation.measurements[Number(target.dataset.measure)];
    item.value = value;
    item.status = value === null ? "missing" : "measured";
    document.querySelector(`#measure-state-${target.dataset.measure}`).innerHTML = measureState(item);
  }
  state.result = null;
  state.run = null;
  updateResult(route, state);
});

app.addEventListener("change", async event => {
  if (event.target.id !== "json-file") return;
  const file = event.target.files[0];
  if (!file) return;
  const { role, workspace, state } = active();
  try {
    const payload = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
    if (payload?.role !== role || !payload.input || Array.isArray(payload.input) || typeof payload.input !== "object") {
      throw new Error(`Hồ sơ cần có đối tượng input và vai trò ${role}.`);
    }
    if (states[workspace] !== state || active().workspace !== workspace) return;
    states[workspace] = { payload, sampleId: "", fileName: file.name, notice: `Đã mở ${file.name}. Bấm kiểm tra để xác nhận dữ liệu.` };
  } catch (error) {
    if (states[workspace] !== state || active().workspace !== workspace) return;
    state.fileError = true;
    state.notice = `Tệp chưa được nạp. ${error instanceof SyntaxError ? "INVALID_JSON — Kiểm tra cú pháp JSON." : error.message}`;
    state.result = null;
  }
  render();
  document.querySelector("#json-file").focus();
});

try {
  const load = async url => {
    const answer = await fetch(url, { cache: "no-store" });
    if (!answer.ok) throw new Error(`Không đọc được ${url}.`);
    return answer.json();
  };
  const manifest = await load("data/manifest.json");
  fixtures = await Promise.all(manifest.cases.map(async meta => ({ ...meta, payload: await load(`data/${meta.file}`) })));
  for (const workspace of Object.keys(defaultCases)) useCase(workspace, defaultCases[workspace]);
  lastAccountId = (await restoreSession())?.id ?? null;
  await refreshReportHistory();
  render();
} catch {
  app.innerHTML = '<main id="main" class="startup"><h1>Chưa mở được dữ liệu demo</h1><p>Kiểm tra máy chủ cục bộ đang phục vụ đúng thư mục Demo và tải lại trang.</p></main>';
}
