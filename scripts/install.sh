#!/usr/bin/env bash
set -euo pipefail
umask 077

project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$project_dir"
# shellcheck source=scripts/deployment-common.sh
source "$project_dir/scripts/deployment-common.sh"

usage() {
  cat <<'TEXT'
两仪安装向导
  bash scripts/install.sh                         按提示安装；中断后用同一命令继续
  bash scripts/install.sh --local [--port 8443]     本地 HTTPS / SSH 隧道
  bash scripts/install.sh --public --domain panel.example.com --allow '你的公网IP'

公网域名须以 DNS-only 解析到本服务器，80/443 端口可用。
--allow 可填写 IPv4、IPv6 或 CIDR；多个地址用空格分隔并整体加引号。
需要 Git、curl、Docker Engine >= 28.0.0 稳定版和 Docker Compose >= 2.24.4。
TEXT
}

mode= domain= allowed= port=8443 options=false
while (( $# )); do
  options=true
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --local|--public)
      [[ -z $mode ]] || fail '只能选择一种安装模式。'
      mode=${1#--}; shift ;;
    --domain|--allow|--port)
      (( $# >= 2 )) || fail "缺少 $1 参数。"
      case "$1" in --domain) domain=$2 ;; --allow) allowed=$2 ;; --port) port=$2 ;; esac
      shift 2 ;;
    *) fail "未知参数：$1；使用 --help 查看用法。" ;;
  esac
done
for tool in git curl sha256sum; do command -v "$tool" >/dev/null 2>&1 || fail "缺少 $tool，请先安装，见 DEPLOYMENT.md 的安装前准备。"; done
check_docker_startup
export GIT_NO_REPLACE_OBJECTS=1
revision=$(git rev-parse --verify HEAD^{commit}) || fail '请使用 README 中的 git clone 命令获取项目。'
[[ $(git rev-parse --show-toplevel) == "$project_dir" ]] || fail '请在完整的项目 checkout 中安装。'
changes=$(git status --porcelain=v1 --untracked-files=all -- Dockerfile .dockerignore package.json src public scripts compose.yaml compose.https.yaml deploy)
[[ -z $changes ]] || fail '安装文件存在未提交改动，请先提交需要的修改，或在新目录获取干净版本。'
mkdir .install.lock 2>/dev/null || fail '另一个安装向导正在运行；若上次异常退出，确认无安装进程后删除 .install.lock 再试。'
config_tmp=
trap 'if [[ -n $config_tmp ]]; then rm -f -- "$config_tmp"; fi; rmdir .install.lock' EXIT
trap 'exit 1' HUP INT TERM

if [[ -e .env.install || -L .env.install ]]; then
  [[ $options == false ]] || fail '已有安装配置。直接运行 bash scripts/install.sh 可继续安装；更换入口见 DEPLOYMENT.md。'
  load_install_config
  [[ $revision == "$PANEL_INSTALL_REVISION" ]] || fail '代码提交已改变，请按 DEPLOYMENT.md 的升级步骤保留数据并更新。'
  printf '%s\n' '继续使用已保存的安装配置。'
else
  [[ ! -e .env.image && ! -L .env.image ]] || fail '检测到已有手动部署的镜像配置，请按 DEPLOYMENT.md 管理或迁移已有部署。'
  if [[ -z $mode ]]; then
    [[ -t 0 ]] || fail '非交互安装请加 --local，或 --public --domain 域名 --allow 公网IP。'
    printf '%s\n' '请选择访问方式：' '  1) 有域名：自动 HTTPS 证书 + 访问 IP 白名单（适合 VPS）' '  2) 没有域名：本地 HTTPS / SSH 隧道（默认）'
    read -r -p '输入 1 或 2 [2]：' choice
    case "${choice:-2}" in 1) mode=public ;; 2) mode=local ;; *) fail '请选择 1 或 2。' ;; esac
    if [[ $mode == public ]]; then
      read -r -p '管理域名（例如 panel.example.com）：' domain
      read -r -p '允许访问的电脑公网 IP / CIDR（多个用空格分隔）：' allowed
    fi
  fi
  [[ $mode == public || ( -z $domain && -z $allowed ) ]] || fail '--domain 和 --allow 只能用于 --public 模式。'
  config_tmp=$(mktemp "$project_dir/.env.install.XXXXXX")
  printf 'PANEL_INSTALL_MODE=%s\nPANEL_HTTPS_PORT=%s\nPANEL_DOMAIN=%s\nPANEL_ALLOWED_CIDRS=%s\nPANEL_INSTALL_REVISION=%s\n' \
    "$mode" "$port" "$domain" "$allowed" "$revision" > "$config_tmp"
  # Validate before accepting the configuration or building/starting containers.
  mv "$config_tmp" .env.install
  config_tmp=
  if ! (load_install_config); then rm -f .env.install; exit 1; fi
  load_install_config
fi

claim_install_owner

printf '%s\n' '[1/3] 构建固定提交的镜像（首次需下载基础镜像）……'
if [[ ! -e .env.image && ! -L .env.image ]]; then sh scripts/build-hardened.sh; fi
prepare_compose
if ! docker image inspect --format '{{.Id}}' "$PANEL_IMAGE" >/dev/null 2>&1; then
  printf '%s\n' '本地固定镜像已清理，正在从当前已核验提交重新构建……'
  sh scripts/build-hardened.sh --allow-missing-previous-image
  prepare_compose
fi
image_revision=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$PANEL_IMAGE")
[[ $image_revision == "$PANEL_INSTALL_REVISION" ]] || fail '本地镜像与安装提交不一致，请按部署文档检查 .env.image。'
compose config -q
printf '%s\n' '[2/3] 启动服务，等待健康检查……'
up_args=(-d --wait --wait-timeout 180)
if [[ ${PANEL_INSTALL_LEGACY_ADOPTED:-false} == true ]]; then up_args+=(--force-recreate); fi
if ! compose up "${up_args[@]}"; then
  printf '%s\n' '启动未完成，配置与数据已保留。查看日志：bash scripts/panel.sh logs' \
    '处理原因后继续：bash scripts/install.sh' >&2
  exit 1
fi
printf '%s\n' '[3/3] 检查 HTTPS 入口……'
if [[ $PANEL_INSTALL_MODE == local ]]; then
  prepare_artifacts
  ca_ready=false
  for attempt in {1..30}; do
    if compose exec -T proxy test -s /data/caddy/pki/authorities/local/root.crt; then ca_ready=true; break; fi
    sleep 1
  done
  [[ $ca_ready == true ]] || fail '本地 CA 证书尚未生成。用 bash scripts/panel.sh logs 查看原因，再运行 bash scripts/install.sh 继续。'
  compose cp proxy:/data/caddy/pki/authorities/local/root.crt artifacts/panel-local-ca.crt
  address="https://localhost:$PANEL_HTTPS_PORT"
  wait_for_https_status "$address/api/session/status" --cacert artifacts/panel-local-ca.crt \
    || fail '本地 HTTPS 检查失败。用 bash scripts/panel.sh logs 查看原因，再运行 bash scripts/install.sh 继续。'
  http_status=$HTTPS_STATUS
  [[ $http_status == 200 ]] || fail "本地 HTTPS 返回 $http_status，请用 bash scripts/panel.sh logs 查看原因。"
else
  address="https://$PANEL_DOMAIN"
  # The loopback probe may receive 403 from the allowlist; TLS must still verify.
  https_ready=false
  for attempt in {1..30}; do
    if http_status=$(curl --disable --noproxy '*' --silent --show-error --connect-timeout 3 --max-time 5 \
      --resolve "$PANEL_DOMAIN:443:127.0.0.1" --output /dev/null --write-out '%{http_code}' "$address/api/session/status"); then
      https_ready=true; break
    fi
    sleep 3
  done
  [[ $https_ready == true ]] || fail '域名 HTTPS 检查失败。确认 DNS-only 解析及 80/443 端口，查看日志后运行 bash scripts/install.sh 继续。'
  [[ $http_status == 200 || $http_status == 403 ]] || fail "域名 HTTPS 返回 $http_status，请用 bash scripts/panel.sh logs 查看原因。"
fi
setup_token=$(show_token) || fail '初始化口令读取失败。用 bash scripts/panel.sh logs 查看原因，再运行 bash scripts/install.sh 继续。'
printf '\n服务已就绪。\n访问地址：%s\n安装目录：%s\n\n首次初始化口令：\n' "$address" "$project_dir"
printf '%s\n' "$setup_token"
if [[ $PANEL_INSTALL_MODE == public && $http_status == 403 ]]; then
  printf '\nHTTPS 证书已验证，本机探测被 IP 白名单拒绝；请从允许的电脑公网 IP 打开面板。\n'
fi
if [[ $PANEL_INSTALL_MODE == local ]]; then
  printf '\n本地 CA 证书：%s/artifacts/panel-local-ca.crt\n' "$project_dir"
  printf '%s\n' '将这个公共证书导入访问电脑的受信任根证书，然后打开上面的 HTTPS 地址。' \
    '如果装在 VPS 上，在你自己的电脑建立 SSH 隧道（替换 SSH 用户和服务器地址）：'
  printf '  ssh -N -L %s:127.0.0.1:%s SSH用户@服务器地址\n' "$PANEL_HTTPS_PORT" "$PANEL_HTTPS_PORT"
fi
printf '\n进入安装目录后：\n  bash scripts/panel.sh status   查看状态\n  bash scripts/panel.sh logs     查看日志\n  bash scripts/panel.sh restart  重启\n  bash scripts/panel.sh token    再次读取初始化口令\n'
bash scripts/enable-web-updates.sh --auto
