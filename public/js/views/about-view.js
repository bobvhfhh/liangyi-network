import { icon } from "../icons.js";
import { state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { renderShell } from "./shell-view.js";
import { formatReleaseVersion } from "../version-format.js";

export function renderAboutView() {
  const about = state.about;
  const current = about.current || {};
  const update = about.update || {};
  const updateMessage = update.updateAvailable
    ? update.updateReason === "source" ? "发现代码更新（版本号相同）" : `发现新版本 ${escapeHtml(formatReleaseVersion(update.latestVersion || ""))}`
    : update.latestVersion
      ? update.versionRelation === "ahead"
        ? `当前版本高于上游版本（${escapeHtml(formatReleaseVersion(update.latestVersion))}）`
        : `当前已是最新版本（${escapeHtml(formatReleaseVersion(update.latestVersion))}）`
      : "尚未检查最新版本";
  const currentVersion = formatReleaseVersion(current.version) || (about.loading ? "读取中…" : about.error ? "读取失败" : "—");
  const updater = about.updater || current.updater || {};
  const job = updater.job;
  const running = ["queued", "running"].includes(job?.status);
  const updateButtonLabel = about.starting || running ? "更新中…"
    : about.readinessUnknown ? "更新服务状态未知"
    : !updater.available ? "需要启用更新服务"
    : !update.latestVersion ? "先检查更新"
    : !update.updateAvailable ? "已是最新版本" : "立即更新";
  const stages = { queued: "更新任务已提交，等待服务器执行…", checking: "正在检查更新条件…", backing_up: "正在备份数据库和密钥…", building: "正在构建新版本…", restarting: "正在启动新版本并检查服务…", rolling_back: "更新未完成，正在恢复原版本和数据…", succeeded: "更新完成，服务已恢复。", rolled_back: "更新未完成，已恢复原版本、数据库和密钥。", failed: "更新中断，请查看服务器更新日志后重试。" };

  renderShell(`
    <section class="content about-content">
      <section class="panel about-hero-panel">
        <div>
          <span class="feature-badge">ABOUT</span>
          <h2>关于与更新</h2>
          <p>查看当前版本，检查更新，并在这里完成升级。</p>
        </div>
        <span class="feature-hero-icon">${icon("settings")}</span>
      </section>

      <section class="panel about-panel">
        <div class="about-toolbar">
          <div>
            <h3>版本信息</h3>
            <p>查看已安装的版本，检查是否有新版本可用。</p>
          </div>
          <button class="primary-button" id="about-check-update" type="button" ${about.loading || about.checking || about.starting || running ? "disabled" : ""}>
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
            <h3>在线更新</h3>
            <p>更新前自动备份数据库和密钥。服务重启时页面会短暂断开，完成后自动重新加载。</p>
          </div>
          <button class="primary-button" id="about-start-update" type="button" ${about.loading || about.checking || about.starting || running || about.readinessUnknown || !updater.available || !update.updateAvailable ? "disabled" : ""}>
            ${icon("refresh")} ${updateButtonLabel}
          </button>
        </div>
        ${!current.version && !about.loading && about.error ? '<button class="ghost-button" id="about-retry-load" data-about-retry type="button">重试读取版本</button>' : ""}
        ${job ? `<div class="notice about-update-progress" role="status">${escapeHtml(about.reconnecting && running ? "服务正在重启，正在重新连接…" : stages[job.stage] || "正在读取更新状态…")}</div>` : ""}
        ${about.readinessUnknown && !running ? '<p role="status">暂时无法读取更新服务状态，正在重试。也可点击“刷新更新状态”。</p>' : ""}
        ${!updater.available && !about.readinessUnknown && !running && !about.loading ? `<div class="about-updater-setup"><p>服务器更新服务尚未就绪。在服务器原安装目录执行一次：</p><pre class="about-command"><code>sudo bash scripts/enable-web-updates.sh</code></pre><p>执行后此页会自动刷新状态。若启用失败，命令会输出原因；自定义部署见 <a href="https://github.com/bobvhfhh/liangyi-network/blob/main/DEPLOYMENT.md#网页更新" target="_blank" rel="noreferrer">部署说明</a>。</p></div>` : ""}
        ${!running && !update.latestVersion && updater.available ? "<p>先点击“检查更新”，发现新版本后即可开始。</p>" : ""}
        <button class="ghost-button" id="about-refresh-status" type="button" ${about.polling ? "disabled" : ""}>刷新更新状态</button>
        <a href="${escapeHtml(current.repository || "https://github.com/bobvhfhh/liangyi-network")}" target="_blank" rel="noreferrer">查看项目仓库</a>
      </section>
    </section>
  `);
}
