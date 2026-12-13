import packageJson from "../../package.json" with { type: "json" };

const repository = "https://github.com/bobvhfhh/liangyi-network";
const packageUrl = `${repository.replace("github.com", "raw.githubusercontent.com")}/main/package.json`;
const upgradeCommand = [
  "set -eu",
  "umask 077",
  "unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES",
  "project_root=$(git rev-parse --show-toplevel)",
  "cd \"$project_root\"",
  "fail() { printf '错误：%s\\n' \"$1\" >&2; exit 1; }",
  "project_dir=$(pwd -P)",
  "digest=$(printf '%s' \"$project_dir\" | sha256sum) || fail '无法计算安装目录标识。'",
  "PANEL_INSTALL_OWNER=${digest%% *}",
  "[[ $PANEL_INSTALL_OWNER =~ ^[0-9a-f]{64}$ ]] || fail '安装目录标识格式错误。'",
  "export PANEL_INSTALL_OWNER",
  "[ -f .env.install ] && [ -s .env.image ] || fail '此命令适用于默认安装向导部署；请按 DEPLOYMENT.md 更新手动或自定义 Compose 部署。'",
  "branch=$(git branch --show-current)",
  "[ \"$branch\" = main ] || fail '请先切换到 main 分支再更新。'",
  "worktree_state=$(git status --porcelain=v1 --untracked-files=all)",
  "[ -z \"$worktree_state\" ] || fail '请先提交或保存本地改动，再运行升级。'",
  "[ ! -e compose.override.yaml ] && [ ! -e compose.override.yml ] || fail '检测到 compose.override.yaml 或 compose.override.yml，请按 DEPLOYMENT.md 手动升级。'",
  "[ -z \"${PANEL_SECRET_KEY:-}\" ] || fail '检测到内联 PANEL_SECRET_KEY，请按 DEPLOYMENT.md 手动升级。'",
  "install_mode=$(sed -n 's/^PANEL_INSTALL_MODE=//p' .env.install)",
  "case \"$install_mode\" in local|public) ;; *) fail '安装模式无效，请检查 .env.install。' ;; esac",
  "[ -f .env.image ] && [ ! -L .env.image ] || fail '本地镜像配置必须是普通文件。'",
  "pin=$(cat .env.image)",
  "[[ $pin =~ ^PANEL_IMAGE=(sha256:[0-9a-f]{64})$ ]] || fail '镜像配置须包含一个完整的 SHA-256 镜像 ID。'",
  "PANEL_IMAGE=${BASH_REMATCH[1]}",
  "export PANEL_IMAGE",
  "docker image inspect \"$PANEL_IMAGE\" >/dev/null 2>&1 || fail '当前固定镜像不可用，升级已停止。'",
  "compose_args=(--project-directory \"$PWD\" -p cloudflare-panel-hardened --env-file \"$PWD/.env.image\" --env-file \"$PWD/.env.install\" -f \"$PWD/compose.yaml\")",
  "if [ \"$install_mode\" = public ]; then compose_args+=(-f \"$PWD/compose.https.yaml\"); fi",
  "origin_remote=''",
  "publication_remote=''",
  "other_repo_remote=''",
  "for remote in $(git remote); do",
  "  remote_url=$(git remote get-url \"$remote\") || fail '无法读取 Git 远端地址。'",
  "  normalized_url=${remote_url%/}; normalized_url=${normalized_url%.git}",
  "  case \"$normalized_url\" in",
  "    https://github.com/bobvhfhh/liangyi-network|git@github.com:bobvhfhh/liangyi-network|ssh://git@github.com/bobvhfhh/liangyi-network)",
  "      case \"$remote\" in",
  "        origin) origin_remote=$remote ;;",
  "        publication) publication_remote=$remote ;;",
  "        *) [ -n \"$other_repo_remote\" ] || other_repo_remote=$remote ;;",
  "      esac",
  "      ;;",
  "  esac",
  "done",
  "repo_remote=${origin_remote:-${publication_remote:-$other_repo_remote}}",
  "[ -n \"$repo_remote\" ] || fail '找不到指向 bobvhfhh/liangyi-network 的 Git 远端。'",
  "git fetch --quiet \"$repo_remote\" main || fail '无法获取两仪 main，请检查网络和仓库权限。'",
  "target_revision=$(git rev-parse --verify 'FETCH_HEAD^{commit}') || fail '无法识别两仪 main 的提交。'",
  "git merge-base --is-ancestor HEAD \"$target_revision\" || fail '当前 main 不能快进到上游提交，请先检查本地提交。'",
  "docker compose \"${compose_args[@]}\" run --rm --no-deps --entrypoint /bin/sh panel -c 'test -z \"${PANEL_SECRET_KEY:-}\"' || fail '检测到内联 PANEL_SECRET_KEY 或无法检查 Compose 环境，请按 DEPLOYMENT.md 手动升级。'",
  "backup_dir=\"backups/$(date -u +%Y%m%d-%H%M%SZ)\"",
  "[ ! -L backups ] || fail 'backups 不能是符号链接。'",
  "[ ! -e \"$backup_dir\" ] || fail '当前时间的备份目录已存在，请稍后重试。'",
  "(umask 077 && mkdir -p -m 700 \"$backup_dir\")",
  "cp .env.image .env.image.previous",
  "cp .env.image \"$backup_dir/.env.image\"",
  "cp .env.install \"$backup_dir/.env.install\"",
  "chmod 600 .env.image.previous \"$backup_dir/.env.image\" \"$backup_dir/.env.install\"",
  "bash scripts/panel.sh stop",
  "backup_uid=$(id -u)",
  "backup_gid=$(id -g)",
  "docker compose \"${compose_args[@]}\" run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --cap-add CHOWN --cap-add FOWNER --entrypoint /bin/sh -e BACKUP_UID=\"$backup_uid\" -e BACKUP_GID=\"$backup_gid\" -v \"$PWD/$backup_dir:/backup\" panel -c 'set -eu; data_dir=${DATA_DIR:-/data}; db_path=${SQLITE_PATH:-$data_dir/panel.sqlite}; key_path=${PANEL_SECRET_KEY_FILE:-${SECRET_KEY_PATH:-$data_dir/secret.key}}; test -s \"$db_path\"; test -s \"$key_path\"; mkdir -p /backup/data /backup/key; if [ -d \"$data_dir\" ]; then cp -a \"$data_dir\"/. /backup/data/; fi; cp -L \"$db_path\" /backup/data/panel.sqlite; for suffix in -wal -shm; do if [ -e \"$db_path$suffix\" ]; then cp -L \"$db_path$suffix\" \"/backup/data/panel.sqlite$suffix\"; fi; done; cp -L \"$key_path\" /backup/key/secret.key; test -s /backup/data/panel.sqlite; test -s /backup/key/secret.key; chown -R \"$BACKUP_UID:$BACKUP_GID\" /backup/data /backup/key; chmod -R go-rwx /backup/data /backup/key'",
  "git merge --ff-only \"$target_revision\"",
  "sh scripts/build-hardened.sh",
  "unset PANEL_IMAGE",
  "bash scripts/panel.sh start",
  "bash scripts/panel.sh apply",
].join("\n");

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
