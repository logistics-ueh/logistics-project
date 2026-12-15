import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { isCount, isRecord, isText, response as flowResponse, timeMs } from "../src/flows/common.js";
import { runCandidates } from "../src/flows/candidates.js";
import { runE1, validateE1Profile } from "../src/flows/e1.js";
import { evaluateE2, runE2, validateE2 } from "../src/flows/e2.js";

const id = (prefix = "") => prefix + randomUUID();
const version = source => Number.parseInt(source?.version, 10) || 1;
const sourceJson = value => JSON.stringify(value ?? {});

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function contentHash(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function immutableVersionConflict(store) {
  return Object.assign(new Error(`${store} content changed without a new version.`), {
    status: 409,
    code: "IMMUTABLE_VERSION_CONFLICT",
  });
}

function freightMetricsComplete(metrics) {
  return metrics && metrics.hasError === false && Number.isSafeInteger(metrics.expected) && metrics.expected > 0
    && metrics.departed === metrics.expected && metrics.arrived === metrics.expected
    && metrics.active === 0 && metrics.notEntered === 0 && metrics.teleported === 0 && metrics.removed === 0
    && Number.isFinite(metrics.totalTimeLossVehicleS) && metrics.totalTimeLossVehicleS >= 0;
}

function eventValues({ requestId, stage, status, input, output }) {
  return [id("SK-"), requestId, stage, status, JSON.stringify(input), JSON.stringify(output)];
}

async function saveRequest(db, requestId, role, stage, payload, responseValue, userId) {
  const result = await db.query(
    `INSERT INTO yeu_cau(ma_yc, vai_tro, loai_yc, luc_nhan, created_by)
     VALUES ($1, $2, $3, now(), $4) RETURNING luc_nhan`,
    [requestId, role, stage, userId],
  );
  await db.query(
    `INSERT INTO eupor_request_payloads(ma_yc, payload, response)
     VALUES ($1, $2::jsonb, $3::jsonb)`,
    [requestId, JSON.stringify(payload), JSON.stringify(responseValue)],
  );
  return result.rows[0].luc_nhan;
}

async function saveEvent(db, values) {
  const [eventId, requestId, stage, status, input, output] = values;
  await db.query(
    `INSERT INTO su_kien(ma_sk, ma_yc, cong_doan, bat_dau, ket_thuc, co_so_gio,
      trang_thai, tham_chieu_vao, tham_chieu_ra)
     VALUES ($1, $2, $3, now(), now(), 'UTC', $4, $5::jsonb, $6::jsonb)`,
    [eventId, requestId, stage, status, input, output],
  );
}

async function saveNotice(db, requestId, role, error) {
  await db.query(
    `INSERT INTO thong_bao(ma_van_de, ma_yc, doi_tuong, truong, ma_loi, noi_dung, cach_xu_ly)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id("ISS-"), requestId, role, error.path, error.code, error.message, error.missingOrFix],
  );
}

async function saveProfile(db, requestId, profile) {
  if (!profile?.id || !profile?.nodeId || !profile.source) return null;
  const profileVersion = version(profile.source);
  const profileRowId = `${profile.id}@${profileVersion}`;
  const profileHash = contentHash(profile);
  await db.query("INSERT INTO nut_giao(ma_nut, ten_nut) VALUES ($1, $2) ON CONFLICT (ma_nut) DO NOTHING",
    [profile.nodeId, profile.nodeId]);
  const profileVersionResult = await db.query(
    `INSERT INTO ho_so(ma_ban_hs, ma_yc, ma_ho_so, phien_ban, khu_vuc, ma_mang, noi_dung_hash, nguon, trang_thai, luc_cong_bo)
     VALUES ($1, $2, $3, $4, 'demo', $5, $6, $7::jsonb, 'published', now())
     ON CONFLICT (ma_ban_hs) DO UPDATE SET noi_dung_hash=ho_so.noi_dung_hash
       WHERE ho_so.noi_dung_hash=EXCLUDED.noi_dung_hash
     RETURNING ma_ban_hs`,
    [profileRowId, requestId, profile.id, profileVersion, profile.nodeId, profileHash, sourceJson(profile.source)],
  );
  if (!profileVersionResult.rowCount) throw immutableVersionConflict("D1 profile version");
  await db.query(
    `INSERT INTO cau_hinh_nut(ma_ban_hs, ma_nut, co_den, nguon_den, co_so_gio, han_moi_s,
       quy_tac_tu_van, quy_tac_thoi_luong, ct_du_phong)
     VALUES ($1, $2, true, 'Nguồn hồ sơ', 'UTC', $3, $4, $5, $6::jsonb)
     ON CONFLICT (ma_ban_hs, ma_nut) DO NOTHING`,
    [profileRowId, profile.nodeId, profile.freshnessLimitS,
      "So hàng chờ theo các hướng pha phục vụ; hòa điểm ưu tiên giữ pha.",
      `Tổng xanh mục tiêu ${profile.targetGreenTotalS} giây, giới hạn theo min/max pha.`,
      profile.fallback ? JSON.stringify(profile.fallback) : null],
  );

  const directionKeys = new Map();
  for (const directionId of profile.directionIds ?? []) {
    const directionKey = `${profileRowId}:${directionId}`;
    directionKeys.set(directionId, directionKey);
    await db.query(
      `INSERT INTO huong(ma_huong, ma_ban_hs, ma_nut, ky_hieu, mo_ta)
       VALUES ($1, $2, $3, $4, $4) ON CONFLICT (ma_huong) DO NOTHING`,
      [directionKey, profileRowId, profile.nodeId, directionId],
    );
  }
  for (const lane of profile.lanes ?? []) {
    const laneKey = `${profileRowId}:${lane.id}`;
    await db.query(
      `INSERT INTO lan(ma_lan, ma_ban_hs, ma_nut, ky_hieu, mo_ta)
       VALUES ($1, $2, $3, $4, $4) ON CONFLICT (ma_lan) DO NOTHING`,
      [laneKey, profileRowId, profile.nodeId, lane.id],
    );
    for (const directionId of lane.directionIds ?? []) {
      const directionKey = directionKeys.get(directionId);
      if (directionKey) {
        await db.query("INSERT INTO lan_huong(ma_lan, ma_huong) VALUES ($1,$2) ON CONFLICT DO NOTHING", [laneKey, directionKey]);
      }
    }
  }
  const phaseKeys = new Map();
  for (const phase of profile.phases ?? []) {
    const phaseKey = `${profileRowId}:${phase.id}`;
    phaseKeys.set(phase.id, phaseKey);
    await db.query(
      `INSERT INTO pha(ma_pha, ma_ban_hs, ma_nut, ky_hieu, xanh_min_s, xanh_max_s)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (ma_pha) DO NOTHING`,
      [phaseKey, profileRowId, profile.nodeId, phase.id, phase.minGreenS, phase.maxGreenS],
    );
    for (const directionId of phase.directionIds ?? []) {
      const directionKey = directionKeys.get(directionId);
      if (directionKey) {
        await db.query("INSERT INTO pha_huong(ma_pha, ma_huong) VALUES ($1,$2) ON CONFLICT DO NOTHING", [phaseKey, directionKey]);
      }
    }
  }
  for (const transition of profile.transitions ?? []) {
    const fromKey = phaseKeys.get(transition.fromPhaseId);
    const toKey = phaseKeys.get(transition.toPhaseId);
    if (fromKey && toKey) {
      await db.query(
        `INSERT INTO chuyen_pha(pha_di, pha_den, quy_tac_dem, dem_s)
         VALUES ($1,$2,'yellow',$3) ON CONFLICT (pha_di,pha_den) DO NOTHING`,
        [fromKey, toKey, transition.yellowS],
      );
    }
  }
  return { profileRowId, directionKeys, phaseKeys };
}

// D1 network version and D2 candidate set with a conclusion for every node.
async function saveCandidateSet(db, requestId, input, result) {
  const { network, candidateSet } = input;
  const networkVersion = version(network.source);
  const networkRowId = `${network.id}@${networkVersion}`;
  const savedNetwork = await db.query(
    `INSERT INTO ho_so(ma_ban_hs,ma_yc,ma_ho_so,phien_ban,khu_vuc,ma_mang,noi_dung_hash,nguon,trang_thai,luc_cong_bo)
     VALUES($1,$2,$3,$4,$5,$3,$6,$7::jsonb,'published',now())
     ON CONFLICT (ma_ban_hs) DO UPDATE SET noi_dung_hash=ho_so.noi_dung_hash
       WHERE ho_so.noi_dung_hash=EXCLUDED.noi_dung_hash
     RETURNING ma_ban_hs`,
    [networkRowId,requestId,network.id,networkVersion,network.name ?? network.id,contentHash(network),sourceJson(network.source)]);
  if (!savedNetwork.rowCount) throw immutableVersionConflict("D1 network version");
  for (const node of network.nodes) {
    await db.query("INSERT INTO nut_giao(ma_nut,ten_nut) VALUES($1,$2) ON CONFLICT DO NOTHING", [node.nodeId,node.name ?? node.nodeId]);
    await db.query(
      `INSERT INTO cau_hinh_nut(ma_ban_hs,ma_nut,co_den,nguon_den,co_so_gio,quy_tac_tu_van,quy_tac_thoi_luong)
       VALUES($1,$2,$3,$4,'UTC','Không khai báo trong hồ sơ mạng','Không khai báo trong hồ sơ mạng') ON CONFLICT DO NOTHING`,
      [networkRowId,node.nodeId,node.signalized,node.signalSource]);
  }
  const setRowId = `${candidateSet.id}@${version(candidateSet.source)}`;
  // Same fingerprint as saveComparison, so E2 can refer to a set published here.
  const setHash = contentHash({ nodeIds: [...result.eligibleNodeIds].sort(), source: candidateSet.source });
  const savedSet = await db.query(
    `INSERT INTO tap_ung_vien(ma_ban_tap,ma_ban_hs,ma_yc,ma_tap,phien_ban,noi_dung_hash,pham_vi,tieu_chi,luc_lap)
     VALUES($1,$2,$3,$4,$5,$6,$7,'existing_signals',now())
     ON CONFLICT (ma_ban_tap) DO UPDATE SET noi_dung_hash=tap_ung_vien.noi_dung_hash
       WHERE tap_ung_vien.noi_dung_hash=EXCLUDED.noi_dung_hash
         AND tap_ung_vien.ma_ban_hs=EXCLUDED.ma_ban_hs AND tap_ung_vien.pham_vi=EXCLUDED.pham_vi
     RETURNING ma_ban_tap`,
    [setRowId,networkRowId,requestId,candidateSet.id,version(candidateSet.source),setHash,result.areaId]);
  if (!savedSet.rowCount) throw immutableVersionConflict("D2 candidate set version");
  for (const node of result.nodes) {
    await db.query("INSERT INTO nut_trong_tap(ma_ban_tap,ma_nut,ket_luan,ly_do) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [setRowId,node.nodeId,node.eligible ? "candidate" : "excluded",node.reason]);
  }
  return setRowId;
}

// Blocked input may hold unusable values. Keep what is known and label the rest.
function measurementRow(measurement) {
  const row = isRecord(measurement) ? measurement : {};
  const value = Number.isFinite(row.value) ? row.value : null;
  const measured = row.status === "measured" && isCount(row.value);
  const status = measured ? "measured" : row.status === "missing" && value === null ? "missing" : "invalid";
  return { directionId: isText(row.directionId) ? row.directionId : null, value, status,
    metric: isText(row.metric) ? row.metric : "queue", unit: isText(row.unit) ? row.unit : "vehicle",
    definition: isText(row.definition) ? row.definition : "stopped_at_lane_end",
    reason: isText(row.reason) ? row.reason : null };
}

const storedTime = value => Number.isFinite(timeMs(value)) ? value : null;

// D3 needs records that belong to the published profile. Anything else stays in the request snapshot.
function canStoreObservation({ observation, phaseReport }, errors) {
  return [observation, phaseReport].every(entry => isRecord(entry) && isText(entry.id) && isRecord(entry.source))
    && !errors.some(error => error.code === "PROFILE_MISMATCH" || /\/source(\/|$)/.test(error.path));
}

async function persistPhaseAndObservation(db, requestId, input, profileRefs, quality) {
  const report = input?.phaseReport;
  const observation = input?.observation;
  let phaseReportKey = null;
  if (report?.id && report.source) {
    phaseReportKey = `${report.id}@${requestId}`;
    await db.query(
      `INSERT INTO pha_bao_cao(ma_anh_pha, ma_yc, ma_pha, ky_hieu_goc, da_chay_s,
        luc_xac_nhan, co_so_gio, nguon, chat_luong)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) ON CONFLICT (ma_anh_pha) DO NOTHING`,
      [phaseReportKey, requestId, profileRefs?.phaseKeys?.get(report.phaseId) ?? null,
        isText(report.phaseId) ? report.phaseId : null, isCount(report.elapsedS) ? report.elapsedS : null, storedTime(report.observedAt),
        "UTC", sourceJson(report.source), report.state === "green" ? "reported" : "uncertain"],
    );
  }
  if (!observation?.id) return null;
  const surveyId = `${observation.id}@${requestId}`;
  const versionResult = await db.query("SELECT nextval('eupor_observation_version_seq')::int AS version");
  const observationVersion = versionResult.rows[0].version;
  const profileVersion = input.profile ? version(input.profile.source) : null;
  const profileRowId = input.profile ? `${input.profile.id}@${profileVersion}` : null;
  await db.query(
    `INSERT INTO bo_quan_sat(ma_ban_qs, ma_yc, ma_ban_hs, ma_nut, ma_anh_pha,
       ma_qs, phien_ban, luc_do, luc_xet, co_so_gio, nguon, chat_luong, can_tu_van)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'UTC',$10::jsonb,$11,$12)`,
    [surveyId, requestId, profileRowId, observation.nodeId ?? input.profile?.nodeId ?? null,
      phaseReportKey, observation.id, observationVersion, storedTime(observation.measuredAt),
      storedTime(observation.evaluatedAt), sourceJson(observation.source), quality, true],
  );
  const measurements = Array.isArray(observation.measurements) ? observation.measurements.map(measurementRow) : [];
  for (const [index, measurement] of measurements.entries()) {
    await db.query(
      `INSERT INTO so_do_huong(ma_ban_qs, dong, ma_huong, huong_goc, loai_do, gia_tri,
       don_vi, dinh_nghia, tinh_trang, ly_do)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [surveyId, index, profileRefs?.directionKeys?.get(measurement.directionId) ?? null,
        measurement.directionId, measurement.metric, measurement.value,
        measurement.unit, measurement.definition, measurement.status, measurement.reason],
    );
  }
  return surveyId;
}

function importRunMetric(input, run, requestId, variant) {
  return {
    requestId,
    run,
    variant,
    input,
  };
}

async function saveRun(db, record, vehicleScope) {
  const { requestId, run, variant, input } = record;
  const runHash = createHash("sha256").update(JSON.stringify(run)).digest("hex").slice(0, 20);
  const runId = `${run.id}@${requestId}@${runHash}`;
  const node = variant ? run.upgradedNodeId : null;
  const packageId = variant ? run.packageId : null;
  if (variant && node && !await db.query("SELECT 1 FROM nut_giao WHERE ma_nut=$1", [node]).then(result => result.rowCount)) {
    await db.query("INSERT INTO nut_giao(ma_nut,ten_nut) VALUES($1,$1) ON CONFLICT DO NOTHING", [node]);
  }
  if (packageId) {
    await db.query("INSERT INTO goi_nang_cap(ma_goi,ten_goi,noi_dung,nguon) VALUES($1,$1,'Imported from supplied comparison JSON',$2::jsonb) ON CONFLICT DO NOTHING",
      [packageId, sourceJson(run.source)]);
  }
  const conditions = run.conditions;
  const context = input.contextId;
  await db.query(
    `INSERT INTO lan_chay(ma_run,ma_yc,nut_nang_cap,ma_goi,vai_run,bam_mang,bam_cau_hinh,bam_nhu_cau,
      hat_giong,bat_dau,ket_thuc,ban_quan_sat,ban_dieu_khien,dinh_nghia_chi_so,tap_xe,tep_goc)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (ma_run) DO NOTHING`,
    [runId, requestId, node, packageId, variant ? "variant" : "baseline", conditions.networkId,
      conditions.baseConfigId, conditions.demandId, conditions.seed, conditions.startS,
      conditions.endS, conditions.observationVersion, variant ? "package_variant" : "base_control",
      conditions.metricDefinition, vehicleScope, run.source?.reference ?? runId],
  );
  const metrics = run.metrics;
  await db.query(
    `INSERT INTO chi_so_run(ma_run,nhom_xe,n_du_kien,n_khoi_hanh,n_den,n_dang_chay,n_chua_vao,
      n_dich_chuyen,n_loai,co_loi,tong_mat_s,tb_hanh_trinh_s,tb_cho_s,chat_luong)
     VALUES($1,'all_vehicles',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (ma_run,nhom_xe) DO NOTHING`,
    [runId, metrics.expected, metrics.departed, metrics.arrived, metrics.active, metrics.notEntered,
      metrics.teleported, metrics.removed, metrics.hasError, metrics.totalTimeLossVehicleS,
      metrics.meanTravelTimeS ?? null, metrics.meanWaitingS ?? null, "complete"],
  );
  const freightMetrics = metrics.freight;
  await db.query(
    `INSERT INTO chi_so_run(ma_run,nhom_xe,n_du_kien,n_khoi_hanh,n_den,n_dang_chay,n_chua_vao,
      n_dich_chuyen,n_loai,co_loi,tong_mat_s,tb_hanh_trinh_s,tb_cho_s,chat_luong)
     VALUES($1,'freight',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (ma_run,nhom_xe) DO NOTHING`,
    [runId, freightMetrics?.expected ?? null, freightMetrics?.departed ?? null, freightMetrics?.arrived ?? null,
      freightMetrics?.active ?? null, freightMetrics?.notEntered ?? null, freightMetrics?.teleported ?? null,
      freightMetrics?.removed ?? null, freightMetrics?.hasError ?? null, freightMetrics?.totalTimeLossVehicleS ?? null,
      freightMetrics?.meanTravelTimeS ?? null, freightMetrics?.meanWaitingS ?? null,
      freightMetrics ? (freightMetricsComplete(freightMetrics) ? "complete" : "incomplete") : "not_reported"],
  );
  return runId;
}

async function saveComparison(db, requestId, payload, output) {
  const input = payload.input;
  const baseline = input.baseline;
  const candidates = Array.isArray(input.candidates) ? input.candidates : [];
  const persistable = output.status === "ok" && input.candidateSet?.id && Array.isArray(input.candidateSet.nodeIds)
    && input.candidateSet.source && baseline?.id && baseline?.source && baseline?.conditions && baseline?.metrics
    && candidates.every(candidate => candidate?.nodeId && candidate?.packageId && candidate?.cost?.source
      && candidate?.trial?.id && candidate?.trial?.source && candidate?.trial?.conditions && candidate?.trial?.metrics);
  if (persistable) {
    const candidateSetVersion = version(input.candidateSet.source);
    const configId = baseline.conditions.baseConfigId;
    const referenceId = `REF-${createHash("sha256").update(`${baseline.conditions.networkId}:${configId}`).digest("hex").slice(0, 16)}`;
    const profileVersionId = `${referenceId}@1`;
    const reference = {
      configurationReference: configId,
      networkId: baseline.conditions.networkId,
      completeness: "reference_only",
      source: {
        kind: "assumed",
        reference: "Placeholder configuration derived from the imported E2 run metadata.",
        version: "reference-1",
      },
    };
    const referenceHash = contentHash(reference);
    const savedReference = await db.query(
      `INSERT INTO ho_so(ma_ban_hs,ma_yc,ma_ho_so,phien_ban,ma_mang,noi_dung_hash,nguon,trang_thai)
       VALUES($1,$2,$3,1,$4,$5,$6::jsonb,'reference_only')
       ON CONFLICT (ma_ban_hs) DO UPDATE SET noi_dung_hash=ho_so.noi_dung_hash
         WHERE ho_so.noi_dung_hash=EXCLUDED.noi_dung_hash
       RETURNING ma_ban_hs`,
      [profileVersionId,requestId,referenceId,baseline.conditions.networkId,referenceHash,sourceJson(reference)]);
    if (!savedReference.rowCount) throw immutableVersionConflict("D1 configuration reference");
    const setVersionId = `${input.candidateSetId}@${candidateSetVersion}`;
    const candidateSetHash = contentHash({ nodeIds: [...input.candidateSet.nodeIds].sort(), source: input.candidateSet.source });
    const savedSet = await db.query(
      `INSERT INTO tap_ung_vien(ma_ban_tap,ma_ban_hs,ma_yc,ma_tap,phien_ban,noi_dung_hash,pham_vi,tieu_chi,luc_lap)
       VALUES($1,$2,$3,$4,$5,$6,$7,'Prepared offline set',now())
       ON CONFLICT (ma_ban_tap) DO UPDATE SET noi_dung_hash=tap_ung_vien.noi_dung_hash
         WHERE tap_ung_vien.noi_dung_hash=EXCLUDED.noi_dung_hash
       RETURNING ma_ban_tap`,
      [setVersionId,profileVersionId,requestId,input.candidateSetId,candidateSetVersion,candidateSetHash,input.candidateSet.source.reference],
    );
    if (!savedSet.rowCount) throw immutableVersionConflict("D2 candidate set version");
    for (const nodeId of input.candidateSet.nodeIds) {
      await db.query("INSERT INTO nut_giao(ma_nut,ten_nut) VALUES($1,$1) ON CONFLICT DO NOTHING", [nodeId]);
      await db.query("INSERT INTO nut_trong_tap(ma_ban_tap,ma_nut,ket_luan,ly_do) VALUES($1,$2,'candidate',NULL) ON CONFLICT DO NOTHING", [setVersionId,nodeId]);
    }
    const runIds = new Map();
    for (const run of [input.baseline,...input.candidates.map(candidate => candidate.trial)]) {
      const runId = await saveRun(db, importRunMetric(input, run, requestId, run.upgradedNodeId != null),
        run.conditions.vehicleScope === "all_expected_vehicles" ? "all_expected_vehicles" : run.conditions.vehicleScope);
      runIds.set(run.id, runId);
    }
    const contextHash = createHash("sha256").update(JSON.stringify({candidateSetVersionId:setVersionId,conditions:baseline.conditions})).digest("hex").slice(0, 12);
    const contextId = `${input.contextId}@${contextHash}`;
    await db.query(
      `INSERT INTO boi_canh(ma_bc,ma_ban_tap,bam_cau_hinh,bam_mang,bam_nhu_cau,hat_giong,bat_dau,ket_thuc,ban_quan_sat,dinh_nghia_chi_so,tap_xe,quy_tac_gop)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'sum per vehicle group') ON CONFLICT DO NOTHING`,
      [contextId,setVersionId,baseline.conditions.baseConfigId,baseline.conditions.networkId,
        baseline.conditions.demandId,baseline.conditions.seed,baseline.conditions.startS,
        baseline.conditions.endS,baseline.conditions.observationVersion,
        baseline.conditions.metricDefinition,baseline.conditions.vehicleScope],
    );
    await db.query("SELECT ma_bc FROM boi_canh WHERE ma_bc=$1 FOR UPDATE", [contextId]);
    const comparisons = new Map();
    for (const candidate of candidates) {
      const comparisonKey = `comparison:${contextId}:${candidate.nodeId}:${candidate.packageId}`;
      const versionResult = await db.query("SELECT COALESCE(MAX(phien_ban),0)::int AS version FROM doi_chung WHERE ma_ho_so_dc=$1", [comparisonKey]);
      const comparisonVersion = versionResult.rows[0].version + 1;
      const comparisonId = id("DC-");
      await db.query(
        `INSERT INTO doi_chung(ma_ban_dc,ma_bc,run_moc,run_thu,ma_yc,ma_ho_so_dc,phien_ban,nguon,ket_qua_dieu_kien,ket_qua_day_du,trang_thai,ly_do)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)`,
        [comparisonId,contextId,runIds.get(baseline.id),runIds.get(candidate.trial.id),requestId,
          comparisonKey,comparisonVersion,sourceJson(input.baseline.source),"passed","complete","ready",null],
      );
      comparisons.set(candidate.nodeId, comparisonId);
    }
    return { candidateSetId:setVersionId, contextId, comparisons };
  }
  return null;
}

async function saveBenefits(db, requestId, payload, output, compare) {
  if (!compare || !output.result) return null;
  const idSet = id("LI-");
  await db.query(
    `INSERT INTO bo_loi_ich(ma_ban_li,ma_bc,ma_yc,ma_bo,phien_ban,luc_lap,trang_thai)
     VALUES($1,$2,$3,$4,1,now(),'estimated') ON CONFLICT DO NOTHING`,
    [idSet,compare.contextId,requestId,`benefits:${requestId}`],
  );
  for (const benefit of output.result.benefits) {
    await db.query("INSERT INTO nut_giao(ma_nut,ten_nut) VALUES($1,$1) ON CONFLICT DO NOTHING", [benefit.nodeId]);
    await db.query("INSERT INTO goi_nang_cap(ma_goi,ten_goi,noi_dung,nguon) VALUES($1,$1,'Imported offline upgrade', '{}'::jsonb) ON CONFLICT DO NOTHING", [benefit.packageId]);
    await db.query(
      `INSERT INTO loi_ich_nut(ma_ban_li,ma_nut,ma_ban_dc,ma_goi,loi_ich_s,san_sang,ly_do)
       VALUES($1,$2,$3,$4,$5,'ready',NULL) ON CONFLICT DO NOTHING`,
      [idSet,benefit.nodeId,compare.comparisons.get(benefit.nodeId) ?? null,benefit.packageId,benefit.benefitVehicleS],
    );
    for (const [vehicleGroup, groupBenefit] of [["all_vehicles", benefit.benefitVehicleS], ["freight", benefit.freightBenefitVehicleS]]) {
      const available = groupBenefit !== null;
      await db.query(
        `INSERT INTO eupor_benefit_group_metrics(ma_ban_li,ma_nut,nhom_xe,loi_ich_s,trang_thai)
         VALUES($1,$2,$3,$4,$5)`,
        [idSet,benefit.nodeId,vehicleGroup,groupBenefit,available ? "available" : "not_reported"],
      );
    }
  }
  return idSet;
}

async function savePlan(db, requestId, payload, output, comparison, benefitSet) {
  if (!output.result) return null;
  const input = payload.input;
  const idConditions = `conditions:${input.requestId}:${requestId}`;
  const idPlan = id("PA-");
  await db.query(
    `INSERT INTO dieu_kien_dt(ma_ban_dk,ma_bc,ma_yc,ma_dieu_kien,phien_ban,ngan_sach_vnd,nguon_ngan_sach,che_do_tap,trang_thai,luc_lap)
     VALUES($1,$2,$3,$4,1,$5,$6::jsonb,$7,'received',now()) ON CONFLICT DO NOTHING`,
    [idConditions,comparison.contextId,requestId,`budget:${requestId}`,input.budget.amountVnd,
      sourceJson(input.budget.source),input.requestedNodeIds === null ? "all" : "subset"],
  );
  const requestedSet = input.requestedNodeIds === null ? new Set(input.candidateSet.nodeIds) : new Set(input.requestedNodeIds);
  for (const candidate of input.candidates) {
    if (!requestedSet.has(candidate.nodeId)) continue;
    await db.query("INSERT INTO nut_giao(ma_nut,ten_nut) VALUES($1,$1) ON CONFLICT DO NOTHING", [candidate.nodeId]);
    await db.query(
      `INSERT INTO pham_vi_dt(ma_ban_dk,ma_nut,duoc_yeu_cau,bat_buoc,cam_chon) VALUES($1,$2,true,$3,$4) ON CONFLICT DO NOTHING`,
      [idConditions,candidate.nodeId,candidate.required,candidate.excluded],
    );
    await db.query("INSERT INTO goi_nang_cap(ma_goi,ten_goi,noi_dung,nguon) VALUES($1,$1,'Imported offline upgrade',$2::jsonb) ON CONFLICT DO NOTHING",
      [candidate.packageId,sourceJson(candidate.cost.source)]);
    await db.query(
      `INSERT INTO bao_gia(ma_ban_dk,ma_nut,ma_goi,gia_vnd,nguon,chat_luong) VALUES($1,$2,$3,$4,$5::jsonb,$6) ON CONFLICT DO NOTHING`,
      [idConditions,candidate.nodeId,candidate.packageId,candidate.cost.amountVnd,sourceJson(candidate.cost.source),
        candidate.cost.source.kind === "assumed" ? "assumed" : "quote"],
    );
  }
  await db.query(
    `INSERT INTO phuong_an(ma_ban_pa,ma_ban_dk,ma_ban_li,ma_yc,ma_pa,phien_ban,phuong_phap,quy_tac_hoa,trang_thai,can_cu_toi_uu,tong_gia_vnd,du_vnd,tong_loi_ich_s,nhan_uoc_tinh,gia_dinh,n_yeu_cau,n_du,luc_lap)
     VALUES($1,$2,$3,$4,$5,1,'enumeration','benefit-desc,cost-asc,id-asc',$6,$7,$8,$9,$10,'estimated','benefit sums are additive estimates',$11,$12,now())`,
    [idPlan,idConditions,benefitSet,requestId,`plan:${requestId}`,output.status === "ok" ? "optimal_for_demo_input" : "blocked",
      output.result.rationale ?? output.errors[0]?.message ?? null,output.result.totalCostVnd ?? null,
      output.result.remainingBudgetVnd ?? null,output.result.totalBenefitVehicleS ?? null,
      output.result.coverage.requestedCount,output.result.coverage.evaluatedCount],
  );
  for (const nodeId of output.result.selectedNodeIds ?? []) {
    await db.query("INSERT INTO nut_duoc_chon(ma_ban_pa,ma_nut) VALUES($1,$2)", [idPlan,nodeId]);
  }
  const { crossCheck } = output.result;
  if (crossCheck.status === "matched") {
    await db.query(
      `INSERT INTO doi_chieu_nho(ma_ban_pa,so_ung_vien,so_tap_da_xet,so_tap_hop_le,ket_qua,can_cu)
       VALUES($1,$2,$3,$4,'matched',$5) ON CONFLICT DO NOTHING`,
      [idPlan,crossCheck.candidateCount,crossCheck.subsetsExamined,crossCheck.feasibleSubsets,
        "Every subset was evaluated separately from the plan solver and gave the same plan."],
    );
  }
  return idPlan;
}

async function saveReportAndEvent(db, requestId, role, payload, output, reportKind, sourceRefs, ids) {
  const reportId = id("RPT-");
  await db.query(
    `INSERT INTO bao_cao(ma_b_cao,ma_yc,loai_bao_cao,moc_chot,do_phu,nhan_nguon,nhan_hieu_luc,can_cu_phien_ban,ban_chup_bang,trang_thai)
     VALUES($1,$2,$3,now(),$4::jsonb,$5::jsonb,$6,$7::jsonb,$8::jsonb,$9)`,
    [reportId,requestId,reportKind,JSON.stringify(output.result?.coverage ?? {}),
      sourceJson(output.provenance),"snapshot",JSON.stringify(output.basis),JSON.stringify({payload,response:output,refs:sourceRefs}),output.status],
  );
  if (ids.adviceId) await db.query("INSERT INTO muc_tu_van(ma_b_cao,ma_tu_van) VALUES($1,$2)", [reportId,ids.adviceId]);
  if (ids.planId) await db.query("INSERT INTO muc_dau_tu(ma_b_cao,ma_ban_pa) VALUES($1,$2)", [reportId,ids.planId]);
  for (const issue of output.errors) await saveNotice(db,requestId,role,issue);
  await saveEvent(db,eventValues({requestId,stage:output.stage,status:output.status,input:sourceRefs,output:ids}));
  return reportId;
}

export async function executeE1(db, user, stage, inputPayload) {
  const payload = structuredClone(inputPayload);
  const requestId = id("E1-");
  payload.input.requestId = requestId;
  const profileErrors = validateE1Profile(payload);
  let output;
  if (stage === "profile-check") {
    output = flowResponse(payload,"E1","check",profileErrors,profileErrors.length ? null : { kind:"profile_check", profileId:payload.input.profile.id },
      [payload.input.profile].filter(Boolean));
  } else output = runE1(payload);

  await db.transaction(async tx => {
    await saveRequest(tx,requestId,"E1",output.stage,payload,output,user.id);
    const configRefs = profileErrors.length === 0 ? await saveProfile(tx,requestId,payload.input.profile) : null;
    let surveyId = null;
    let adviceId = null;
    if (stage === "advice" && configRefs && canStoreObservation(payload.input,output.errors)) {
      const problems = output.result?.fallbackReasons ?? output.errors;
      const quality = problems.every(error => ["NO_NORMAL_ACTION","INVALID_ADVICE"].includes(error.code)) ? "received" : "unusable";
      surveyId = await persistPhaseAndObservation(tx,requestId,payload.input,configRefs,quality);
      adviceId = id("TV-");
      await tx.query(
        `INSERT INTO tu_van(ma_tu_van,ma_yc,ma_ban_qs,pha_dich,trang_thai,hanh_dong,thoi_luong_s,nghia_thoi_luong,ly_do,can_bo_sung,luc_lap,da_ap_dung)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,now(),false)`,
        [adviceId,requestId,surveyId,configRefs.phaseKeys.get(output.result?.targetPhaseId) ?? null,
          output.status === "ok" ? "ready" : "blocked",output.result?.action ?? null,
          output.result?.greenTotalS ?? null,output.result?.durationSemantics ?? null,
          output.result?.rationale ?? output.errors[0]?.message ?? null,
          JSON.stringify([...output.errors,...output.result?.fallbackReasons ?? []].map(error=>({code:error.code,path:error.path,fix:error.missingOrFix})))],
      );
      for (const [index, attempt] of output.attempts.entries()) await tx.query(
        `INSERT INTO lan_xet(ma_tu_van,thu_tu,pha_xet,nhanh,hanh_dong,thoi_luong_s,ket_qua,ly_do)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [adviceId,index+1,configRefs.phaseKeys.get(attempt.phaseId) ?? null,attempt.branch,attempt.action,
          attempt.greenTotalS,attempt.accepted ? "passed" : "rejected",attempt.reason],
      );
    }
    const reportId = await saveReportAndEvent(tx,requestId,"E1",payload,output,"operational",
      {profileId:payload.input.profile?.id,observationId:payload.input.observation?.id,phaseReportId:payload.input.phaseReport?.id},
      {adviceId});
    output.reportId = reportId;
  });
  return output;
}

export async function executeCandidates(db, user, inputPayload) {
  const payload = structuredClone(inputPayload);
  const requestId = id("E1-");
  payload.input.requestId = requestId;
  const output = runCandidates(payload);
  await db.transaction(async tx => {
    await saveRequest(tx,requestId,"E1",output.stage,payload,output,user.id);
    const candidateSetId = output.result ? await saveCandidateSet(tx,requestId,payload.input,output.result) : null;
    output.reportId = await saveReportAndEvent(tx,requestId,"E1",payload,output,"candidate_set",
      {networkId:payload.input.network?.id,areaId:payload.input.scope?.areaId},{candidateSetId});
  });
  return output;
}

export async function executeE2(db,user,stage,inputPayload) {
  const payload=structuredClone(inputPayload);
  const requestId=id("E2-");
  payload.input.requestId=requestId;
  let output;
  if(stage==="compare-check") output=flowResponse(payload,"E2","check",validateE2(payload),validateE2(payload).length?null:{kind:"comparison_check",contextId:payload.input.contextId},[]);
  else if(stage==="benefit") output=evaluateE2(payload);
  else output=runE2(payload);

  let refs={};
  await db.transaction(async tx=>{
    await saveRequest(tx,requestId,"E2",output.stage,payload,output,user.id);
    const comparison=await saveComparison(tx,requestId,payload,output);
    refs.comparison=comparison;
    let benefitSet=null;
    if(stage==="benefit" || stage==="plan") benefitSet=await saveBenefits(tx,requestId,payload,output,comparison);
    if(stage==="plan") refs.planId=await savePlan(tx,requestId,payload,output,comparison,benefitSet);
    refs.reportId=await saveReportAndEvent(tx,requestId,"E2",payload,output,stage==="plan"?"investment":"comparison",
      {contextId:payload.input.contextId,candidateSetId:payload.input.candidateSetId},refs);
  });
  output.reportId=refs.reportId;
  return output;
}

export { flowResponse, validateE1Profile, validateE2 };
