import { navItems, zoneNavItems } from "../constants.js";
import { icon } from "../icons.js";
import { state } from "../state.js";
import { escapeHtml, topbarTitle } from "../utils.js";
import { renderCloudflareCredentialFields } from "./cloudflare-credential-fields.js";
import { renderNameserverDialog } from "./nameserver-view.js";

function renderNav() {
  return navItems
    .map(([id, iconName, label]) => {
      return `
        <button class="nav-item ${id === state.mainSection ? "active" : ""}" type="button" data-main-section="${escapeHtml(id)}">
          <span class="nav-icon">${icon(iconName)}</span>
          <span>${escapeHtml(label)}</span>
        </button>
      `;
    })
    .join("");
}

function renderZoneNav() {
  if (state.view !== "zone" || !state.selectedZone?.id) {
    return "";
  }

  return `
    <div class="zone-nav-block">
      <button class="zone-switcher" type="button" data-zone-section="dns">
        <span>${escapeHtml(state.selectedZone.name || "Loading")}</span>
        <span class="zone-switcher-icon">${icon("arrowLeft")}</span>
      </button>
      <nav class="zone-nav" aria-label="单域名管理">
        ${zoneNavItems
          .map(
            ([id, iconName, label]) => `
              <button class="zone-nav-item ${state.zoneSection === id ? "active" : ""}" type="button" data-zone-section="${escapeHtml(id)}">
                <span class="nav-icon">${icon(iconName)}</span>
                <span>${escapeHtml(label)}</span>
              </button>
            `
          )
          .join("")}
      </nav>
    </div>
  `;
}

function renderAccountSelector() {
  if (!state.cloudflareAccounts.length) {
    return "";
  }

  const activeId = state.activeCloudflareAccountId || state.activeCloudflareAccount?.id || "";
  const disabled = state.selectingCloudflareAccount || state.cloudflareAccounts.length <= 1;

  return `
    <label class="account-switcher" title="切换 Cloudflare 账号">
      <span>${icon("key")}</span>
      <select id="cloudflare-account-switch" ${disabled ? "disabled" : ""}>
        ${state.cloudflareAccounts
          .map(
            (account) => `
              <option value="${escapeHtml(account.id)}" ${account.id === activeId ? "selected" : ""}>
                ${escapeHtml(account.name || account.email || account.id)}
              </option>
            `
          )
          .join("")}
      </select>
    </label>
  `;
}

function renderCloudflareAccountDialog() {
  if (!state.cloudflareAccountDialogOpen) {
    return "";
  }

  return `
    <div class="account-dialog-backdrop" role="presentation">
      <section class="account-dialog" role="dialog" aria-modal="true" aria-labelledby="account-dialog-title">
        <div class="account-dialog-head">
          <div>
            <h2 id="account-dialog-title">添加 Cloudflare 账号</h2>
            <p>新增账号会写入服务端 SQLite，保存成功后自动切换到该账号。</p>
          </div>
          <button class="icon-button cloudflare-account-dialog-close" type="button" title="关闭" aria-label="关闭" ${state.cloudflareAccountSaving ? "disabled" : ""}>
            ${icon("x")}
          </button>
        </div>

        <form class="account-dialog-form" id="cloudflare-account-create-form">
          <label class="account-dialog-field">
            <span>账号名称</span>
            <input name="cloudflareName" type="text" autocomplete="off" placeholder="备用账号" ${state.cloudflareAccountSaving ? "disabled" : ""} />
          </label>
          ${renderCloudflareCredentialFields({}, { disabled: state.cloudflareAccountSaving, fieldClass: "account-dialog-field" })}

          <div class="account-dialog-security">
            <strong>安全保存方式</strong>
            <span>API Token 和 Global API Key 经 AES-GCM 加密保存；接口响应、Cookie、localStorage 和操作历史不包含凭据。</span>
          </div>

          ${state.cloudflareAccountError ? `<div class="notice error-notice">${escapeHtml(state.cloudflareAccountError)}</div>` : ""}

          <div class="account-dialog-actions">
            <button class="ghost-button cloudflare-account-dialog-close" type="button" ${state.cloudflareAccountSaving ? "disabled" : ""}>取消</button>
            <button class="primary-button" type="submit" ${state.cloudflareAccountSaving ? "disabled" : ""}>
              ${state.cloudflareAccountSaving ? "保存中..." : "保存并切换"}
            </button>
          </div>
        </form>
      </section>
    </div>
  `;
}

export function renderShell(content) {
  const app = document.querySelector("#app");
  const accountLabel = state.activeCloudflareAccount?.email || state.sessionEmail || "Cloudflare Panel";
  app.className = "app-shell";
  app.innerHTML = `
    <aside class="sidebar">
      <div class="brand">
        <img class="brand-mark" src="assets/liangyi-icon.svg" alt="两仪太极图标" />
        <div>
          <strong>两仪</strong>
          <span>
            ${escapeHtml(accountLabel)}
            <em>${icon("arrowLeft")}</em>
          </span>
        </div>
      </div>

      <div class="nav-label">全局功能</div>
      <nav class="nav">${renderNav()}</nav>
      ${renderZoneNav()}
    </aside>

    <main class="workspace">
      <header class="topbar">
        <div class="title-wrap">
          <span class="topbar-icon">${icon("layout")}</span>
          <h1>${escapeHtml(topbarTitle(state.view, state.zoneSection, state.mainSection))}</h1>
        </div>
        <div class="topbar-actions">
          <div class="account-tools">
            ${renderAccountSelector()}
            <button class="account-add-button" id="cloudflare-account-open" type="button" title="添加 Cloudflare 账号" aria-label="添加 Cloudflare 账号">
              ${icon("plus")}
            </button>
          </div>
          <button class="logout" type="button" id="logout-session">退出</button>
        </div>
      </header>
      ${content}
      ${renderCloudflareAccountDialog()}
      ${renderNameserverDialog()}
    </main>
  `;
}
