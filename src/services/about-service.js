import packageJson from "../../package.json" with { type: "json" };
import { HttpError } from "../lib/http-error.js";

const repository = "https://github.com/bobvhfhh/liangyi-network";
const packageUrl = `${repository.replace("github.com", "raw.githubusercontent.com")}/main/package.json`;
const upgradeCommand = "bash scripts/upgrade.sh";

function parseVersion(value) {
  const match = String(value || "").trim().match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) {
    return null;
  }

  return {
    core: match.slice(1, 4).map(Number),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) {
    return 0;
  }

  for (let index = 0; index < a.core.length; index += 1) {
    if (a.core[index] !== b.core[index]) {
      return a.core[index] > b.core[index] ? 1 : -1;
    }
  }

  if (!a.prerelease.length && b.prerelease.length) return 1;
  if (a.prerelease.length && !b.prerelease.length) return -1;
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index += 1) {
    const leftPart = a.prerelease[index];
    const rightPart = b.prerelease[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    const leftNumber = /^\d+$/.test(leftPart) ? Number(leftPart) : null;
    const rightNumber = /^\d+$/.test(rightPart) ? Number(rightPart) : null;
    if (leftNumber !== null && rightNumber !== null) return leftNumber > rightNumber ? 1 : -1;
    if (leftNumber !== null) return -1;
    if (rightNumber !== null) return 1;
    return leftPart > rightPart ? 1 : -1;
  }

  return 0;
}

export class AboutService {
  constructor({ currentVersion = packageJson.version, currentRevision = process.env.PANEL_BUILD_REVISION || "", fetchImpl = globalThis.fetch, timeoutMs = 5000, updateJobs = null } = {}) {
    this.currentVersion = String(currentVersion);
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.updateJobs = updateJobs;
    this.currentRevision = /^[0-9a-f]{40}$/.test(currentRevision) ? currentRevision : "";
  }

  getVersion() {
    return {
      version: this.currentVersion,
      repository,
      upgradeCommand,
      updater: this.getUpdateStatus(),
      revision: this.currentRevision,
    };
  }

  getUpdateStatus() { return this.updateJobs?.getStatus() || { available: false, job: null }; }

  async startUpdate() {
    if (!this.updateJobs || !this.getUpdateStatus().available) throw new HttpError(503, "服务器更新进程尚未启用或暂时离线");
    let update;
    try { update = await this.checkForUpdate(); }
    catch { throw new HttpError(502, "暂时无法检查更新"); }
    if (!update.updateAvailable) throw new HttpError(409, "当前版本没有可用更新");
    return this.updateJobs.enqueue();
  }

  async checkForUpdate() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(packageUrl, {
        headers: { Accept: "application/json", "Cache-Control": "no-cache" },
        redirect: "error",
        signal: controller.signal,
      });
      if (!response?.ok) {
        throw new Error("upstream version check failed");
      }

      const payload = await response.json();
      const latestVersion = String(payload?.version || "").trim();
      if (!parseVersion(latestVersion)) {
        throw new Error("invalid upstream version");
      }

      const comparison = compareVersions(this.currentVersion, latestVersion);
      let sourceUpdate = false;
      if (comparison === 0 && this.currentRevision) {
        const comparisonResponse = await this.fetchImpl(`https://api.github.com/repos/bobvhfhh/liangyi-network/compare/${this.currentRevision}...main`, {
          headers: { Accept: "application/vnd.github+json", "Cache-Control": "no-cache" }, redirect: "error", signal: controller.signal,
        });
        if (!comparisonResponse?.ok) throw new Error("commit comparison failed");
        const detail = await comparisonResponse.json();
        if (!["ahead", "identical", "behind"].includes(detail.status) || !Number.isSafeInteger(detail.ahead_by) || !Number.isSafeInteger(detail.behind_by) || detail.ahead_by < 0 || detail.behind_by < 0) throw new Error("invalid commit comparison");
        if ((detail.status === "identical" && (detail.ahead_by !== 0 || detail.behind_by !== 0)) || (detail.status === "ahead" && (detail.ahead_by === 0 || detail.behind_by !== 0)) || (detail.status === "behind" && (detail.ahead_by !== 0 || detail.behind_by === 0))) throw new Error("inconsistent commit comparison");
        sourceUpdate = detail.status === "ahead" && detail.ahead_by > 0 && detail.behind_by === 0;
      }
      return {
        currentVersion: this.currentVersion,
        latestVersion,
        updateAvailable: comparison < 0 || sourceUpdate,
        ...(sourceUpdate ? { updateReason: "source" } : {}),
        versionRelation: comparison > 0 ? "ahead" : comparison < 0 ? "behind" : "equal",
        source: packageUrl,
      };
    } catch (_error) {
      throw new Error("暂时无法检查更新");
    } finally {
      clearTimeout(timeout);
    }
  }
}

export { compareVersions, packageUrl, repository, upgradeCommand };
