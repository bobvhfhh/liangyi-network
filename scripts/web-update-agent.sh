#!/usr/bin/env bash
set -euo pipefail
umask 077
project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$project_dir"
source scripts/deployment-common.sh
source scripts/web-update-common.sh
[[ $# == 0 || ( $# == 1 && $1 == --once ) ]] || fail '用法：bash scripts/web-update-agent.sh [--once]'
once=${1:-}
command -v flock >/dev/null 2>&1 || fail '网页更新需要 Linux flock。'
[[ ! -L .web-update ]] || fail '更新状态目录不能是符号链接。'
mkdir -p -m 700 .web-update
exec 9>.web-update/agent.lock
flock -n 9 || exit 0
set_install_owner
load_install_config
prepare_compose
WEB_UPDATE_IMAGE=$PANEL_IMAGE
container=$(docker ps -aq --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" --filter label=com.docker.compose.service=panel --filter "label=$INSTALL_OWNER_LABEL=$PANEL_INSTALL_OWNER")
[[ -n $container && $container != *$'\n'* ]] || fail '找不到属于当前安装目录的唯一面板容器。'
WEB_UPDATE_VOLUME=$(docker inspect --format '{{range .Mounts}}{{if and (eq .Type "volume") (eq .Destination "/data")}}{{.Name}}{{end}}{{end}}' "$container")
export WEB_UPDATE_IMAGE WEB_UPDATE_VOLUME

rollback_job() {
  local job=$1 original_revision=$2 backup="$project_dir/backups/web-$1" current target
  [[ $job =~ ^[0-9a-f-]{36}$ && $original_revision =~ ^[0-9a-f]{40}$ ]] || return 1
  web_update_bridge stage "$job" rolling_back || return 1
  # Do not overwrite edits made by a person during the update.
  [[ -z $(git status --porcelain=v1 --untracked-files=all) ]] || return 1
  current=$(git rev-parse HEAD)
  target=$(cat ".web-update/$job.target" 2>/dev/null || :)
  [[ $current == "$original_revision" || ( $target =~ ^[0-9a-f]{40}$ && $current == "$target" ) ]] || return 1
  bash scripts/panel.sh stop || return 1
  git merge-base --is-ancestor "$original_revision" "$current" || return 1
  git reset --hard "$original_revision" || return 1
  if [[ -f "$backup/complete" ]]; then
    [[ -s "$backup/data/panel.sqlite" && -s "$backup/key/secret.key" && -f "$backup/.env.image" && -f "$backup/.env.install" ]] || return 1
    cp "$backup/.env.image" .env.image
    cp "$backup/.env.install" .env.install
    unset PANEL_IMAGE
    load_install_config
    prepare_compose
    compose run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --cap-add CHOWN --cap-add FOWNER \
      --entrypoint /bin/sh -v "$backup:/backup:ro" panel -c 'set -eu; data_dir=${DATA_DIR:-/data}; db_path=${SQLITE_PATH:-$data_dir/panel.sqlite}; key_path=${PANEL_SECRET_KEY_FILE:-${SECRET_KEY_PATH:-$data_dir/secret.key}}; rm -f "$db_path-wal" "$db_path-shm"; cp /backup/data/panel.sqlite "$db_path"; for suffix in -wal -shm; do if [ -f "/backup/data/panel.sqlite$suffix" ]; then cp "/backup/data/panel.sqlite$suffix" "$db_path$suffix"; fi; done; cp /backup/key/secret.key "$key_path"; for path in "$db_path" "$db_path-wal" "$db_path-shm" "$key_path"; do if [ -e "$path" ]; then chmod 600 "$path"; chown 1000:1000 "$path"; fi; done' || return 1
  elif [[ $current != "$original_revision" ]]; then
    return 1
  fi
  unset PANEL_IMAGE
  bash scripts/panel.sh start && bash scripts/panel.sh apply
}

finish_failure() {
  local job=$1 original_revision=$2
  if [[ ! -f ".web-update/$job.stopped" ]]; then
    web_update_bridge finish "$job" failed
  elif ( rollback_job "$job" "$original_revision" ); then
    web_update_bridge finish "$job" rolled_back
  else
    web_update_bridge finish "$job" failed
  fi
}

# A restarted worker reports an interrupted job instead of replaying an update.
interrupted=$(web_update_bridge active)
if [[ -n $interrupted ]]; then
  if [[ -f ".web-update/$interrupted.revision" ]]; then
    original=$(cat ".web-update/$interrupted.revision")
    finish_failure "$interrupted" "$original" >> ".web-update/$interrupted.log" 2>&1
  else
    web_update_bridge recover
  fi
fi

while :; do
  unset PANEL_IMAGE
  prepare_compose
  WEB_UPDATE_IMAGE=$PANEL_IMAGE
  container=$(docker ps -q --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" --filter label=com.docker.compose.service=panel --filter "label=$INSTALL_OWNER_LABEL=$PANEL_INSTALL_OWNER")
  if [[ -n $container && $container != *$'\n'* ]]; then
    job=$(docker exec "$container" node /app/src/services/update-job-store.js poll)
  else
    web_update_bridge heartbeat
    job=$(web_update_bridge claim)
  fi
  if [[ -n $job ]]; then
    [[ $job =~ ^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$ ]] || fail '更新任务标识无效。'
    original=$(git rev-parse HEAD)
    printf '%s\n' "$original" > ".web-update/$job.revision"
    if bash scripts/upgrade.sh --web-job "$job" > ".web-update/$job.log" 2>&1; then
      web_update_bridge finish "$job" succeeded
    else
      finish_failure "$job" "$original" >> ".web-update/$job.log" 2>&1
    fi
  fi
  [[ $once != --once ]] || break
  sleep 5
done
