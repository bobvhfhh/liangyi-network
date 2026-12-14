#!/usr/bin/env bash
set -euo pipefail
export PANEL_SKIP_WEB_UPDATER_SETUP=1

# This suite runs on an ephemeral Linux CI host with a real rootful Docker
# engine. Keep its volumes and backup fixtures until the runner is discarded.
source_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
[[ -z $(git -C "$source_dir" status --porcelain=v1 --untracked-files=all) ]] || { printf '%s\n' 'Commit all upgrade inputs before running this suite.' >&2; exit 1; }
[[ $(id -u) != 0 ]] || { printf '%s\n' 'Run as a non-root Docker user.' >&2; exit 1; }
docker info > /dev/null
[[ $(docker info --format '{{json .SecurityOptions}}') != *rootless* ]]
[[ -z $(docker ps -aq --filter label=com.docker.compose.project=cloudflare-panel-hardened) ]] || { printf '%s\n' 'The integration suite requires an unused Compose project.' >&2; exit 1; }

suite_dir=$(mktemp -d)
installation="$suite_dir/installation"
local_upstream="$suite_dir/upstream.git"
evidence="$suite_dir/evidence"
mkdir -p "$evidence"
printf 'Docker upgrade evidence: %s\n' "$evidence"

source_revision=$(git -C "$source_dir" rev-parse HEAD)
version_commit=$(git -C "$source_dir" log -1 --format=%H -- package.json)
baseline=$(git -C "$source_dir" rev-parse "$version_commit^")
git init --bare -q "$local_upstream"
git -C "$source_dir" push --quiet "$local_upstream" "$baseline:refs/heads/main"
git clone --quiet --depth 1 --branch main "file://$local_upstream" "$installation"
[[ $(git -C "$installation" rev-parse --is-shallow-repository) == true ]]
git -C "$installation" config user.name 'Upgrade integration fixture'
git -C "$installation" config user.email 'upgrade-fixture@example.invalid'
git -C "$installation" remote set-url origin https://github.com/bobvhfhh/liangyi-network.git

# Redirect only the fetch transport to a local bare repository. All Git
# prechecks, ancestry checks and fast-forward merges execute real Git.
export UPGRADE_LOCAL_UPSTREAM="$local_upstream"
export UPGRADE_FETCH_LOG="$evidence/fetch-remotes.log"
git() {
  if [[ ${1:-} == fetch ]]; then
    shift
    local quiet=''
    if [[ ${1:-} == --quiet ]]; then quiet=--quiet; shift; fi
    printf '%s %s\n' "${1:-}" "${2:-}" >> "$UPGRADE_FETCH_LOG"
    [[ ( ${1:-} == origin || ${1:-} == publication ) && ${2:-} == main && $# == 2 ]]
    command git fetch ${quiet:+"$quiet"} "$UPGRADE_LOCAL_UPSTREAM" main
  else
    command git "$@"
  fi
}
export -f git

node --input-type=module - "$source_dir" "$evidence" <<'NODE'
import { readFileSync, writeFileSync } from "node:fs";
const [source, output] = process.argv.slice(2);
const upgradeCommand = readFileSync(`${source}/scripts/upgrade.sh`, "utf8");
writeFileSync(`${output}/about-upgrade.sh`, `${upgradeCommand}\n`);
const blocks = [...readFileSync(`${source}/DEPLOYMENT.md`, "utf8").replaceAll("\r\n", "\n").matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]);
const upgrades = blocks.filter((block) => block.includes("git ls-files -- compose.override"));
const rollbacks = blocks.filter((block) => block.includes('compose_project=') && block.includes(' up -d --wait') && !block.includes("remote_name="));
if (upgrades.length !== 2 || rollbacks.length !== 2) throw new Error("Expected local/public upgrade and rollback blocks");
for (const [label, candidates] of [["upgrade", upgrades], ["rollback", rollbacks]]) {
  for (const block of candidates) {
    const mode = block.includes("compose.https.yaml") ? "public" : "local";
    writeFileSync(`${output}/${label}-${mode}.sh`, block);
  }
}
const probe = upgradeCommand.split("\n").find((line) => line.startsWith("docker compose ") && line.includes(" run --rm --no-deps --entrypoint"));
const backup = upgradeCommand.split("\n").find((line) => line.startsWith("docker compose ") && line.includes(" run --rm --no-deps --user 0 "));
if (!probe || !backup) throw new Error("Missing generated probe or backup command");
writeFileSync(`${output}/probe.sh`, `${probe}\n`);
writeFileSync(`${output}/backup.sh`, `${backup}\n`);
NODE

cd "$installation"
trap 'status=$?; if (( status != 0 )); then docker ps -a; docker logs --tail 60 "$(docker ps -aq --filter label=com.docker.compose.service=panel | head -1)" || :; fi; exit "$status"' EXIT
bash scripts/install.sh --local --port 19443 > "$evidence/install.log" 2>&1
cp .env.image "$evidence/old.env.image"
expected_owner=$(printf '%s' "$(pwd -P)" | sha256sum | cut -d ' ' -f1)
export PANEL_INSTALL_OWNER="$expected_owner"

compose_args=(--project-directory "$PWD" -p cloudflare-panel-hardened --env-file "$PWD/.env.image" --env-file "$PWD/.env.install" -f "$PWD/compose.yaml")
docker compose "${compose_args[@]}" exec -T panel node --input-type=module - <<'NODE'
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("/data/panel.sqlite");
db.exec("CREATE TABLE upgrade_fixture(value TEXT); INSERT INTO upgrade_fixture VALUES('before-upgrade')");
db.close();
NODE

assert_management() {
  local mode=${1:-local}
  if [[ $mode == public ]]; then
    docker compose --project-directory "$PWD" -p cloudflare-panel-hardened --env-file "$PWD/.env.image" -f "$PWD/compose.yaml" -f "$PWD/compose.https.yaml" -f "$PWD/compose.override.yaml" up -d --wait > "$evidence/start-managed-$mode.log" 2>&1
  else
    bash scripts/panel.sh start > "$evidence/start-managed-$mode.log" 2>&1
  fi
  bash scripts/panel.sh status > "$evidence/status.log"
  local resource
  while IFS= read -r resource; do
    [[ $(docker inspect --format '{{ index .Config.Labels "io.baize.network.install-owner" }}' "$resource") == "$expected_owner" ]]
  done < <(docker ps -aq --filter label=com.docker.compose.project=cloudflare-panel-hardened)
  for resource in panel-data panel-key proxy-data proxy-config installer-owner; do
    [[ $(docker volume inspect --format '{{ index .Labels "io.baize.network.install-owner" }}' "cloudflare-panel-hardened_$resource") == "$expected_owner" ]]
  done
  [[ $(docker network inspect --format '{{ index .Labels "io.baize.network.install-owner" }}' cloudflare-panel-hardened_default) == "$expected_owner" ]]
  local status
  if [[ $mode == public ]]; then
    docker compose --project-directory "$PWD" -p cloudflare-panel-hardened --env-file .env.image -f compose.yaml -f compose.https.yaml -f compose.override.yaml cp proxy:/data/caddy/pki/authorities/local/root.crt "$evidence/public-ca.crt" > /dev/null
    status=$(curl --disable --noproxy '*' --retry 10 --retry-all-errors --retry-delay 1 --connect-timeout 2 --max-time 5 --silent --show-error --cacert "$evidence/public-ca.crt" --resolve panel.example.test:443:127.0.0.1 --output /dev/null --write-out '%{http_code}' https://panel.example.test/api/session/status)
  else
    status=$(curl --disable --noproxy '*' --retry 10 --retry-all-errors --retry-delay 1 --connect-timeout 2 --max-time 5 --silent --show-error --cacert artifacts/panel-local-ca.crt --output /dev/null --write-out '%{http_code}' https://localhost:19443/api/session/status)
  fi
  [[ $status == 200 ]]
}

assert_running_pin() {
  local expected_pin container actual
  expected_pin=$(sed -n 's/^PANEL_IMAGE=//p' .env.image)
  container=$(docker ps -q --filter label=com.docker.compose.project=cloudflare-panel-hardened --filter label=com.docker.compose.service=panel)
  [[ -n $container ]]
  [[ $(printf '%s\n' "$container" | wc -l) -eq 1 ]]
  actual=$(docker inspect --format '{{.Image}}' "$container")
  [[ $actual == "$expected_pin" ]] || {
    printf 'Running panel image %s does not match .env.image pin %s.\n' "$actual" "$expected_pin" >&2
    return 1
  }
}

assert_backup() {
  local backup rollback_image expected_previous_image
  backup=$(find "$PWD/backups" -mindepth 1 -maxdepth 1 -type d | sort | tail -1)
  [[ -n "$backup" && $(stat -c '%a' "$backup") == 700 ]]
  [[ $(stat -c '%u:%g' "$backup/data/panel.sqlite") == "$(id -u):$(id -g)" ]]
  [[ $(stat -c '%u:%g' "$backup/key/secret.key") == "$(id -u):$(id -g)" ]]
  [[ -s "$backup/key/secret.key" && -s "$backup/.env.image" ]]
  [[ $(stat -c '%a' "$backup/data/panel.sqlite") == 600 && $(stat -c '%a' "$backup/key/secret.key") == 600 ]]
  [[ $(stat -c '%a' "$backup/.env.image") == 600 ]]
  if [[ -f .env.install ]]; then
    [[ -s "$backup/.env.install" && $(stat -c '%a' "$backup/.env.install") == 600 ]]
    cmp "$backup/.env.install" .env.install
  else
    [[ -s "$backup/manual.env" && $(stat -c '%a' "$backup/manual.env") == 600 ]]
    grep -qx "PANEL_DOMAIN=$PANEL_DOMAIN" "$backup/manual.env"
    grep -qx "PANEL_ALLOWED_CIDRS=$PANEL_ALLOWED_CIDRS" "$backup/manual.env"
  fi
  cmp "$backup/.env.image" .env.image.previous
  expected_previous_image=$(sed -n 's/^PANEL_IMAGE=//p' .env.image.previous)
  rollback_image="cloudflare-panel-hardened:rollback-$expected_owner"
  [[ $(docker image inspect --format '{{.Id}}' "$rollback_image") == "$expected_previous_image" ]]
  docker compose --project-directory "$PWD" -p cloudflare-panel-hardened --env-file .env.image -f compose.yaml run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --entrypoint /bin/sh -v "$backup:/backup:ro" panel -c 'cmp /run/panel-key/secret.key /backup/key/secret.key'
  node --input-type=module - "$backup/data/panel.sqlite" <<'NODE'
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[2], { readOnly: true });
assert.equal(db.prepare("SELECT value FROM upgrade_fixture").get().value, "before-upgrade");
db.close();
NODE
}

command git -C "$source_dir" push --quiet "$local_upstream" "$source_revision:refs/heads/main"
bash "$evidence/upgrade-local.sh" > "$evidence/first-upgrade.log" 2>&1
assert_running_pin
[[ $(sed -n 's/^PANEL_IMAGE=//p' .env.image) != $(sed -n 's/^PANEL_IMAGE=//p' "$evidence/old.env.image") ]]
assert_management local
assert_backup
printf '%s\n' 'ok: first manual upgrade preserves installer ownership and readable backup'
cp .env.image "$evidence/first-upgrade.env.image"
cp .env.image.previous "$evidence/expected-cross-version-rollback.env.image"
cmp .env.image.previous "$evidence/old.env.image"
expected_old_image=$(sed -n 's/^PANEL_IMAGE=//p' "$evidence/old.env.image")
docker image prune -f --filter "label=org.opencontainers.image.revision=$baseline" > "$evidence/baseline-image-prune.log"
docker image inspect "$expected_old_image" > /dev/null
bash "$evidence/rollback-local.sh" > "$evidence/cross-version-rollback.log" 2>&1
assert_running_pin
assert_management local
cmp .env.image "$evidence/expected-cross-version-rollback.env.image"
panel_container=$(docker compose "${compose_args[@]}" ps -q panel)
[[ $(docker inspect --format '{{.Image}}' "$panel_container") == "$expected_old_image" ]]
printf '%s\n' 'ok: first upgrade retains and starts the previous-version image after dangling-image prune'
cp "$evidence/first-upgrade.env.image" .env.image
bash scripts/panel.sh start > "$evidence/start-after-cross-version-rollback.log" 2>&1
assert_management local
cp .env.image "$evidence/new.env.image"

# An unavailable pin must be rejected by both automatic upgrade entry points
# while the currently running panel and all backups remain untouched.
missing_image=sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff
if docker image inspect "$missing_image" > /dev/null 2>&1; then
  printf '%s\n' 'The missing-image fixture unexpectedly exists.' >&2; exit 1
fi
backup_count_before=$(find "$PWD/backups" -mindepth 1 -maxdepth 1 -type d | wc -l)
printf 'PANEL_IMAGE=%s\n' "$missing_image" > .env.image
for entry in about-upgrade upgrade-local; do
  if [[ $entry == about-upgrade ]]; then entry_script="$evidence/about-upgrade.sh"; else entry_script="$evidence/upgrade-local.sh"; fi
  if bash "$entry_script" > "$evidence/missing-pin-$entry.log" 2>&1; then
    printf '%s\n' "The $entry entry point accepted a missing pinned image." >&2; exit 1
  fi
  grep -q 'image is unavailable\|固定镜像不可用\|本地固定镜像不可用' "$evidence/missing-pin-$entry.log"
  bash scripts/panel.sh status > /dev/null
  [[ $(docker ps -q --filter label=com.docker.compose.project=cloudflare-panel-hardened --filter label=com.docker.compose.service=panel | wc -l) -eq 1 ]]
done
[[ $(find "$PWD/backups" -mindepth 1 -maxdepth 1 -type d | wc -l) == "$backup_count_before" ]]
cp "$evidence/new.env.image" .env.image
printf '%s\n' 'ok: About and manual upgrades reject a missing fixed image before backup or shutdown'

# Take a snapshot while a committed row is still in the WAL. Only this
# upgrade requires sidecars, regardless of how the panel handles shutdown.
bash scripts/panel.sh stop > /dev/null
docker compose "${compose_args[@]}" run --rm -T --no-deps --entrypoint node panel --input-type=module - <<'NODE'
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const path = "/data/panel.sqlite";
const db = new DatabaseSync(path);
db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA wal_autocheckpoint=0");
db.exec("CREATE TABLE wal_fixture AS SELECT 'from-wal' AS value");
const snapshot = [path, path + "-wal", path + "-shm"].map(file => [file, readFileSync(file)]);
db.close();
for (const [file, bytes] of snapshot) writeFileSync(file, bytes, { mode: 0o600 });
NODE
bash "$evidence/upgrade-local.sh" > "$evidence/repeat-upgrade.log" 2>&1
assert_running_pin
assert_management local
assert_backup
restore_backup=$(find "$PWD/backups" -mindepth 1 -maxdepth 1 -type d | sort | tail -1)
[[ -s "$restore_backup/data/panel.sqlite-wal" && -s "$restore_backup/data/panel.sqlite-shm" ]] || { printf '%s\n' 'Missing WAL fixture in the repeat-upgrade backup.' >&2; exit 1; }
printf '%s\n' 'ok: repeated manual upgrade accepts the existing untracked backup directory'
sleep 1
command git remote set-url origin https://github.com/baize-projects/network.git
command git remote add publication https://github.com/bobvhfhh/liangyi-network.git/
bash "$evidence/about-upgrade.sh" > "$evidence/about-upgrade.log" 2>&1
assert_running_pin
grep -qx 'publication main' "$UPGRADE_FETCH_LOG"
assert_management local
assert_backup
cp .env.image "$evidence/new.env.image"
printf '%s\n' 'ok: generated About command performs real backup, build, start and apply'
command git remote set-url origin https://github.com/bobvhfhh/liangyi-network.git

# Prove the manual preflight rejects a tracked backups file in an isolated clone.
tracked_installation="$suite_dir/tracked-installation"
command git clone --quiet --branch main "$local_upstream" "$tracked_installation"
command git -C "$tracked_installation" config user.name 'Upgrade tracked-backup fixture'
command git -C "$tracked_installation" config user.email 'upgrade-tracked-backup@example.invalid'
command git -C "$tracked_installation" remote set-url origin https://github.com/bobvhfhh/liangyi-network.git
cp .env.image .env.image.previous .env.install "$tracked_installation"/
mkdir -p "$tracked_installation/backups"
printf '%s\n' 'tracked fixture' > "$tracked_installation/backups/tracked.txt"
command git -C "$tracked_installation" add -f backups/tracked.txt
command git -C "$tracked_installation" commit -qm 'Track backup fixture to exercise preflight rejection'
if (cd "$tracked_installation" && bash -x "$evidence/upgrade-local.sh") > "$evidence/tracked-backup.log" 2>&1; then
  printf '%s\n' 'tracked backups should fail the manual preflight' >&2; exit 1
fi
grep -q 'git ls-files -- compose.override.yaml compose.override.yml backups' "$evidence/tracked-backup.log"
if grep -qE 'git fetch|docker compose|panel.sh stop' "$evidence/tracked-backup.log"; then exit 1; fi
printf '%s\n' 'ok: tracked backups stop before fetch/backup/shutdown'

# Restore an actual backup into the original volumes before the old image is
# restarted. The changed row proves the restored database is the backup.
bash scripts/panel.sh stop > /dev/null
docker compose "${compose_args[@]}" run --rm --no-deps --entrypoint node panel --input-type=module -e 'import { DatabaseSync } from "node:sqlite"; const db=new DatabaseSync("/data/panel.sqlite"); db.exec("UPDATE upgrade_fixture SET value=\u0027after-upgrade\u0027"); db.close();'
docker compose "${compose_args[@]}" run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --cap-add CHOWN --cap-add FOWNER --entrypoint /bin/sh -v "$restore_backup:/backup:ro" panel -c 'set -eu; printf stale >/data/panel.sqlite-wal; printf stale >/data/panel.sqlite-shm; rm -f /data/panel.sqlite-wal /data/panel.sqlite-shm; cp /backup/data/panel.sqlite /data/panel.sqlite; for suffix in -wal -shm; do if [ -f "/backup/data/panel.sqlite$suffix" ]; then cp "/backup/data/panel.sqlite$suffix" "/data/panel.sqlite$suffix"; else test ! -e "/data/panel.sqlite$suffix"; fi; done; cp /backup/key/secret.key /run/panel-key/secret.key; for path in /data/panel.sqlite /data/panel.sqlite-wal /data/panel.sqlite-shm /run/panel-key/secret.key; do if [ -e "$path" ]; then chown 1000:1000 "$path"; chmod 600 "$path"; fi; done'
docker compose "${compose_args[@]}" run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --entrypoint /bin/sh -v "$restore_backup:/backup:ro" panel -c 'cmp /data/panel.sqlite-wal /backup/data/panel.sqlite-wal && cmp /data/panel.sqlite-shm /backup/data/panel.sqlite-shm'

cp .env.image.previous "$evidence/expected-rollback.env.image"
if ! bash "$evidence/rollback-local.sh" > "$evidence/local-rollback.log" 2>&1; then
  printf '%s\n' 'Local rollback failed; command output:' >&2
  tail -n 80 "$evidence/local-rollback.log" >&2
  exit 1
fi
assert_running_pin
assert_management local
cmp .env.image "$evidence/expected-rollback.env.image"
docker compose "${compose_args[@]}" exec -T panel node --input-type=module -e 'import assert from "node:assert/strict"; import { DatabaseSync } from "node:sqlite"; const db=new DatabaseSync("/data/panel.sqlite"); assert.equal(db.prepare("SELECT value FROM upgrade_fixture").get().value,"before-upgrade"); assert.equal(db.prepare("SELECT value FROM wal_fixture").get().value,"from-wal"); db.close();'
docker compose "${compose_args[@]}" exec -T panel cat /run/panel-key/secret.key | cmp - "$restore_backup/key/secret.key"
printf '%s\n' 'ok: local rollback restores the database, WAL-only row, sidecars, key and installer ownership'
cp "$evidence/new.env.image" .env.image
bash scripts/panel.sh start > "$evidence/start-new.log" 2>&1

# Exercise effective env_file injection with the production preflight command.
printf '%s\n' 'PANEL_SECRET_KEY=fixture-inline-key-that-must-not-appear-in-errors' > "$evidence/inline.env"
cat > "$evidence/inline.yaml" <<EOF
services:
  panel:
    env_file: $evidence/inline.env
EOF
compose_args+=(-f "$evidence/inline.yaml")
fail() { printf '%s\n' "$1" >&2; return 1; }
if source "$evidence/probe.sh" > "$evidence/probe.log" 2>&1; then
  printf '%s\n' 'inline env_file should have failed the preflight' >&2; exit 1
fi
if grep -q fixture-inline-key "$evidence/probe.log"; then exit 1; fi
bash scripts/panel.sh status > /dev/null
printf '%s\n' 'ok: real Compose env_file injection fails preflight without leaking the secret'

# The public Compose flow uses an internal certificate fixture in place of
# ACME, so it needs no public DNS or certificate authority requests.
bash scripts/panel.sh stop > /dev/null
cat > "$evidence/Caddyfile" <<'CADDY'
{
  admin off
  persist_config off
  auto_https disable_redirects
}
https://panel.example.test:8443 {
  tls internal
  reverse_proxy panel:3000
}
CADDY
cat > compose.override.yaml <<EOF
services:
  proxy:
    volumes: !override
      - $evidence/Caddyfile:/etc/caddy/Caddyfile:ro
      - proxy-data:/data
      - proxy-config:/config
EOF
sed -i 's/^PANEL_INSTALL_MODE=.*/PANEL_INSTALL_MODE=public/; s/^PANEL_DOMAIN=.*/PANEL_DOMAIN=panel.example.test/; s/^PANEL_ALLOWED_CIDRS=.*/PANEL_ALLOWED_CIDRS=127.0.0.1\/32/' .env.install
cp .env.install "$evidence/public.env.install"
export PANEL_INSTALL_MODE=public PANEL_DOMAIN=panel.example.test PANEL_ALLOWED_CIDRS=127.0.0.1/32
rm .env.install
compose_args=(--project-directory "$PWD" -p cloudflare-panel-hardened --env-file "$PWD/.env.image" -f "$PWD/compose.yaml" -f "$PWD/compose.https.yaml")
sleep 1
cp .env.image "$evidence/public-before-upgrade.env.image"
bash "$evidence/upgrade-public.sh" > "$evidence/public-upgrade.log" 2>&1
assert_running_pin
assert_management public
assert_backup
cmp .env.image.previous "$evidence/public-before-upgrade.env.image"
bash "$evidence/rollback-public.sh" > "$evidence/public-rollback.log" 2>&1
assert_running_pin
assert_management public
cmp .env.image "$evidence/public-before-upgrade.env.image"
panel_container=$(docker compose --project-directory "$PWD" -p cloudflare-panel-hardened --env-file .env.image -f compose.yaml -f compose.https.yaml -f compose.override.yaml ps -q panel)
[[ $(docker inspect --format '{{.Image}}' "$panel_container") == "$(sed -n 's/^PANEL_IMAGE=//p' "$evidence/public-before-upgrade.env.image")" ]]
cp "$evidence/public.env.install" .env.install
unset PANEL_INSTALL_MODE PANEL_DOMAIN PANEL_ALLOWED_CIDRS
printf '%s\n' 'ok: public upgrade and rollback preserve project, overlay, override and owner'

# Use the production backup command with a host-mounted symlink key and a
# database outside DATA_DIR; the unused SECRET_KEY_PATH must lose precedence.
compose_args=(--project-directory "$PWD" -p cloudflare-panel-hardened --env-file "$PWD/.env.image" --env-file "$PWD/.env.install" -f "$PWD/compose.yaml")
docker compose "${compose_args[@]}" stop panel proxy > /dev/null
mkdir -m 755 "$evidence/host-key"
docker compose "${compose_args[@]}" run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --cap-add CHOWN --entrypoint /bin/sh -v "$evidence/host-key:/host-key" panel -c 'set -eu; cp /run/panel-key/secret.key /host-key/original; chmod 400 /host-key/original; chown 1000:1000 /host-key/original; ln -s original /host-key/current'
cat > "$evidence/custom.yaml" <<EOF
services:
  panel:
    environment:
      DATA_DIR: /data/does-not-exist
      SQLITE_PATH: /data/panel.sqlite
      SECRET_KEY_PATH: /run/panel-key/unused
      PANEL_SECRET_KEY_FILE: /host-key/current
    volumes:
      - $evidence/host-key:/host-key:ro
EOF
compose_args+=(-f "$evidence/custom.yaml")
backup_dir="backups/custom-paths"
mkdir -m 700 "$backup_dir"
backup_uid=$(id -u)
backup_gid=$(id -g)
source "$evidence/backup.sh" > "$evidence/custom-backup.log" 2>&1
[[ -s "$backup_dir/data/panel.sqlite" && -s "$backup_dir/key/secret.key" ]]
[[ $(stat -c '%u:%g' "$backup_dir/key/secret.key") == "$(id -u):$(id -g)" ]]
[[ ! -L "$backup_dir/key/secret.key" ]]
docker compose "${compose_args[@]}" run --rm --no-deps --user 0 --cap-add DAC_OVERRIDE --entrypoint /bin/sh -v "$PWD/$backup_dir:/backup:ro" panel -c 'cmp "$PANEL_SECRET_KEY_FILE" /backup/key/secret.key'
printf '%s\n' 'ok: non-root host reads backup from read-only container with custom DB and symlink key'

# Exercise the same queue/worker path used by the authenticated web endpoint.
# The API authorization and CSRF gates are tested separately in Node.
mv compose.override.yaml "$evidence/public.override.yaml"
sed -i 's/^PANEL_INSTALL_MODE=.*/PANEL_INSTALL_MODE=local/; s/^PANEL_DOMAIN=.*/PANEL_DOMAIN=/; s/^PANEL_ALLOWED_CIDRS=.*/PANEL_ALLOWED_CIDRS=/' .env.install
compose_args=(--project-directory "$PWD" -p cloudflare-panel-hardened --env-file "$PWD/.env.image" --env-file "$PWD/.env.install" -f "$PWD/compose.yaml")
bash scripts/panel.sh start > "$evidence/web-start.log" 2>&1
docker compose "${compose_args[@]}" exec -T panel node --input-type=module -e 'import assert from "node:assert/strict"; assert.match(process.env.PANEL_BUILD_REVISION,/^[0-9a-f]{40}$/);'
queue_web_job() {
  docker compose "${compose_args[@]}" exec -T panel node --input-type=module -e 'import {UpdateJobStore} from "./src/services/update-job-store.js"; const store=new UpdateJobStore({directory:"/data/.web-updates"}); store.heartbeat(); console.log(store.enqueue().id);'
}
web_job=$(queue_web_job)
if ! bash scripts/web-update-agent.sh --once > "$evidence/web-success.log" 2>&1; then
  tail -n 100 "$evidence/web-success.log" >&2
  tail -n 100 ".web-update/$web_job.log" >&2
  exit 1
fi
docker compose "${compose_args[@]}" exec -T panel node --input-type=module -e 'import assert from "node:assert/strict"; import {UpdateJobStore} from "./src/services/update-job-store.js"; assert.equal(new UpdateJobStore({directory:"/data/.web-updates"}).getStatus().job.status,"succeeded");'
assert_running_pin
assert_management local
printf '%s\n' 'ok: web update queue and host worker complete a real backup, build and container restart'

# Publish a broken Dockerfile only to the isolated upstream to force recovery.
printf '\nRUN exit 1\n' >> Dockerfile
command git add Dockerfile
command git -c user.name='Web update fixture' -c user.email=fixture@example.invalid commit -qm 'Broken web upgrade fixture'
command git push --quiet "$local_upstream" HEAD:refs/heads/main
command git reset --hard "$source_revision" > /dev/null
web_job=$(queue_web_job)
# The build wrapper changes both live database content and the key after backup.
# A skipped restore would now leave observable corruption and fail the checks.
export WEB_TEST_REAL_DOCKER
WEB_TEST_REAL_DOCKER=$(command -v docker)
panel_container=$(docker compose "${compose_args[@]}" ps -q panel)
export WEB_TEST_DATA_VOLUME WEB_TEST_KEY_VOLUME WEB_TEST_IMAGE WEB_TEST_MARKER
WEB_TEST_DATA_VOLUME=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$panel_container")
WEB_TEST_KEY_VOLUME=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/run/panel-key"}}{{.Name}}{{end}}{{end}}' "$panel_container")
WEB_TEST_IMAGE=$(sed -n 's/^PANEL_IMAGE=//p' .env.image)
WEB_TEST_MARKER="$evidence/mutated-live-data"
mkdir "$evidence/failing-docker"
cat > "$evidence/failing-docker/docker" <<'DOCKER'
#!/usr/bin/env bash
set -eu
if [[ ${1:-} == build ]]; then
  "$WEB_TEST_REAL_DOCKER" run --rm --network none --read-only --cap-drop ALL --user 1000:1000 \
    --mount "type=volume,src=$WEB_TEST_DATA_VOLUME,dst=/data" \
    --mount "type=volume,src=$WEB_TEST_KEY_VOLUME,dst=/run/panel-key" \
    --entrypoint node "$WEB_TEST_IMAGE" --input-type=module -e 'import {writeFileSync} from "node:fs"; import {DatabaseSync} from "node:sqlite"; const db=new DatabaseSync("/data/panel.sqlite"); db.exec("UPDATE upgrade_fixture SET value=\u0027changed-after-web-backup\u0027"); db.close(); writeFileSync("/data/panel.sqlite-wal","stale-wal"); writeFileSync("/data/panel.sqlite-shm","stale-shm"); writeFileSync("/run/panel-key/secret.key","changed-key-after-web-backup");'
  printf '%s\n' mutated > "$WEB_TEST_MARKER"
fi
exec "$WEB_TEST_REAL_DOCKER" "$@"
DOCKER
chmod 700 "$evidence/failing-docker/docker"
if ! PATH="$evidence/failing-docker:$PATH" bash scripts/web-update-agent.sh --once > "$evidence/web-rollback.log" 2>&1; then
  tail -n 100 "$evidence/web-rollback.log" >&2
  tail -n 100 ".web-update/$web_job.log" >&2
  exit 1
fi
[[ -s "$WEB_TEST_MARKER" ]]
[[ $(command git rev-parse HEAD) == "$source_revision" ]]
docker compose "${compose_args[@]}" exec -T panel node --input-type=module -e 'import assert from "node:assert/strict"; import {UpdateJobStore} from "./src/services/update-job-store.js"; import {DatabaseSync} from "node:sqlite"; assert.equal(new UpdateJobStore({directory:"/data/.web-updates"}).getStatus().job.status,"rolled_back"); const db=new DatabaseSync("/data/panel.sqlite"); assert.equal(db.prepare("SELECT value FROM upgrade_fixture").get().value,"before-upgrade"); db.close();'
docker compose "${compose_args[@]}" exec -T panel cat /run/panel-key/secret.key | cmp - "backups/web-$web_job/key/secret.key"
assert_running_pin
assert_management local
printf '%s\n' 'ok: failed web build automatically restores the original commit, database, key and image'

# Verify the real persistent systemd worker, rather than only its unit fixture
# and the one-shot worker invocation used by the update scenarios above.
updater_digest=$(printf '%s' "$PWD" | sha256sum)
updater_unit="liangyi-updater-${updater_digest:0:16}.service"
retire_updater() {
  sudo systemctl disable --now "$updater_unit" >/dev/null 2>&1 || :
  if sudo test -f "/etc/systemd/system/$updater_unit"; then sudo mv "/etc/systemd/system/$updater_unit" "$evidence/retired-$updater_unit"; fi
  sudo systemctl daemon-reload
}
if ! sudo env -u PANEL_SKIP_WEB_UPDATER_SETUP bash scripts/enable-web-updates.sh > "$evidence/enable-real-worker.log" 2>&1; then
  cat "$evidence/enable-real-worker.log" >&2
  sudo journalctl --no-pager -u "$updater_unit" -n 40 >&2 || :
  retire_updater
  exit 1
fi
systemctl is-active --quiet "$updater_unit"
bash scripts/web-update-ready.sh
heartbeat_before=$(docker compose "${compose_args[@]}" exec -T panel node --input-type=module -e 'import {UpdateJobStore} from "./src/services/update-job-store.js"; console.log(new UpdateJobStore({directory:"/data/.web-updates"}).read("heartbeat").updatedAt);')
sleep 6
bash scripts/web-update-ready.sh
heartbeat_after=$(docker compose "${compose_args[@]}" exec -T panel node --input-type=module -e 'import {UpdateJobStore} from "./src/services/update-job-store.js"; console.log(new UpdateJobStore({directory:"/data/.web-updates"}).read("heartbeat").updatedAt);')
[[ $heartbeat_before =~ ^[0-9]+$ && $heartbeat_after =~ ^[0-9]+$ && $heartbeat_after -gt $heartbeat_before ]]
retire_updater
printf '%s\n' 'ok: installed systemd worker stays active and reports a fresh heartbeat through the real Docker panel'

printf '%s\n' 'All real Docker upgrade checks passed.'
