import { icon } from "../icons.js";
import { state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { renderShell } from "./shell-view.js";

export function renderAboutView() {
  const about = state.about;
  const current = about.current || {};
  const update = about.update || {};
  const updateMessage = update.updateAvailable
    ? `发现新版本 ${escapeHtml(update.latestVersion || "")}`
    : update.latestVersion
      ? update.versionRelation === "ahead"
        ? `当前版本高于上游版本（${escapeHtml(update.latestVersion)}）`
        : `当前已是最新版本（${escapeHtml(update.latestVersion)}）`
      : "尚未检查最新版本";
  const currentVersion = current.version || (about.loading ? "读取中…" : about.error ? "读取失败" : "—");

  renderShell(`
    <section class="content about-content">
      <section class="panel about-hero-panel">
        <div>
          <span class="feature-badge">ABOUT</span>
          <h2>关于与更新</h2>
          <p>查看当前两仪版本，检查 GitHub 上的最新版本，并复制升级命令。</p>
        </div>
        <span class="feature-hero-icon">${icon("settings")}</span>
      </section>

      <section class="panel about-panel">
        <div class="about-toolbar">
          <div>
            <h3>版本信息</h3>
            <p>页面只检查版本并提供命令，不会直接修改服务器文件或重启服务。</p>
          </div>
          <button class="primary-button" id="about-check-update" type="button" ${about.loading || about.checking ? "disabled" : ""}>
            ${icon("refresh")} ${about.checking ? "检查中…" : "检查更新"}
          </button>
        </div>
        ${about.error ? `<div class="notice error-notice">${escapeHtml(about.error)}</div>` : ""}
        ${about.notice ? `<div class="notice">${escapeHtml(about.notice)}</div>` : ""}
        <div class="about-version-grid">
          <div><span>当前版本</span><strong>${escapeHtml(currentVersion)}</strong></div>
          <div><span>上游版本</span><strong>${updateMessage}</strong></div>
        </div>
      </section>

      <section class="panel about-panel">
        <div class="about-toolbar">
          <div>
            <h3>升级命令</h3>
            <p>请在服务器的 Bash 终端运行此命令。它适用于默认安装向导部署：先核对干净的 main 分支和两仪仓库远端，再停止面板、备份数据库与密钥，最后构建并启动。自定义 Compose、手动部署或主机密钥挂载请按 <a href="https://github.com/bobvhfhh/liangyi-network/blob/main/DEPLOYMENT.md#升级与回退" target="_blank" rel="noreferrer">DEPLOYMENT.md</a> 操作。</p>
          </div>
          <button class="ghost-button" id="about-copy-command" data-copy-about-command type="button" ${current.upgradeCommand ? "" : "disabled"}>
            ${icon("copy")} 复制命令
          </button>
        </div>
        ${!current.version && !about.loading && about.error ? '<button class="ghost-button" id="about-retry-load" data-about-retry type="button">重试读取版本</button>' : ""}
        <pre class="about-command" id="about-upgrade-command">${escapeHtml(current.upgradeCommand || "")}</pre>
        <a href="${escapeHtml(current.repository || "https://github.com/bobvhfhh/liangyi-network")}" target="_blank" rel="noreferrer">查看项目仓库</a>
      </section>
    </section>
  `);
}
