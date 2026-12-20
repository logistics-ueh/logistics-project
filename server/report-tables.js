// Report tables with their context (FR-W5-49). The CSV export uses them as they are.
import { timeBaseOf } from "../src/flows/e1.js";
import { crossCheckText, seedCountOf } from "../src/flows/e2.js";

const list = value => Array.isArray(value) ? value : [];
const metricNames = { queue: "Hàng chờ", count: "Số đếm" };
const measurementStates = { measured: "Đã đo", missing: "Thiếu" };
const groupNames = { all: "Toàn bộ xe", freight: "Xe hàng" };

function investmentTable(report, payload, resultData) {
  const baseline=payload.input.baseline;
  const conditions=baseline.conditions;
  const basis=resultData.groupComparison ? "Lần chạy cả nhóm" : "Cộng từng nút";
  const runWindow=`${conditions.startS}-${conditions.endS} s`;
  return [["Báo cáo","Bối cảnh","Nút","Gói","Lần chạy mốc","Lần chạy thử","Nhãn dữ liệu","Mạng","Cấu hình","Nhu cầu","Seed","Quan sát","Khoảng chạy","Định nghĩa chỉ số","Nguồn","Lợi ích toàn bộ xe (giây-xe)","Lợi ích xe hàng (giây-xe)","Trạng thái chỉ số xe hàng","Được chọn","Lợi ích ước tính toàn danh mục (giây-xe)","Tổng chi (VND)","Còn lại (VND)","Giả định","Số xe hàng","Giá gói (VND)","Đối chiếu độc lập","Số seed","Cách tính lợi ích"],
    ...resultData.benefits.map(item=>[report.ma_b_cao,resultData.contextId,item.nodeId,item.packageId,item.baselineRunId,item.trialRunId,
      payload.provenance.kind,conditions.networkId,conditions.baseConfigId,conditions.demandId,conditions.seed,
      conditions.observationVersion,runWindow,conditions.metricDefinition,
      payload.provenance.reference,item.benefitVehicleS,item.freightBenefitVehicleS,item.freightStatus,
      resultData.selectedNodeIds.includes(item.nodeId)?"Có":"Không",resultData.totalBenefitVehicleS,resultData.totalCostVnd,
      resultData.remainingBudgetVnd,resultData.rationale,item.freightVehicleCount,
      payload.input.candidates.find(candidate=>candidate.nodeId===item.nodeId)?.cost?.amountVnd,crossCheckText(resultData.crossCheck),seedCountOf(baseline),basis]),
    [report.ma_b_cao,resultData.contextId,"Tổng danh mục","",baseline.id,"",payload.provenance.kind,
      conditions.networkId,conditions.baseConfigId,conditions.demandId,conditions.seed,conditions.observationVersion,
      runWindow,conditions.metricDefinition,payload.provenance.reference,"","","","Có",resultData.totalBenefitVehicleS,
      resultData.totalCostVnd,resultData.remainingBudgetVnd,resultData.rationale,"","",crossCheckText(resultData.crossCheck),seedCountOf(baseline),basis]];
}

function adviceTable(report, payload, output) {
  const resultData=output.result;
  return [["Báo cáo","Yêu cầu","Nút","Pha hiện tại","Hành động đề xuất","Pha đích","Tổng xanh (s)","Xanh còn lại/đề xuất (s)","Vàng chuyển tiếp (s)","Lý do","Nhãn dữ liệu","Nguồn","Phiên bản nguồn","Giả định","Loại phương án","Mốc quan sát"],
    [report.ma_b_cao,output.requestId,resultData.nodeId,resultData.currentPhaseId,resultData.action,resultData.targetPhaseId,
      resultData.greenTotalS,resultData.remainingGreenS,resultData.transitionYellowS,resultData.rationale,
      payload.provenance.kind,payload.provenance.reference,payload.provenance.version,"Khuyến nghị cần người phụ trách xem xét",
      resultData.origin === "fallback" ? `Dự phòng ${resultData.fallbackProgramId}` : "Thường",payload.input.observation.measuredAt]];
}

function observationTable(report, { input, provenance }) {
  const observation = input.observation;
  const phase = input.phaseReport ?? {};
  const source = observation?.source;
  if (!source || !list(observation.measurements).length) return null;
  return [["Báo cáo","Yêu cầu","Quan sát","Nút","Hướng","Loại số đo","Giá trị","Đơn vị","Khoảng đếm (s)","Trạng thái số đo","Mốc đo","Cơ sở thời gian","Hồ sơ","Phiên bản hồ sơ","Pha được báo cáo","Đã xanh (s)","Nguồn quan sát","Phiên bản nguồn","Nhãn dữ liệu"],
    ...observation.measurements.map(row => [report.ma_b_cao,input.requestId,observation.id,observation.nodeId,row?.directionId,
      metricNames[row?.metric] ?? row?.metric,row?.value,row?.unit === "vehicle" ? "xe" : row?.unit,row?.intervalS,measurementStates[row?.status] ?? row?.status,
      observation.measuredAt,timeBaseOf(observation),observation.profileId,observation.profileVersion,phase.phaseId,phase.elapsedS,
      source.reference,source.version,provenance?.kind])];
}

function comparisonTable(report, { input, provenance }, output) {
  const upgrades = run => Array.isArray(run.upgrades) ? run.upgrades : null;
  const runs = [input.baseline, ...list(input.candidates).map(candidate => candidate?.trial), ...list(input.groupTrials).map(group => group?.trial)].filter(run => run?.source && run.conditions && run.metrics);
  if (!input.baseline?.source || !runs.length) return null;
  const readiness = new Map(list(output.readiness).map(row => [row.nodeId, row]));
  return [["Báo cáo","Yêu cầu","Bối cảnh","Tập ứng viên","Lần chạy","Vai trò","Nút","Gói","Nhóm xe","Số xe dự kiến","Số xe đã tới","Tổng timeLoss (giây-xe)","Mạng","Cấu hình","Nhu cầu","Seed","Khoảng chạy","Định nghĩa chỉ số","Nguồn","Phiên bản nguồn","Nhãn dữ liệu","Kết luận cặp","Lý do","Số seed"],
    ...runs.flatMap(run => Object.entries(groupNames).flatMap(([key, group]) => {
      const metrics = key === "all" ? run.metrics : run.metrics.freight;
      const pair = readiness.get(run.upgradedNodeId);
      return metrics ? [[report.ma_b_cao,input.requestId,input.contextId,input.candidateSetId,run.id,run === input.baseline ? "Mốc" : upgrades(run) ? "Thử cả nhóm" : "Thử",
        upgrades(run) ? upgrades(run).map(row => row?.nodeId).join(" + ") : run.upgradedNodeId,upgrades(run) ? upgrades(run).map(row => row?.packageId).join(" + ") : run.packageId,
        group,metrics.expected,metrics.arrived,metrics.totalTimeLossVehicleS,run.conditions.networkId,run.conditions.baseConfigId,run.conditions.demandId,run.conditions.seed,
        `${run.conditions.startS}-${run.conditions.endS} s`,run.conditions.metricDefinition,run.source.reference,run.source.version,provenance?.kind,
        pair ? (pair.status === "ready" ? "Đủ điều kiện" : "Chưa đủ điều kiện") : "",pair?.reason,seedCountOf(run)]] : [];
    }))];
}

// Returns null when the saved report lacks the data that the table needs.
export function reportTable(report, name) {
  const { payload, response: output } = report.ban_chup_bang ?? {};
  if (!payload?.input || !output) return null;
  if (name === "observation") return report.vai_tro === "E1" && output.stage === "advice" ? observationTable(report, payload) : null;
  if (name === "comparison") return report.vai_tro === "E2" ? comparisonTable(report, payload, output) : null;
  if (name !== "result" || !output.result) return null;
  if (report.vai_tro === "E2" && output.stage === "plan") return investmentTable(report, payload, output.result);
  if (report.vai_tro === "E1" && output.stage === "advice") return adviceTable(report, payload, output);
  return null;
}

export const tableNames = ["result", "observation", "comparison"];
