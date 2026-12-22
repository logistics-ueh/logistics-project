import { icon } from "./icons.js";

export const areas = {
  E1: {name:"Người phân tích giao thông", label:"Vận hành giao thông", symbol:"signal", views:[
    ["/e1/ho-so","Hồ sơ giao lộ","Xem cấu hình hướng, làn và pha. Kiểm tra hồ sơ trước khi tư vấn.","document"],
    ["/e1/ung-vien","Giao lộ ứng viên","Lọc các nút có đèn trong phạm vi và xem lý do loại từng nút.","map"],
    ["/e1/quan-sat","Quan sát và khuyến nghị","Xem hàng chờ, pha đang được báo cáo và thời gian xanh đề xuất.","signal"],
  ]},
  E2: {name:"Người lập và xem xét kế hoạch đầu tư", label:"Kế hoạch đầu tư", symbol:"chart", views:[
    ["/e2/doi-chung","Đối chứng và lợi ích","So hai lần chạy cùng điều kiện để tính lợi ích theo nút.","chart"],
    ["/e2/chon-nut","Chọn nút đầu tư","Xem gói nâng cấp phù hợp với ngân sách và ràng buộc.","wallet"],
  ]},
};

// Account identity and privileges come from the backend session cookie.
const roleNames = { E1: areas.E1.name, E2: areas.E2.name, Admin: "Quản trị viên" };

let signedInAccount = null;
let csrfToken = null;
const serverMessages = {
  UNAUTHENTICATED: "Phiên đăng nhập đã hết. Hãy đăng nhập lại.",
  LOGIN_RATE_LIMIT: "Đăng nhập sai quá nhiều lần. Hãy thử lại sau 15 phút.",
  LOGIN_FAILED: "Tên tài khoản hoặc mật khẩu không đúng.",
  CSRF_REJECTED: "Không xác minh được yêu cầu. Hãy tải lại trang rồi thử lại.",
  ORIGIN_REJECTED: "Yêu cầu không đến từ trang EUPOR.",
  READ_ONLY_ROLE: "Tài khoản quản trị chỉ được xem.",
  ROLE_FORBIDDEN: "Vai trò này không được dùng chức năng đang chọn.",
  IMMUTABLE_VERSION_CONFLICT: "Nội dung đã đổi nhưng số phiên bản vẫn như cũ. Bản đã lưu được giữ nguyên. Hãy tăng số phiên bản của nguồn rồi gửi lại.",
  REPORT_NOT_FOUND: "Không tìm thấy báo cáo.",
  REPORT_NOT_EXPORTABLE: "Báo cáo này không có dữ liệu cho bảng CSV đã chọn.",
  EXPORT_FAILED: "Không tạo hoặc không ghi nhận được tệp CSV.",
  INTERNAL_ERROR: "Máy chủ gặp lỗi nên yêu cầu này chưa được lưu. Các báo cáo đã lưu trước đó vẫn giữ nguyên. Hãy thử lại.",
  PAYLOAD_TOO_LARGE: "Dữ liệu gửi lên quá lớn.",
};
const defaultServerMessage = "Không thể thực hiện thao tác trên máy chủ.";
// A free host needs up to a minute to wake up, so the limit is longer than that.
const requestLimitMs = 90_000;
let sessionEnded = () => {};
const mutatingMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function currentAccount() {
  return signedInAccount;
}

export function onSessionEnded(handler) {
  sessionEnded = handler;
}

export async function apiRequest(url, options = {}) {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers ?? {});
  if (mutatingMethods.has(method) && csrfToken) headers.set("x-csrf-token", csrfToken);
  const response = await fetch(url, { ...options, method, headers, credentials: "same-origin", signal: AbortSignal.timeout(requestLimitMs) })
    .catch(failure => {
      throw new Error(failure.name === "TimeoutError" ? "Máy chủ chưa trả lời. Hãy thử lại." : "Không kết nối được máy chủ. Hãy thử lại.");
    });
  if (response.status === 401) {
    signedInAccount = null;
    csrfToken = null;
    sessionEnded(serverMessages.UNAUTHENTICATED);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw Object.assign(new Error(serverMessages[body?.error?.code] ?? defaultServerMessage), {
      status: response.status,
      code: body?.error?.code ?? "REQUEST_FAILED",
    });
  }
  return response;
}

export async function restoreSession() {
  try {
    const response = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) return null;
    const result = await response.json();
    signedInAccount = { ...result.user, id: result.user.username, userId: result.user.id, name: roleNames[result.user.role] ?? "Tài khoản",
      access: result.user.role === "Admin" ? ["E1", "E2"] : [result.user.role], readOnly: result.user.role === "Admin" };
    csrfToken = result.csrfToken;
    return signedInAccount;
  } catch {
    signedInAccount = null;
    csrfToken = null;
    return null;
  }
}

export async function authenticate(username, password) {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(serverMessages[body?.error?.code] ?? defaultServerMessage);
  }
  const result = await response.json();
  csrfToken = result.csrfToken;
  const role = result.user.role;
  signedInAccount = { ...result.user, id: result.user.username, userId: result.user.id, name: roleNames[role] ?? "Tài khoản",
    access: role === "Admin" ? ["E1", "E2"] : [role], readOnly: role === "Admin" };
  return signedInAccount;
}

export async function endSession() {
  await apiRequest("/api/auth/logout", { method: "POST" });
  signedInAccount = null;
  csrfToken = null;
}

export async function loadReportHistory(limit = 25, search = "") {
  const response = await apiRequest(`/api/history?limit=${encodeURIComponent(limit)}&q=${encodeURIComponent(search)}`);
  return (await response.json()).reports;
}

export function loginForm() {
  return `<section class="login-panel panel" aria-labelledby="login-title">
    <h2 id="login-title">Đăng nhập EUPOR</h2>
    <p>Đăng nhập vào vai trò nhóm đã cấp cho bạn.</p>
    <form id="login-form" class="login-form">
      <label class="field">Tên tài khoản<input name="username" type="text" autocomplete="username" spellcheck="false" autocapitalize="none" placeholder="Tài khoản nhóm cấp" required></label>
      <div class="password-field">
        <label class="field">Mật khẩu<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="password-toggle" type="button" data-password-toggle aria-label="Hiện mật khẩu">${icon("eye")}</button>
      </div>
      <p class="login-error" id="login-error" role="alert" hidden></p>
      <button class="button login-submit" type="submit">Đăng nhập</button>
    </form>
    <details class="demo-credentials" open>
      <summary>Vai trò mẫu</summary>
      <p>E1: Người phân tích giao thông · E2: Người lập kế hoạch đầu tư · Admin: quản trị chỉ xem.</p>
    </details>
  </section>`;
}

export function roleSections(account) {
  return `<div class="dashboard-areas">${account.access.map(key=>{
    const area=areas[key];
    return `<section class="panel role-section"><div class="role-section-head">
      <span class="role-code">${icon(area.symbol)}</span><div><p class="overline">${key}</p><h2>${area.label}</h2></div></div>
      <div class="dashboard-links">${area.views.map(([path,title,description,symbol])=>`
        <a class="dashboard-link" href="#${path}">${icon(symbol)}<div><strong>${title}</strong><small>${description}</small></div></a>`).join("")}</div></section>`;
  }).join("")}</div>`;
}

const profileTabs = [["info","Thông tin"],["rights","Quyền xem"],["limits","Giới hạn bản mẫu"]];
const profileCard = (title,description) => `<li><strong>${title}</strong><span>${description}</span></li>`;

export function profileDialog(account) {
  const rights = account.access.flatMap(key=>areas[key].views.map(([,title,desc])=>profileCard(title,desc)));
  const panels = {
    info: `<h3>Hồ sơ đang dùng</h3><dl class="profile-info">
      <div><dt>Tài khoản</dt><dd>${account.id}</dd></div>
      <div><dt>Vai trò</dt><dd>${account.name}</dd></div>
      <div><dt>Khu vực làm việc</dt><dd>${account.access.map(key=>areas[key].label).join(" và ")}</dd></div>
      <div><dt>Chế độ truy cập</dt><dd>${account.readOnly ? "Chỉ xem dữ liệu và kết quả mẫu" : "Thao tác trong khu vực được cấp"}</dd></div></dl>`,
    rights: `<h3>Các khu vực được xem</h3><ul class="profile-list">${rights.join("")}${account.access.includes("E1") ? profileCard("Chất lượng dữ liệu","Xem cảnh báo khi số đo bị thiếu hoặc quá hạn.") : ""}</ul>`,
    limits: `<h3>Phạm vi demo</h3><ul class="profile-list">
      ${profileCard("Tài khoản được cấp","Phiên đăng nhập và quyền thao tác do máy chủ xác thực.")}
      ${profileCard("Dữ liệu minh họa","Số liệu, chi phí và phương án phục vụ trình bày học phần.")}
      ${profileCard("Kết quả hỗ trợ quyết định","Khuyến nghị và phương án để người dùng xem xét. Đèn minh họa trên trang chủ hoạt động độc lập.")}</ul>`,
  };
  return `<div class="profile-header"><span class="role-code">${account.role}</span><div><strong>${account.name}</strong><p>${account.id} · Đã xác thực</p></div></div>
    <div class="profile-tabs" role="tablist" aria-label="Hồ sơ tài khoản">${profileTabs.map(([key,label],i)=>`<button type="button" id="tab-${key}" role="tab" aria-controls="profile-${key}" aria-selected="${i===0}" tabindex="${i===0 ? 0 : -1}">${label}</button>`).join("")}</div>
    ${profileTabs.map(([key],i)=>`<section id="profile-${key}" role="tabpanel" aria-labelledby="tab-${key}" tabindex="0"${i===0 ? "" : " hidden"}>${panels[key]}</section>`).join("")}`;
}

export function wireProfileTabs(dialog) {
  const tabs = [...dialog.querySelectorAll('[role="tab"]')];
  if (!tabs.length) return;
  function activate(index) {
    tabs.forEach((tab,i)=>{
      tab.setAttribute("aria-selected",String(i===index));
      tab.tabIndex = i===index ? 0 : -1;
      dialog.querySelector(`#${tab.getAttribute("aria-controls")}`).hidden = i!==index;
    });
    tabs[index].focus();
  }
  tabs.forEach((tab,index)=>{
    tab.addEventListener("click",()=>activate(index));
    tab.addEventListener("keydown",event=>{
      const targets = {ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1};
      if (!(event.key in targets)) return;
      event.preventDefault();
      activate(targets[event.key]);
    });
  });
}
