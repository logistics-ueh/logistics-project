import { icon } from "./icons.js";

export const areas = {
  E1: {name:"Người phân tích giao thông", label:"Vận hành giao thông", symbol:"signal", views:[
    ["/e1/ho-so","Hồ sơ giao lộ","Xem cấu hình hướng, làn và pha. Kiểm tra hồ sơ trước khi tư vấn.","document"],
    ["/e1/quan-sat","Quan sát và khuyến nghị","Xem hàng chờ, pha đang được báo cáo và thời gian xanh đề xuất.","signal"],
  ]},
  E2: {name:"Người lập và xem xét kế hoạch đầu tư", label:"Kế hoạch đầu tư", symbol:"chart", views:[
    ["/e2/doi-chung","Đối chứng và lợi ích","So hai lần chạy cùng điều kiện để tính lợi ích theo nút.","chart"],
    ["/e2/chon-nut","Chọn nút đầu tư","Xem gói nâng cấp phù hợp với ngân sách và ràng buộc.","wallet"],
  ]},
};

// These are public demonstration accounts. The browser session is a UI routing aid.
const demoPassword = "EuporDemo2026!";
export const accounts = [
  {id:"e1.demo", role:"E1", name:areas.E1.name, access:["E1"], readOnly:false},
  {id:"e2.demo", role:"E2", name:areas.E2.name, access:["E2"], readOnly:false},
  {id:"admin.demo", role:"Admin", name:"Quản trị viên", access:["E1","E2"], readOnly:true},
];

const sessionKey = "eupor.demo.account.v1";
export function currentAccount() {
  return accounts.find(account => account.id === sessionStorage.getItem(sessionKey));
}
export function authenticate(username, password) {
  const account = accounts.find(item => item.id === username.trim().toLowerCase());
  if (!account || password !== demoPassword) return false;
  sessionStorage.setItem(sessionKey, account.id);
  return true;
}
export function endSession() { sessionStorage.removeItem(sessionKey); }

export function loginForm() {
  return `<section class="login-panel panel" aria-labelledby="login-title">
    <h2 id="login-title">Đăng nhập EUPOR</h2>
    <p>Nhập tài khoản mẫu để mở dashboard theo vai trò.</p>
    <form id="login-form" class="login-form">
      <label class="field">Tên tài khoản<input name="username" type="text" autocomplete="username" spellcheck="false" autocapitalize="none" placeholder="Ví dụ e1.demo" required></label>
      <div class="password-field">
        <label class="field">Mật khẩu<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="password-toggle" type="button" data-password-toggle aria-label="Hiện mật khẩu">${icon("eye")}</button>
      </div>
      <p class="login-error" id="login-error" role="alert" hidden></p>
      <button class="button login-submit" type="submit">Đăng nhập</button>
    </form>
    <details class="demo-credentials" open>
      <summary>Tài khoản dùng thử</summary>
      <div class="login-picks">${accounts.map(a=>`<button type="button" class="button secondary" data-demo-user="${a.id}">${a.id}</button>`).join("")}</div>
      <p>Mật khẩu mẫu chung <code>${demoPassword}</code></p>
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
      ${profileCard("Tài khoản dùng thử","Phiên đăng nhập mẫu chạy trong trình duyệt. Chỉ dùng tài khoản được cung cấp trên màn đăng nhập.")}
      ${profileCard("Dữ liệu minh họa","Số liệu, chi phí và phương án phục vụ trình bày học phần.")}
      ${profileCard("Kết quả hỗ trợ quyết định","Khuyến nghị và phương án để người dùng xem xét. Đèn minh họa trên trang chủ hoạt động độc lập.")}</ul>`,
  };
  return `<div class="profile-header"><span class="role-code">${account.role}</span><div><strong>${account.name}</strong><p>${account.id} · Tài khoản mẫu</p></div></div>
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
