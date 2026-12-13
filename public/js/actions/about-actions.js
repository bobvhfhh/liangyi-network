import { checkForUpdate, fetchAbout } from "../api.js";
import { state } from "../state.js";

export function createAboutActions({ renderApp }) {
  async function loadAbout() {
    if (state.mainSection !== "about" || state.view !== "domains" || state.about.loading) return;
    state.about.loading = true;
    state.about.error = "";
    renderApp();

    try {
      state.about.current = await fetchAbout();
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
    renderApp();

    try {
      state.about.update = await checkForUpdate();
      state.about.notice = state.about.update.updateAvailable
        ? "检测到新版本，请按下方命令升级。"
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
    copyUpgradeCommand,
    loadAbout,
  };
}
