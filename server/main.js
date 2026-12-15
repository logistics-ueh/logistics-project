import { createServer } from "node:http";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabase } from "./database.js";
import { authenticate, ensureAccounts, publicUser, readSession, revokeSession, verifyCsrf } from "./auth.js";
import { executeCandidates, executeE1, executeE2 } from "./eupor.js";
import { reportValidity } from "./validity.js";

const rootDirectory = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const port = Number(process.env.PORT ?? 8765);
const cookieName = "eupor_session";
const cookieSecure = process.env.COOKIE_SECURE === "true";
const trustProxy = process.env.TRUST_PROXY === "true";
const bodyLimit = 4 * 1024 * 1024;
const exportDirectory = path.resolve(process.env.EXPORT_DIR ?? ".local-data/exports");
const loginFailures = new Map();

function sendJson(response, statusCode, value, headers = {}) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  response.end(JSON.stringify(value));
}

function fail(status, code, message, details) {
  return Object.assign(new Error(message), { status, code, details });
}

async function readJson(request) {
  const declaredSize = Number(request.headers["content-length"] ?? 0);
  if (declaredSize > bodyLimit) throw fail(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > bodyLimit) throw fail(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
    chunks.push(chunk);
  }
  if (!size) throw fail(400, "INVALID_JSON", "A JSON request body is required.");
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw fail(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
}

function validateRequestOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return;
  const expectedProtocol = cookieSecure ? "https:" : "http:";
  try {
    const parsed = new URL(origin);
    if (parsed.host !== request.headers.host || parsed.protocol !== expectedProtocol) {
      throw fail(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
    }
  } catch (error) {
    if (error.status) throw error;
    throw fail(403, "ORIGIN_REJECTED", "Request origin is not allowed.");
  }
}

async function readSessionCookie(request, database) {
  const token = (request.headers.cookie ?? "").split(";")
    .map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  return readSession(database, token);
}

function setSessionCookie(token) {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800${cookieSecure ? "; Secure" : ""}`;
}

function clearSessionCookie() {
  return `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${cookieSecure ? "; Secure" : ""}`;
}

function rateLimitKey(request) {
  // Behind a hosting proxy every visitor shares one socket address, so failures would lock out everyone.
  const forwarded = trustProxy && request.headers["x-forwarded-for"]?.split(",")[0].trim();
  return forwarded || request.socket.remoteAddress || "unknown";
}

function allowLoginAttempt(request, now = Date.now()) {
  const key = rateLimitKey(request);
  const recent = (loginFailures.get(key) ?? []).filter(time => now - time < 15 * 60 * 1000);
  loginFailures.set(key, recent);
  return recent.length < 5;
}

function recordLoginFailure(request, now = Date.now()) {
  const key = rateLimitKey(request);
  const recent = loginFailures.get(key) ?? [];
  recent.push(now);
  loginFailures.set(key, recent);
}

function roleCanUse(user, role) {
  return user.role === "Admin" || user.role === role;
}

function csvField(value) {
  const text = typeof value === "string" && /^\s*[=+@-]/.test(value) ? `'${value}` : String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

async function insertExportReceipt(database, report, validity, exportId, fileName, checksum, status, reason = null) {
  await database.transaction(async tx => {
    await tx.query(
      `INSERT INTO lan_xuat(ma_xuat, ma_b_cao, luc_xuat, ten_tep, ma_hoa, tham_chieu_tep,
       trang_thai, ly_do, hieu_luc_luc_xuat, can_cu_luc_xuat)
       VALUES($1,$2,now(),$3,$4,$5,$6,$7,$8,$9::jsonb)`,
      [exportId,report.ma_b_cao,fileName,checksum,reason ? null : fileName,status,reason,
        validity.status,JSON.stringify({basis:report.can_cu_phien_ban,changes:validity.changes,missing:validity.missing})],
    );
    await tx.query(
      `INSERT INTO su_kien(ma_sk,ma_yc,cong_doan,bat_dau,ket_thuc,co_so_gio,trang_thai,
       tham_chieu_vao,tham_chieu_ra)
       VALUES($1,$2,'export',now(),now(),'UTC',$3,$4::jsonb,$5::jsonb)`,
      [`SK-${randomUUID()}`,report.ma_yc,status,JSON.stringify({reportId:report.ma_b_cao}),JSON.stringify({exportId,fileName,checksum,reason})],
    );
  });
  return exportId;
}

function reportForRole(row, user) {
  return user.role === "Admin" || (user.role === row.vai_tro && row.created_by === user.id);
}

async function handleApi(request, response, database, url) {
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === "/api/health" && request.method === "GET") {
    await database.query("SELECT 1");
    return sendJson(response,200,{status:"ready"});
  }

  if (pathname === "/api/auth/login" && request.method === "POST") {
    validateRequestOrigin(request);
    if (!allowLoginAttempt(request)) throw fail(429,"LOGIN_RATE_LIMIT","Too many sign-in attempts. Try again later.");
    const body=await readJson(request);
    const result=await authenticate(database,body.username,body.password);
    if (!result) {
      recordLoginFailure(request);
      throw fail(401,"LOGIN_FAILED","Username or password is invalid.");
    }
    loginFailures.delete(rateLimitKey(request));
    return sendJson(response,200,{user:result.user,csrfToken:result.csrfToken,expiresAt:result.expiresAt},{"set-cookie":setSessionCookie(result.sessionToken)});
  }

  if (pathname.startsWith("/api/")) {
    const session=await readSessionCookie(request,database);
    if (!session) throw fail(401,"UNAUTHENTICATED","Sign in to continue.",{loginRequired:true});
    if (["POST","PUT","PATCH","DELETE"].includes(request.method)) {
      validateRequestOrigin(request);
      if (!verifyCsrf(session,request.headers["x-csrf-token"])) throw fail(403,"CSRF_REJECTED","Request verification failed.");
    }

    if (pathname === "/api/auth/me" && request.method === "GET") {
      return sendJson(response,200,{user:session.user,csrfToken:session.csrfToken,expiresAt:session.expiresAt});
    }
    if (pathname === "/api/auth/logout" && request.method === "POST") {
      const token=(request.headers.cookie ?? "").split(";").map(part=>part.trim())
        .find(part=>part.startsWith(`${cookieName}=`))?.slice(cookieName.length+1);
      await revokeSession(database,token);
      return sendJson(response,200,{status:"signed_out"},{"set-cookie":clearSessionCookie()});
    }

    const routes=new Map([
      ["/api/e1/profile/check",["E1","profile-check"]],
      ["/api/e1/advice",["E1","advice"]],
      ["/api/e1/candidates",["E1","candidates"]],
      ["/api/e2/compare/check",["E2","compare-check"]],
      ["/api/e2/benefits",["E2","benefit"]],
      ["/api/e2/plans",["E2","plan"]],
    ]);
    const descriptor=routes.get(pathname);
    if (descriptor && request.method === "POST") {
      const [role,stage]=descriptor;
      if (session.user.role === "Admin") throw fail(403,"READ_ONLY_ROLE","Admin role is read-only.");
      if (session.user.role !== role) throw fail(403,"ROLE_FORBIDDEN","Role cannot use this workflow.");
      const body=await readJson(request);
      if (!body || Array.isArray(body) || typeof body !== "object" || !body.payload
        || Array.isArray(body.payload) || typeof body.payload !== "object"
        || !body.payload.input || Array.isArray(body.payload.input) || typeof body.payload.input !== "object") {
        throw fail(422,"INVALID_REQUEST","Request must contain a payload object.");
      }
      const output=stage === "candidates" ? await executeCandidates(database,session.user,body.payload) : role === "E1"
        ? await executeE1(database,session.user,stage,body.payload)
        : await executeE2(database,session.user,stage,body.payload);
      delete output.userId;
      return sendJson(response,200,output);
    }

    if (pathname === "/api/history" && request.method === "GET") {
      const limit=Math.max(1,Math.min(100,Number(url.searchParams.get("limit")) || 25));
      const role=session.user.role;
      const records=await database.query(
        `SELECT r.ma_b_cao, r.loai_bao_cao, r.moc_chot, r.do_phu, r.nhan_hieu_luc, r.trang_thai,
          q.ma_yc, q.vai_tro, q.created_by
         FROM bao_cao r JOIN yeu_cau q ON q.ma_yc=r.ma_yc
         WHERE ($1='Admin' OR (q.vai_tro=$1 AND q.created_by=$2))
         ORDER BY r.moc_chot DESC LIMIT $3`,[role,session.user.id,limit]);
      return sendJson(response,200,{reports:records.rows.map(({created_by,...row})=>row)});
    }

    const reportMatch=/^\/api\/reports\/([^/]+)$/.exec(pathname);
    if (reportMatch && request.method === "GET") {
      const result=await database.query(
        `SELECT r.*,q.vai_tro,q.created_by
         FROM bao_cao r JOIN yeu_cau q ON q.ma_yc=r.ma_yc WHERE r.ma_b_cao=$1`,[reportMatch[1]]);
      const report=result.rows[0];
      if (!report || !reportForRole(report,session.user)) throw fail(404,"REPORT_NOT_FOUND","Report was not found.");
      const {created_by,vai_tro,...publicReport}=report;
      return sendJson(response,200,{report:publicReport,validity:await reportValidity(database,report)});
    }

    const exportMatch=/^\/api\/reports\/([^/]+)\/export\.csv$/.exec(pathname);
    if (exportMatch && request.method === "POST") {
      if(session.user.role === "Admin") throw fail(403,"READ_ONLY_ROLE","Admin role is read-only.");
      const result=await database.query(
        `SELECT r.*,q.vai_tro,q.created_by
         FROM bao_cao r JOIN yeu_cau q ON q.ma_yc=r.ma_yc WHERE r.ma_b_cao=$1`,[exportMatch[1]]);
      const report=result.rows[0];
      if(!report || !reportForRole(report,session.user)) throw fail(404,"REPORT_NOT_FOUND","Report was not found.");
      const snapshot=report.ban_chup_bang;
      const payload=snapshot?.payload;
      const output=snapshot?.response;
      if(!payload || !output?.result) throw fail(409,"REPORT_NOT_EXPORTABLE","Stored report has no successful result to export.");
      const validity=await reportValidity(database,report);
      const changedParts=[...validity.changes.map(change=>`${change.label}: ${change.saved} → ${change.current}`),
        ...validity.missing.map(part=>`Không đọc được: ${part}`)].join("; ");
      let rows;
      if(report.vai_tro === "E2" && output.stage === "plan") {
        const resultData=output.result;
        const baseline=payload.input.baseline;
        const conditions=baseline.conditions;
        const runWindow=`${conditions.startS}-${conditions.endS} s`;
        rows=[["Báo cáo","Bối cảnh","Nút","Gói","Lần chạy mốc","Lần chạy thử","Nhãn dữ liệu","Mạng","Cấu hình","Nhu cầu","Seed","Quan sát","Khoảng chạy","Định nghĩa chỉ số","Nguồn","Lợi ích toàn bộ xe (giây-xe)","Lợi ích xe hàng (giây-xe)","Trạng thái chỉ số xe hàng","Được chọn","Lợi ích ước tính toàn danh mục (giây-xe)","Tổng chi (VND)","Còn lại (VND)","Giả định"],
          ...resultData.benefits.map(item=>[report.ma_b_cao,resultData.contextId,item.nodeId,item.packageId,item.baselineRunId,item.trialRunId,
            payload.provenance.kind,conditions.networkId,conditions.baseConfigId,conditions.demandId,conditions.seed,
            conditions.observationVersion,runWindow,conditions.metricDefinition,
            payload.provenance.reference,item.benefitVehicleS,item.freightBenefitVehicleS,item.freightStatus,
            resultData.selectedNodeIds.includes(item.nodeId)?"Có":"Không",resultData.totalBenefitVehicleS,resultData.totalCostVnd,
            resultData.remainingBudgetVnd,resultData.rationale]),
          [report.ma_b_cao,resultData.contextId,"Tổng danh mục","",baseline.id,"",payload.provenance.kind,
            conditions.networkId,conditions.baseConfigId,conditions.demandId,conditions.seed,conditions.observationVersion,
            runWindow,conditions.metricDefinition,payload.provenance.reference,"","","","Có",resultData.totalBenefitVehicleS,
            resultData.totalCostVnd,resultData.remainingBudgetVnd,resultData.rationale]];
      } else if(report.vai_tro === "E1" && output.stage === "advice") {
        const resultData=output.result;
        rows=[["Báo cáo","Yêu cầu","Nút","Pha hiện tại","Hành động đề xuất","Pha đích","Tổng xanh (s)","Xanh còn lại/đề xuất (s)","Vàng chuyển tiếp (s)","Lý do","Nhãn dữ liệu","Nguồn","Phiên bản nguồn","Giả định","Loại phương án","Mốc quan sát"],
          [report.ma_b_cao,output.requestId,resultData.nodeId,resultData.currentPhaseId,resultData.action,resultData.targetPhaseId,
            resultData.greenTotalS,resultData.remainingGreenS,resultData.transitionYellowS,resultData.rationale,
            payload.provenance.kind,payload.provenance.reference,payload.provenance.version,"Khuyến nghị cần người phụ trách xem xét",
            resultData.origin === "fallback" ? `Dự phòng ${resultData.fallbackProgramId}` : "Thường",payload.input.observation.measuredAt]];
      } else throw fail(409,"REPORT_NOT_EXPORTABLE","Report does not contain an exportable E1/E2 result.");
      rows=rows.map((row,index)=>[...row,...(index ? [validity.label,changedParts] : ["Nhãn hiệu lực lúc xuất","Thành phần đã đổi"])]);
      const csv="\uFEFF"+rows.map(row=>row.map(csvField).join(",")).join("\r\n");
      const bytes=Buffer.from(csv,"utf8");
      const digest=createHash("sha256").update(bytes).digest("hex");
      const exportId=`EXP-${randomUUID()}`;
      const fileName=`eupor-${report.ma_b_cao}-${exportId}.csv`;
      const temporaryFile=path.join(exportDirectory,`${fileName}.tmp`);
      const finalFile=path.join(exportDirectory,fileName);
      let receiptWritten=false;
      try {
        await mkdir(exportDirectory,{recursive:true});
        await writeFile(temporaryFile,bytes,{flag:"wx"});
        await insertExportReceipt(database,report,validity,exportId,fileName,digest,"created");
        receiptWritten=true;
        await rename(temporaryFile,finalFile);
      } catch (error) {
        await rm(temporaryFile,{force:true}).catch(()=>{});
        if(receiptWritten) {
          await database.transaction(async tx=>{
            await tx.query("UPDATE lan_xuat SET trang_thai='failed',tham_chieu_tep=NULL,ly_do=$2 WHERE ma_xuat=$1",[exportId,"Export file could not be finalized."]);
            await tx.query(
              `INSERT INTO su_kien(ma_sk,ma_yc,cong_doan,bat_dau,ket_thuc,co_so_gio,trang_thai,tham_chieu_vao,tham_chieu_ra)
               VALUES($1,$2,'export',now(),now(),'UTC','failed',$3::jsonb,$4::jsonb)`,
              [`SK-${randomUUID()}`,report.ma_yc,JSON.stringify({reportId:report.ma_b_cao}),JSON.stringify({exportId,fileName,error:"Export file could not be finalized."})],
            );
          }).catch(()=>{});
        } else {
          await insertExportReceipt(database,report,validity,exportId,fileName,null,"failed","Export file could not be written or recorded.").catch(()=>{});
        }
        throw fail(500,"EXPORT_FAILED","CSV could not be created and recorded.");
      }
      response.writeHead(200,{"content-type":"text/csv; charset=utf-8","content-disposition":`attachment; filename="${fileName}"`,"content-length":bytes.length,"cache-control":"no-store","x-content-type-options":"nosniff"});
      return response.end(bytes);
    }
    throw fail(404,"ROUTE_NOT_FOUND","API route not found.");
  }

  if (request.method !== "GET" && request.method !== "HEAD") throw fail(405,"METHOD_NOT_ALLOWED","Method not allowed.");
  const relativePath=pathname==="/"?"index.html":pathname.replace(/^\/+/,"");
  const resolved=path.resolve(rootDirectory,relativePath);
  const pathFromRoot=path.relative(rootDirectory,resolved);
  if (pathFromRoot.startsWith("..") || path.isAbsolute(pathFromRoot)) throw fail(404,"FILE_NOT_FOUND","File not found.");
  const canonicalParts=pathFromRoot.split(path.sep).filter(Boolean);
  const forbiddenDirectoryNames=new Set(["server","scripts","supabase","test","node_modules",".local-data"]);
  const containsForbiddenDirectory=canonicalParts.some(part=>forbiddenDirectoryNames.has(part.toLowerCase()));
  const containsPrivatePath=canonicalParts.some(part=>/^\.(?:env|git)/i.test(part));
  const containsInternalArtifact=canonicalParts.some(part=>/^package(?:-lock)?\.json$/i.test(part) || /\.sql$/i.test(part));
  if (containsForbiddenDirectory || containsPrivatePath || containsInternalArtifact) {
    throw fail(404,"FILE_NOT_FOUND","File not found.");
  }
  const info=await stat(resolved).catch(()=>null);
  if(!info?.isFile()) throw fail(404,"FILE_NOT_FOUND","File not found.");
  const extension=path.extname(resolved).toLowerCase();
  const contentTypes={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json; charset=utf-8",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".svg":"image/svg+xml",".ico":"image/x-icon"};
  response.writeHead(200,{"content-type":contentTypes[extension]??"application/octet-stream","content-length":info.size,"cache-control":"no-cache","x-content-type-options":"nosniff"});
  if(request.method==="HEAD") return response.end();
  response.end(await readFile(resolved));
}

export async function createEuporServer(options = {}) {
  const database=options.database ?? await createDatabase(options.databaseOptions);
  await database.migrate();
  const server=createServer(async(request,response)=>{
    response.setHeader("x-content-type-options","nosniff");
    response.setHeader("referrer-policy","same-origin");
    response.setHeader("x-frame-options","DENY");
    response.setHeader("content-security-policy","default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'");
    try {
      const requestUrl=new URL(request.url??"/","http://localhost");
      await handleApi(request,response,database,requestUrl);
    } catch(error) {
      if(response.headersSent) { response.destroy(); return; }
      if(error.status>=500 || !error.status) process.stderr.write(`EUPOR request failed: ${error.code ?? error.name ?? "ERROR"}\n`);
      sendJson(response,error.status??500,{error:{code:error.code??"INTERNAL_ERROR",message:error.status?error.message:"The request could not be completed.",...(error.details?{details:error.details}:{})}});
    }
  });
  server.on("close",()=>database.close().catch(()=>{}));
  return {server,database};
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const {server,database}=await createEuporServer();
  await ensureAccounts(database);
  const host=process.env.HOST ?? "127.0.0.1";
  server.listen(port,host,()=>process.stdout.write(`EUPOR backend listening on http://${host}:${port}\n`));
  const shutdown=()=>server.close(()=>process.exit(0));
  process.on("SIGINT",shutdown);
  process.on("SIGTERM",shutdown);
}
