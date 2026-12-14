import packageJson from "../../package.json" with { type: "json" };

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
  constructor({ currentVersion = packageJson.version, fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
    this.currentVersion = String(currentVersion);
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  getVersion() {
    return {
      version: this.currentVersion,
      repository,
      upgradeCommand,
    };
  }

  async checkForUpdate() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(packageUrl, {
        headers: { Accept: "application/json" },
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
      return {
        currentVersion: this.currentVersion,
        latestVersion,
        updateAvailable: comparison < 0,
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
