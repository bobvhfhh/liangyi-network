import { state } from "../state.js";
import { escapeHtml as e } from "../utils.js";
import { renderShell } from "./shell-view.js";

const labels = { dnshe: "DNSHE", digitalplat: "DigitalPlat" };
const statuses = { active: "正常", ok: "正常", expired: "已到期", pending: "处理中", pendingdelete: "待释放", manual: "手动清单", unknown: "待确认" };
function expiration(domain) {
  if (!domain.expiresAt) return "服务商未提供到期日";
  const date = domain.expiresAt.slice(0, 10);
  const days = Math.ceil((Date.parse(date + "T23:59:59Z") - Date.now()) / 86400000);
  return date + (days < 0 ? " · 已到期" : days <= 30 ? " · " + days + " 天内到期" : " 到期");
}
function domainRows(model, account) {
  if (!model.domains.length) return `<p>${model.loading ? "正在读取域名…" : "当前连接暂无域名。"}</p>`;
  return model.domains.map((domain) => {
    const zone = state.zones.find((item) => item.name.toLowerCase() === domain.name.toLowerCase());
    return `<article class="tool-resource provider-domain ${domain.name === model.domainName ? "tool-selected" : ""}"><div class="tool-toolbar"><div><h3>${e(domain.name)}</h3><p><span class="tool-status">${e(statuses[domain.status] || domain.status || "待确认")}</span> <span class="provider-expiry">${e(expiration(domain))}</span></p></div><div class="tool-buttons"><button type="button" class="ghost-button" data-provider-domain="${e(domain.name)}" ${model.saving ? "disabled" : ""}>${account.capabilities.dns ? "管理 DNS" : "查看详情"}</button>${account.capabilities.importDomains ? `<button type="button" class="ghost-button" data-provider-remove="${e(domain.name)}" ${model.saving || model.loading ? "disabled" : ""}>移出清单</button>` : ""}</div></div>
      ${domain.nameServers?.length ? `<p class="tool-small">名称服务器：${domain.nameServers.map(e).join(", ")}</p>` : ""}
      <div class="tool-buttons">${zone ? `<button class="ghost-button" type="button" data-provider-zone="${e(zone.id)}">Cloudflare DNS</button><button class="ghost-button" type="button" data-provider-nameservers="${e(zone.id)}">Cloudflare 名称服务器</button>` : `<span class="tool-small">当前 Cloudflare 账号尚无同名 Zone，可在域名管理添加。</span>`}<button type="button" class="ghost-button" data-provider-saas="${e(domain.name)}">填入 SaaS 主机名</button></div>
    </article>`;
  }).join("");
}
function recordsPanel(model, account) {
  if (!model.domainName) return "";
  if (!account.capabilities.dns) return `<section class="panel tool-panel"><h3>${e(model.domainName)}</h3><p>${account.mode === "manual" ? "这是旧版手动清单。添加 DigitalPlat API 连接后即可同步官方域名信息。" : "域名信息已通过 DigitalPlat API 同步。"} 若解析由 Cloudflare 托管，可通过上方入口管理 DNS 和查看名称服务器。</p></section>`;
  const draft = model.recordDraft, disabled = model.loading || model.saving || !model.recordsLoaded ? "disabled" : "";
  return `<section class="panel tool-panel"><div class="tool-toolbar"><h3>${e(model.domainName)} 的 DNS 记录</h3><button class="ghost-button" type="button" id="provider-records-refresh" ${model.loading || model.saving ? "disabled" : ""}>刷新记录</button></div>
    <p>记录写入所选服务商。若名称服务器已委派给 Cloudflare，请在 Cloudflare DNS 中配置生效记录。</p>
    <form id="provider-record-form" class="tool-record-form">
      <label class="tool-field"><span>类型</span><select name="type" ${disabled}>${account.capabilities.recordTypes.map((type) => `<option ${type === draft.type ? "selected" : ""}>${e(type)}</option>`).join("")}</select></label>
      <label class="tool-field"><span>主机名</span><input name="name" required value="${e(draft.name)}" placeholder="@ 或 www" ${disabled}></label>
      <label class="tool-field tool-wide"><span>记录值</span><textarea name="content" required rows="2" ${disabled}>${e(draft.content)}</textarea></label>
      <label class="tool-field"><span>TTL（秒）</span><input name="ttl" type="number" min="1" max="86400" required value="${e(draft.ttl)}" ${disabled}></label>
      <label class="tool-field"><span>MX 优先级</span><input name="priority" type="number" min="0" max="65535" value="${e(draft.priority)}" ${disabled}></label>
      <div class="tool-buttons tool-wide"><button class="primary-button" type="submit" ${disabled}>${model.saving ? "保存中…" : draft.id ? "保存修改" : "添加记录"}</button><button class="ghost-button" type="button" id="provider-record-cancel" ${model.saving ? "disabled" : ""}>清空表单</button></div>
    </form>
    ${model.records.map((record) => `<article class="tool-resource"><div class="tool-toolbar"><div><h3>${e(record.name)} <span class="tool-status">${e(record.type)}</span></h3><code class="tool-record-value">${e(record.content)}</code><p>TTL：${record.ttl == null ? "服务商未提供" : `${e(record.ttl)} 秒`}${record.priority == null ? "" : ` · 优先级：${e(record.priority)}`}</p></div><div class="tool-buttons"><button type="button" class="ghost-button" data-provider-record-edit="${e(record.id)}" ${disabled || !account.capabilities.recordTypes.includes(record.type) ? "disabled" : ""}>编辑</button><button type="button" class="ghost-button" data-provider-record-delete="${e(record.id)}" ${disabled}>删除</button></div></div></article>`).join("") || `<p>${model.loading ? "正在读取记录…" : "暂无 DNS 记录。"}</p>`}
  </section>`;
}

export function renderFreeDomainsView() {
  const model = state.freeDomains, account = model.accounts.find((item) => item.id === model.accountId);
  const disabled = model.saving || model.loading ? "disabled" : "";
  const provider = model.accountProvider, digitalplat = provider === "digitalplat", imported = model.importDraft;
  renderShell(`<section class="content domain-tools-content free-domains-content">
    <section class="panel tool-intro provider-hero"><div><span class="feature-badge">DNSHE · DigitalPlat</span><h2>免费域名</h2><p>连接服务商，集中查看域名、到期时间与名称服务器。</p></div><div class="provider-summary"><div><strong>${model.accounts.length}</strong><span>服务商连接</span></div><div><strong>${model.loading ? "—" : model.domains.length}</strong><span>当前连接域名</span></div></div></section>
    <details id="provider-connection" class="panel tool-panel provider-connection" ${(model.accountFormOpen ?? !model.accounts.length) ? "open" : ""}><summary>添加服务商连接<span>DNSHE / DigitalPlat</span></summary><form id="provider-account-form" class="tool-record-form">
      <label class="tool-field"><span>服务商</span><select name="provider" id="provider-type" ${disabled}>${Object.entries(labels).map(([value, label]) => `<option value="${value}" ${provider === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="tool-field"><span>连接名称</span><input name="name" required maxlength="100" placeholder="我的 ${labels[provider]}" value="${e(model.accountNameDraft)}" ${disabled}></label>
      ${digitalplat ? `<label class="tool-field tool-wide"><span>API Token</span><input name="apiKey" type="password" autocomplete="new-password" required placeholder="dp_live_…" ${disabled}></label><p class="tool-small tool-wide">在 <a href="https://dash.domain.digitalplat.org/" target="_blank" rel="noreferrer">DigitalPlat 后台</a> 创建具备域名读取权限的 API Token。保存后同步域名、到期日与名称服务器。</p>` : `<label class="tool-field"><span>API Key</span><input name="apiKey" type="password" autocomplete="off" required ${disabled}></label><label class="tool-field"><span>API Secret</span><input name="apiSecret" type="password" autocomplete="new-password" required ${disabled}></label><p class="tool-small tool-wide">在 DNSHE 后台的 API Keys 页面创建凭据，可在此管理域名与 DNS 记录。</p>`}
      <div class="tool-buttons tool-wide"><button class="primary-button" type="submit" ${disabled}>${model.saving ? "保存中…" : "保存并连接"}</button><span class="tool-small">凭据在服务器加密保存</span></div>
    </form></details>
    <section class="panel tool-panel provider-inventory"><div class="tool-toolbar"><label class="tool-field"><span>当前连接</span><select id="provider-account" ${model.saving ? "disabled" : ""}><option value="">选择连接</option>${model.accounts.map((item) => `<option value="${e(item.id)}" ${item.id === model.accountId ? "selected" : ""}>${e(item.name)} · ${e(labels[item.provider])}${item.mode === "manual" ? "（手动清单）" : ""}</option>`).join("")}</select></label><div class="tool-buttons"><button class="ghost-button" type="button" id="provider-refresh" ${disabled}>刷新域名</button><button class="ghost-button" type="button" id="provider-disconnect" ${disabled || !account ? "disabled" : ""}>移除连接</button></div></div>
      ${model.notice ? `<div class="notice" role="status">${e(model.notice)}</div>` : ""}
      ${account?.mode === "manual" ? `<p class="provider-legacy">此连接保留了旧版手动清单。请添加带 API Token 的 DigitalPlat 连接，以同步官方数据。</p>` : ""}
      ${account ? domainRows(model, account) : `<p>${model.loading ? "正在读取服务商连接…" : "还没有服务商连接。在上方填入 API 凭据，即可同步已有域名。"}</p>`}
    </section>
    ${account?.capabilities.importDomains ? `<section class="panel tool-panel"><h3>维护 DigitalPlat 手动清单</h3><form id="provider-import-form" class="tool-record-form"><label class="tool-field"><span>域名</span><input name="name" required placeholder="example.domain" value="${e(imported.name)}" ${disabled}></label><label class="tool-field"><span>到期日期</span><input name="expiresAt" type="date" value="${e(imported.expiresAt)}" ${disabled}></label><label class="tool-field tool-wide"><span>当前名称服务器（逗号或换行分隔，可留空）</span><textarea name="nameServers" rows="2" ${disabled}>${e(imported.nameServers)}</textarea></label><button class="primary-button" type="submit" ${disabled}>保存到清单</button></form><p class="tool-small">同名域名会更新清单中的到期时间与名称服务器。</p></section>` : ""}
    ${account ? recordsPanel(model, account) : ""}
  </section>`);
}
