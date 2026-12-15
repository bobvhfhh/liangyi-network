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
unavailable() { printf '%s\n' "$1" >&2; if [[ $auto == true ]]; then exit 0; fi; exit 1; }
setup_failed() {
  if [[ -n ${unit:-} && ${already_running:-false} == true ]]; then
    printf '%s\n' '网页更新服务已运行但尚未就绪。先确认没有正在进行的更新，再重启后台服务：' >&2
    printf '  sudo systemctl restart %s\n  sudo journalctl --no-pager -u %s -n 40\n' "$unit" "$unit" >&2
    printf '%s\n' '若面板已停止，请先在原安装目录运行 bash scripts/panel.sh start。' >&2
  else
    printf '%s\n' '网页更新服务尚未就绪，面板仍可使用。请在原安装目录执行：sudo bash scripts/enable-web-updates.sh' >&2
  fi
  if [[ -n ${unit:-} ]]; then systemctl status --no-pager --lines=12 "$unit" >&2 || :; fi
  if [[ $auto == true ]]; then exit 0; fi; exit 1
}
if [[ ${PANEL_SKIP_WEB_UPDATER_SETUP:-} == 1 ]]; then exit 0; fi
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
already_running=false
if systemctl is-active --quiet "$unit"; then already_running=true; fi
systemctl enable --now "$unit" || setup_failed
# During a web update this unit is waiting for panel.sh to return; do not wait
# for its next idle heartbeat from inside that same process.
if [[ $auto == true && $already_running == true ]]; then exit 0; fi
for attempt in {1..20}; do
  if systemctl is-active --quiet "$unit" && bash scripts/web-update-ready.sh >/dev/null 2>&1; then
    printf '网页更新服务已就绪：%s\n' "$unit"
    exit 0
  fi
  sleep 1
done
setup_failed
