#!/usr/bin/env bash
set -euo pipefail
umask 077
project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$project_dir"
auto=false
worker_uid=$(id -u)
explicit_uid=false
[[ $worker_uid =~ ^[0-9]+$ ]] || exit 1
while (( $# )); do
  case "$1" in
    --auto) auto=true; shift ;;
    --uid) [[ ${2:-} =~ ^[0-9]+$ && $(id -u) == 0 ]] || exit 1; worker_uid=$2; explicit_uid=true; shift 2 ;;
    *) exit 1 ;;
  esac
done
unavailable() { if [[ $auto == true ]]; then exit 0; fi; printf '%s\n' "$1" >&2; exit 1; }
setup_failed() { printf '%s\n' '网页更新进程未能启用，面板仍可使用；请查看 systemd 日志后重新启用。' >&2; if [[ $auto == true ]]; then exit 0; fi; exit 1; }
[[ ${PANEL_SKIP_WEB_UPDATER_SETUP:-} != 1 ]] || unavailable '已配置跳过网页更新进程。'
[[ -f .env.install && -f src/services/update-job-store.js ]] || unavailable '网页更新仅支持已完成的安装向导部署。'
[[ -d /run/systemd/system ]] && command -v systemctl >/dev/null && command -v flock >/dev/null \
  || unavailable '网页更新需要运行 systemd 的 Linux 服务器和 flock。'
if [[ $(id -u) != 0 ]]; then
  command -v sudo >/dev/null && sudo -n true 2>/dev/null || unavailable '启用网页更新需要 sudo 权限：sudo bash scripts/enable-web-updates.sh'
  args=(--uid "$worker_uid")
  if [[ $auto == true ]]; then args+=(--auto); fi
  sudo -n bash "$project_dir/scripts/enable-web-updates.sh" "${args[@]}" || setup_failed
  exit 0
fi
# Follow the owner of the saved installation, including a manual sudo invocation.
# A sudo-installed configuration is root-owned; a normal installation stays user-owned.
if [[ $explicit_uid == false ]]; then
  worker_uid=$(stat -c '%u' .env.install) || setup_failed
  [[ $worker_uid =~ ^[0-9]+$ ]] || setup_failed
fi
if [[ $worker_uid != 0 ]]; then
  command -v runuser >/dev/null || unavailable '缺少 runuser，无法检查更新用户权限。'
  runuser -u "$(id -un "$worker_uid")" -- test -r "$project_dir/.env.install" && \
    runuser -u "$(id -un "$worker_uid")" -- test -r "$project_dir/.env.image" && \
    runuser -u "$(id -un "$worker_uid")" -- test -w "$project_dir" \
    || unavailable '更新用户无法读取安装配置或写入部署目录，请使用原安装用户启用。'
fi
[[ $project_dir != *[$'\n\r\\"$%']* ]] || unavailable '网页更新的安装目录不能包含换行、引号、反斜杠、美元符号或百分号。'
digest=$(printf '%s' "$project_dir" | sha256sum)
unit="liangyi-updater-${digest:0:16}.service"
escaped=${project_dir//\\/\\\\}; escaped=${escaped//\"/\\\"}; escaped=${escaped//%/%%}; escaped=${escaped//\$/\$\$}
temporary=$(mktemp)
trap 'rm -f "$temporary"' EXIT
cat > "$temporary" <<UNIT
[Unit]
Description=Liangyi panel updater
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$worker_uid
WorkingDirectory=$escaped
ExecStart=/usr/bin/env bash "$escaped/scripts/web-update-agent.sh"
Restart=always
RestartSec=5
UMask=0077

[Install]
WantedBy=multi-user.target
UNIT
install -m 0644 "$temporary" "/etc/systemd/system/$unit" || setup_failed
systemctl daemon-reload || setup_failed
systemd-analyze verify "/etc/systemd/system/$unit" || setup_failed
systemctl enable --now "$unit" || setup_failed
printf '网页更新进程已启用：%s\n' "$unit"
