import { icon } from "../icons.js";
import { state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { renderShell } from "./shell-view.js";

function currentSpeedForm() {
  return state.speedForm || {};
}

function speedDomainName(domain) {
  return domain.accessDomain || domain.domain || "";
}

function renderSpeedNotice() {
  if (!state.speedNotice) {
    return "";
  }

  return `<div class="speed-notice">${escapeHtml(state.speedNotice)}</div>`;
}

function renderSpeedConfigStep() {
  const form = currentSpeedForm();

  return `
    <form class="speed-card speed-config-card" id="speed-form">
      <header class="speed-config-heading"><h2>配置加速</h2><p>填入访问入口、源站和加速线路，下一步确认后再部署。</p></header>
      <div class="speed-form-stack">
        <fieldset class="speed-field-group"><legend>访问与源站</legend><div class="speed-fields-grid">
        <label class="speed-field" for="accessDomain">
          <span>访问域名</span>
          <input
            id="accessDomain"
            name="accessDomain"
            type="text"
            placeholder="www.example.com"
            value="${escapeHtml(form.accessDomain || "")}"
            autocomplete="off"
            required
          />
          <small>用户访问的域名，需属于当前 Cloudflare 账号。</small>
        </label>

        <label class="speed-field" for="targetDomain">
          <span>源站域名</span>
          <input
            id="targetDomain"
            name="targetDomain"
            type="text"
            placeholder="origin.example.com"
            value="${escapeHtml(form.targetDomain || "")}"
            autocomplete="off"
            required
          />
          <small>实际提供网站内容的主机名。</small>
        </label>
        </div></fieldset>
        <fieldset class="speed-field-group"><legend>加速线路</legend><div class="speed-fields-grid">
        <label class="speed-field" for="fallbackOrigin">
          <span>自有回退源</span>
          <input
            id="fallbackOrigin"
            name="fallbackOrigin"
            type="text"
            placeholder="fallback.example.com"
            value="${escapeHtml(form.fallbackOrigin || "")}"
            autocomplete="off"
            required
          />
          <small>同一 Zone 内已开启代理的主机名，将设为 SaaS 回退源。</small>
        </label>
        <label class="speed-field" for="optimizedDomain">
          <span>优选域名</span>
          <input
            id="optimizedDomain"
            name="optimizedDomain"
            type="text"
            placeholder="选择的优选主机名"
            value="${escapeHtml(form.optimizedDomain || "")}"
            autocomplete="off"
            required
          />
          <small>访问域名的 CNAME 将指向这里；该域名运营者控制后续解析。</small>
        </label>
        </div></fieldset>
        <footer class="speed-config-footer"><span>先核对配置，确认后才会修改 Cloudflare。</span><button class="speed-primary-button" type="submit">下一步：确认配置</button></footer>
      </div>
    </form>
  `;
}

function renderSummaryRows(form) {
  return `
    <div class="speed-summary-row">
      <span>访问域名：</span>
      <strong>${escapeHtml(form.accessDomain || "-")}</strong>
    </div>
    <div class="speed-summary-row">
      <span>源站域名：</span>
      <strong>${escapeHtml(form.targetDomain || "-")}</strong>
    </div>
    <div class="speed-summary-row">
      <span>自有回退源：</span>
      <strong>${escapeHtml(form.fallbackOrigin || "-")}</strong>
    </div>
    <div class="speed-summary-row">
      <span>优选域名：</span>
      <strong>${escapeHtml(form.optimizedDomain || "-")}</strong>
    </div>
    <div class="speed-summary-row">
      <span>Zone 配置：</span>
      <strong>SSL 严格模式、SaaS 回退源</strong>
    </div>
  `;
}

function renderSpeedDeployStep() {
  const form = currentSpeedForm();
  const progress = Math.max(0, Math.min(100, Number(state.speedProgress) || 0));

  return `
    <section class="speed-card speed-state-card speed-deploy-card">
      <h2 class="speed-section-title">确认加速配置</h2>
      <div class="speed-deploy-stack">
        <div class="speed-summary-box">
          <h3>配置摘要</h3>
          <div class="speed-summary-list">${renderSummaryRows(form)}</div>
          <p>部署会将整个 Zone 的 SSL 模式设为严格，并更新该 Zone 的 SaaS 回退源。</p>
        </div>

        <div class="speed-progress-box">
          <div class="speed-progress-heading">
            <h4>部署进度</h4>
            <span>${progress}%</span>
          </div>
          <progress class="speed-progress-track" value="${progress}" max="100" aria-label="部署进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}">${progress}%</progress>
        </div>

        <div class="speed-action-grid">
          <button class="speed-outline-button speed-grow-button" type="button" id="speed-back" ${state.speedDeploying ? "disabled" : ""}>
            返回
          </button>
          <button class="speed-gradient-button speed-grow-button" type="button" id="speed-start" ${state.speedDeploying ? "disabled" : ""}>
            ${state.speedDeploying ? `<span class="speed-spinner"></span>加速中...` : "开始加速"}
          </button>
        </div>
      </div>
    </section>
  `;
}

function renderSpeedCompleteStep() {
  const form = currentSpeedForm();
  const domain = state.speedAcceleratedDomains.find((item) => item.accessDomain === form.accessDomain);

  return `
    <section class="speed-card speed-complete-card">
      <div class="speed-success-icon">${icon("check")}</div>
      <h2>部署成功！</h2>
      <p>加速配置已提交，请核对 SaaS 主机状态与证书验证进度。</p>

      <div class="speed-success-summary">
        <div class="speed-success-row">
          <span>访问域名：</span>
          <a href="https://${escapeHtml(form.accessDomain || "")}" target="_blank" rel="noopener noreferrer">
            ${escapeHtml(form.accessDomain || "-")}
          </a>
        </div>
        <div class="speed-success-row">
          <span>SaaS 主机状态：</span>
          <strong>${escapeHtml(domain?.status || "待确认")}</strong>
        </div>
      </div>

      <button class="speed-gradient-button" type="button" id="speed-next">部署下一个加速</button>
    </section>
  `;
}

function renderSpeedStep() {
  if (state.speedStep === "deploy") {
    return renderSpeedDeployStep();
  }

  if (state.speedStep === "complete") {
    return renderSpeedCompleteStep();
  }

  return renderSpeedConfigStep();
}

function renderSpeedDomainsBody() {
  if (!state.sessionHasServerCredentials && !state.connected) {
    return `
      <div class="speed-domains-empty">
        <strong>请先配置 Cloudflare 账户信息</strong>
        <p>需要配置 Account ID 和 API Token 才能查看已加速的域名</p>
      </div>
    `;
  }

  if (!state.speedAcceleratedDomains.length) {
    return state.speedDomainsLoading
      ? `<div class="speed-domains-empty speed-domains-empty-simple"><span class="spinner"></span>正在同步 Cloudflare...</div>`
      : `<div class="speed-domains-empty speed-domains-empty-simple">暂无已加速的域名</div>`;
  }

  return `
    <div class="speed-domain-list">
      ${state.speedAcceleratedDomains
        .map((domain) => {
          const domainName = speedDomainName(domain);
          return `
            <div class="speed-domain-row">
              <div class="speed-domain-main">
                <div class="speed-domain-titleline">
                  <strong>${escapeHtml(domainName)}</strong>
                  <span>已加速</span>
                </div>
                <small>
                  源站 ${escapeHtml(domain.targetDomain || domain.originUrl || "-")} ·
                  优选 ${escapeHtml(domain.optimizedDomain || domain.targetDomain || "-")}
                  · 回退源 ${escapeHtml(domain.fallbackOrigin || "未知")}
                  ${domain.zoneName ? ` · Zone ${escapeHtml(domain.zoneName)}` : ""}
                </small>
              </div>
              <button
                class="speed-domain-delete"
                type="button"
                data-speed-domain-id="${escapeHtml(domain.id || domainName)}"
                aria-label="删除 ${escapeHtml(domainName)}"
                title="删除"
              >
                ${icon("trash")}
              </button>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderSpeedDomainsCard() {
  return `
    <article class="speed-domains-card">
      <div class="speed-domains-card-header">
        <div>
          <h3>
            <span>${icon("grid")}</span>
            已加速的域名
          </h3>
          <p>管理通过CDN加速的域名</p>
        </div>
        <button class="speed-outline-button speed-refresh-button" type="button" id="speed-refresh-domains">
          <span>${icon("refresh")}</span>
          刷新
        </button>
      </div>
      <div class="speed-domains-card-body">
        ${renderSpeedDomainsBody()}
        <div class="speed-domains-footer">
          <button class="speed-outline-button speed-close-domains" type="button" id="speed-close-domains-footer">关闭</button>
        </div>
      </div>
    </article>
  `;
}

function renderSpeedDeleteDialog() {
  if (!state.speedDomainDeleteId) {
    return "";
  }

  const domain = state.speedAcceleratedDomains.find(
    (item) => String(item.id || speedDomainName(item)) === String(state.speedDomainDeleteId)
  );
  const domainName = speedDomainName(domain || {});

  return `
    <div class="speed-dialog-backdrop speed-nested-dialog-backdrop" role="presentation">
      <section class="speed-dialog speed-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="speed-delete-title">
        <div class="speed-dialog-heading">
          <h2 id="speed-delete-title">确认删除</h2>
          <p>
            确定要删除加速域名 <strong>${escapeHtml(domainName || "-")}</strong> 吗？<br>
            此操作会删除该域名的 SaaS 自定义主机名，以及带面板加速标记的 DNS 记录。
          </p>
        </div>
        <div class="speed-delete-actions">
          <button class="speed-outline-button" type="button" id="speed-cancel-delete-domain">取消</button>
          <button class="speed-danger-button" type="button" id="speed-confirm-delete-domain">确认删除</button>
        </div>
      </section>
    </div>
  `;
}

function renderSpeedDomainsDialog() {
  if (!state.speedDomainsOpen) {
    return "";
  }

  return `
    <div class="speed-dialog-backdrop" role="presentation">
      <section class="speed-dialog speed-domains-dialog" role="dialog" aria-modal="true" aria-labelledby="speed-domains-title">
        <div class="speed-domains-modal-header">
          <h2 id="speed-domains-title">已加速的域名管理</h2>
          <button class="speed-dialog-close speed-close-domains" type="button" aria-label="关闭">
            ${icon("x")}
          </button>
        </div>
        ${renderSpeedDomainsCard()}
      </section>
      ${renderSpeedDeleteDialog()}
    </div>
  `;
}

function renderSpeedUsageGuide() {
  const items = [
    {
      title: "准备回退源",
      text:
        '在访问域名所属 Zone 创建回退源的 A、AAAA 或 CNAME 记录，并开启 Cloudflare 代理。',
    },
    {
      title: "填写四个主机名",
      text:
        '访问域名是对外入口，源站域名提供内容；回退源用于 SaaS，优选域名用于访问入口的 CNAME。',
    },
    {
      title: "确认并部署",
      text:
        '核对摘要后开始加速。部署会把整个 Zone 的 SSL 设为严格模式，并更新 SaaS 回退源。',
    },
  ];

  return `
    <section class="speed-guide-card" aria-labelledby="speed-guide-title">
      <h2 id="speed-guide-title">
        <span>${icon("shield")}</span>
        配置说明
      </h2>
      <div class="speed-guide-grid">
        ${items
          .map(
            (item, index) => `
              <article class="speed-guide-item">
                <h3>
                  <span>${index + 1}</span>
                  ${escapeHtml(item.title)}
                </h3>
                <p>${escapeHtml(item.text)}</p>
              </article>
            `
          )
          .join("")}
      </div>
      <details class="speed-examples"><summary>查看填写示例与缓存说明</summary><div class="speed-example-content"><p>例如：访问域名填 <code>www.example.com</code>，源站填 <code>origin.example.com</code>，回退源填 <code>fallback.example.com</code>；优选域名填写已选定的线路主机名。源站和回退源需先具备正确的 DNS 配置。</p><p>访问域名已有的 A、AAAA 或 CNAME 记录若发生冲突，请先核对再调整。缓存可在“域名管理”的缓存设置或页面规则中配置，登录、购物车等个性化页面应跳过缓存。</p></div></details>
    </section>
  `;
}

export function renderSpeedView() {
  renderShell(`
    <section class="content speed-content">
      <header class="speed-page-heading"><div><h2>一键加速</h2><p>配置域名入口与 SaaS 加速线路。</p></div><button class="speed-outline-button" type="button" id="speed-open-domains">${icon("grid")} 已加速域名</button></header>
      <div class="speed-layout">
      <div class="speed-shell">
        ${renderSpeedNotice()}
        ${renderSpeedStep()}
      </div>
      ${renderSpeedUsageGuide()}
      </div>
      ${renderSpeedDomainsDialog()}
    </section>
  `);
}
