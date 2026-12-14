import { checkForUpdate, fetchAbout, fetchUpdateStatus, startPanelUpdate } from "../api.js";
import { state } from "../state.js";

export function createAboutActions({ renderApp }) {
  let pollTimer;
  const active = (model) => state.mainSection === "about" && state.view === "domains" && state.about === model && state.connected;
  const running = (job) => ["queued", "running"].includes(job?.status);
  function schedule(model) {
    clearTimeout(pollTimer);
    if (active(model) && running(model.updater?.job)) {
      pollTimer = setTimeout(() => refreshUpdateStatus(), 3000);
      pollTimer.unref?.();
    }
  }
  async function loadAbout() {
    if (state.mainSection !== "about" || state.view !== "domains" || state.about.loading) return;
    state.about.loading = true;
    state.about.error = "";
    renderApp();

    try {
      state.about.current = await fetchAbout();
      state.about.updater = state.about.current.updater;
      schedule(state.about);
    } catch (error) {
      state.about.error = error.message;
    } finally {
      state.about.loading = false;
      renderApp();
    }
  }

  async function checkForUpdateAction() {
    if (state.mainSection !== "about" || state.view !== "domains" || state.about.loading || state.about.checking) return;
    state.about.checking = true;
    state.about.error = "";
    state.about.notice = "";
    state.about.update = null;
    renderApp();

    try {
      state.about.update = await checkForUpdate();
      state.about.notice = state.about.update.updateAvailable
        ? "检测到更新，可以点击“立即更新”。"
        : state.about.update.versionRelation === "ahead"
          ? "当前版本高于上游版本。"
          : "当前已经是最新版本。";
    } catch (error) {
      state.about.error = error.message;
    } finally {
      state.about.checking = false;
      renderApp();
    }
  }

  async function startPanelUpdateAction() {
    const model = state.about;
    if (!active(model) || model.starting || running(model.updater?.job) || !model.update?.updateAvailable || !model.updater?.available) return;
    if (!window.confirm("立即更新两仪？系统会先备份数据库和密钥。更新时页面会短暂断开，完成后自动恢复。")) return;
    model.starting = true; model.error = ""; model.notice = ""; renderApp();
    try {
      const job = await startPanelUpdate();
      if (!active(model)) return;
      model.updater = { ...model.updater, job };
      schedule(model);
    } catch (error) { if (active(model)) model.error = error.message; }
    finally { model.starting = false; if (active(model)) renderApp(); }
  }

  async function refreshUpdateStatus() {
    const model = state.about;
    if (!active(model) || model.polling) return;
    model.polling = true;
    try {
      const previous = model.updater?.job;
      const updater = await fetchUpdateStatus();
      if (!active(model)) return;
      model.updater = updater; model.reconnecting = false;
      if (running(previous) && !running(updater.job)) {
        if (updater.job?.status === "succeeded") { window.location.reload(); return; }
        const current = await fetchAbout();
        if (!active(model)) return;
        model.current = current; model.update = null;
      }
    } catch { if (active(model)) model.reconnecting = true; }
    finally {
      model.polling = false;
      if (active(model)) { renderApp(); schedule(model); }
    }
  }

  async function copyUpgradeCommand(event, value) {
    event?.stopPropagation?.();
    if (!value) return;

    try {
      await navigator.clipboard.writeText(value);
      state.about.error = "";
      state.about.notice = "升级命令已复制。";
    } catch {
      state.about.error = "浏览器未允许复制，请手动选择命令。";
      state.about.notice = "";
    }
    renderApp();
  }

  return {
    checkForUpdate: checkForUpdateAction,
    startPanelUpdate: startPanelUpdateAction,
    refreshUpdateStatus,
    copyUpgradeCommand,
    loadAbout,
  };
}
