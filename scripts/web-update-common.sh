#!/usr/bin/env bash
# The bridge container can access only the existing panel data volume.
web_update_bridge() {
  [[ ${WEB_UPDATE_IMAGE:-} =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  [[ ${WEB_UPDATE_VOLUME:-} =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]+$ ]] || return 1
  docker run --rm --pull=never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --user 1000:1000 \
    --mount "type=volume,src=$WEB_UPDATE_VOLUME,dst=/data" \
    --entrypoint node "$WEB_UPDATE_IMAGE" /app/src/services/update-job-store.js "$@"
}
