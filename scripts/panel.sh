#!/usr/bin/env bash
set -euo pipefail

project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$project_dir"
# shellcheck source=scripts/deployment-common.sh
source "$project_dir/scripts/deployment-common.sh"

usage() {
  printf '%s\n' '用法：bash scripts/panel.sh {start|stop|restart|status|logs|token|ca|apply}' \
    '  start/restart  启动并等待就绪；stop 停止；status 状态；logs 最近日志' \
    '  token          读取首次初始化口令' \
    '  ca             导出本地 HTTPS 公共 CA 证书到 artifacts/panel-local-ca.crt' \
    '  apply          重建代理服务并应用 Caddyfile 修改'
}

command=${1:-help}
[[ $# -le 1 ]] || { usage >&2; exit 1; }
case "$command" in help|--help|-h) usage; exit 0 ;; start|stop|restart|status|logs|token|ca|apply) ;; *) usage >&2; exit 1 ;; esac
if [[ $command == status || $command == logs || $command == stop ]]; then
  check_docker_engine
elif [[ $command == start || $command == restart || $command == apply ]]; then
  check_docker_startup
else
  check_docker
fi
set_install_owner
case "$command" in
  status|logs|stop)
    diagnostic_manager "$command"
    exit 0
    ;;
esac
load_install_config
prepare_compose
claim_install_owner
case "$command" in
  start)
    start_args=(-d --wait --wait-timeout 180)
    if [[ ${PANEL_INSTALL_LEGACY_ADOPTED:-false} == true ]]; then start_args+=(--force-recreate); fi
    compose up "${start_args[@]}"
    if [[ -f scripts/enable-web-updates.sh ]]; then bash scripts/enable-web-updates.sh --auto; fi
    ;;
  stop) compose stop ;;
  restart)
    if [[ ${PANEL_INSTALL_LEGACY_ADOPTED:-false} == true ]]; then
      compose up -d --force-recreate --wait --wait-timeout 180
    else
      compose restart
      compose up -d --wait --wait-timeout 180
    fi
    ;;
  apply)
    command -v curl >/dev/null 2>&1 || fail '应用代理配置需要 curl 来验证 HTTPS 入口。'
    compose up -d --no-deps --force-recreate --wait --wait-timeout 180 proxy
    if [[ $PANEL_INSTALL_MODE == local ]]; then
      prepare_artifacts
      ca_ready=false
      for attempt in {1..30}; do
        if compose exec -T proxy test -s /data/caddy/pki/authorities/local/root.crt; then ca_ready=true; break; fi
        sleep 1
      done
      [[ $ca_ready == true ]] || fail '代理已重建，但本地 CA 尚未生成；查看 bash scripts/panel.sh logs。'
      compose cp proxy:/data/caddy/pki/authorities/local/root.crt artifacts/panel-local-ca.crt
      wait_for_https_status "https://localhost:$PANEL_HTTPS_PORT/api/session/status" --cacert artifacts/panel-local-ca.crt \
        || fail '代理已重建，但本地 HTTPS 检查失败。'
      status=$HTTPS_STATUS
      [[ $status == 200 ]] || fail "代理已重建，但面板状态接口返回 $status。"
    else
      ready=false
      for attempt in {1..30}; do
        if status=$(curl --disable --noproxy '*' --silent --show-error --connect-timeout 3 --max-time 5 \
          --resolve "$PANEL_DOMAIN:443:127.0.0.1" --output /dev/null --write-out '%{http_code}' \
          "https://$PANEL_DOMAIN/api/session/status"); then ready=true; break; fi
        sleep 3
      done
      [[ $ready == true && ( $status == 200 || $status == 403 ) ]] \
        || fail "代理已重建，但域名 HTTPS 检查失败（HTTP ${status:-无响应}）。"
    fi
    printf '%s\n' '代理配置已应用，HTTPS 入口检查通过。'
    ;;
  token) show_token ;;
  ca)
    [[ $PANEL_INSTALL_MODE == local ]] || fail '公网模式使用公开信任的域名证书，无需导入本地 CA。'
    prepare_artifacts
    compose cp proxy:/data/caddy/pki/authorities/local/root.crt artifacts/panel-local-ca.crt
    printf '公共 CA 证书：%s/artifacts/panel-local-ca.crt\n' "$project_dir"
    ;;
esac
