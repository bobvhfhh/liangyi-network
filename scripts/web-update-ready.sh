#!/usr/bin/env bash
set -euo pipefail
project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
digest=$(printf '%s' "$project_dir" | sha256sum)
owner=${digest%% *}
container=$(docker ps -q --filter label=com.docker.compose.project=cloudflare-panel-hardened \
  --filter label=com.docker.compose.service=panel --filter "label=io.baize.network.install-owner=$owner")
[[ -n $container && $container != *$'\n'* ]]
docker exec "$container" node /app/src/services/update-job-store.js ready
