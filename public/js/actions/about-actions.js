import { checkForUpdate, fetchAbout, fetchUpdateStatus, startPanelUpdate } from "../api.js";
import { state } from "../state.js";

export function createAboutActions({ renderApp }) {
  let pollTimer;
  let statusGeneration = 0;
  const active = (model) => state.mainSection === "about" && state.view === "domains" && state.about === model && state.connected;
  const running = (job) => ["queued", "running"].includes(job?.status);
  function updateNotice(model) {
    if (!model.update) return;
    model.notice = model.update.updateAvailable
      ? model.readinessUnknown ? "检测到更新，但暂时无法读取更新服务状态，请刷新状态后重试。"
        : model.updater?.available ? "检测到更新，可以点击“立即更新”。" : "检测到更新，请先启用服务器更新服务。"
      : model.update.versionRelation === "ahead" ? "当前版本高于上游版本。" : "当前已经是最新版本。";
  }
  function schedule(model) {
    clearTimeout(pollTimer);
    if (active(model)) {
      pollTimer = setTimeout(() => refreshUpdateStatus(), running(model.updater?.job) ? 3000 : 10000);
      pollTimer.unref?.();
    }
  }
  async function loadAbout() {
    if (state.mainSection !== "about" || state.view !== "domains" || state.about.loading || state.about.starting) return;
    const model = state.about, generation = ++statusGeneration;
    model.loading = true;
    model.error = "";
    renderApp();

    try {
      const current = await fetchAbout();
      if (model !== state.about || generation !== statusGeneration || model.starting) return;
      model.current = current;
      model.updater = current.updater;
      model.readinessUnknown = false;
      schedule(model);
    } catch (error) {
      state.about.error = error.message;
    } finally {
      state.about.loading = false;
      renderApp();
    }
  }

  async function checkForUpdateAction() {
    if (state.mainSection !== "about" || state.view !== "domains" || state.about.loading || state.about.checking || state.about.starting || running(state.about.updater?.job)) return;
    const model = state.about;
    model.checking = true;
    model.error = "";
    model.notice = "";
    model.update = null;
    renderApp();

    try {
      const update = await checkForUpdate();
      if (model !== state.about) return;
      model.update = update;
      const generation = ++statusGeneration;
      try {
        const updater = await fetchUpdateStatus();
        if (model !== state.about || generation !== statusGeneration || model.starting) return;
        model.updater = updater;
        model.readinessUnknown = false;
      } catch {
        if (model !== state.about || generation !== statusGeneration || model.starting) return;
        model.updater = { available: false, job: model.updater?.job || null };
        model.readinessUnknown = true;
      }
      updateNotice(model);
    } catch (error) {
      if (model === state.about) model.error = error.message;
    } finally {
      model.checking = false;
      if (model === state.about) { renderApp(); schedule(model); }
    }
  }

  async function startPanelUpdateAction() {
    const model = state.about;
    if (!active(model) || model.checking || model.loading || model.starting || running(model.updater?.job) || model.readinessUnknown || !model.update?.updateAvailable || !model.updater?.available) return;
    if (!window.confirm("立即更新两仪？系统会先备份数据库和密钥。更新时页面会短暂断开，完成后自动恢复。")) return;
    clearTimeout(pollTimer);
    statusGeneration++;
    model.starting = true; model.error = ""; model.notice = ""; renderApp();
    try {
      const job = await startPanelUpdate();
      if (!active(model)) return;
      model.updater = { ...model.updater, job };
      schedule(model);
    } catch (error) { if (active(model)) model.error = error.message; }
    finally { model.starting = false; if (active(model)) { renderApp(); schedule(model); } }
  }

  async function refreshUpdateStatus() {
    const model = state.about;
    if (!active(model) || model.polling || model.starting) return;
    if (model.loading || model.checking) { schedule(model); return; }
    const generation = ++statusGeneration;
    model.polling = true;
    try {
      const previous = model.updater?.job;
      const updater = await fetchUpdateStatus();
      if (!active(model) || generation !== statusGeneration || model.starting) return;
      model.updater = updater; model.reconnecting = false; model.readinessUnknown = false;
      if (running(previous) && !running(updater.job)) {
        if (updater.job?.status === "succeeded") { window.location.reload(); return; }
        const current = await fetchAbout();
        if (!active(model)) return;
        model.current = current; model.update = null;
      }
      if (!running(updater.job)) updateNotice(model);
    } catch {
      if (active(model) && generation === statusGeneration && !model.starting) {
        model.reconnecting = true; model.readinessUnknown = true;
        if (!running(model.updater?.job)) updateNotice(model);
      }
    }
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
