#!/usr/bin/env bash
set -euo pipefail
# Run only on the disposable Linux CI runner; keep retired units as evidence.
source_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
[[ -d /run/systemd/system && $(id -u) != 0 ]]
evidence=$(mktemp -d)
chmod 755 "$evidence"
installation="$evidence/installation"
mkdir -p "$installation/scripts" "$installation/src/services" "$evidence/bin"
cp "$source_dir/scripts/enable-web-updates.sh" "$installation/scripts/"
printf '// fixture\n' > "$installation/src/services/update-job-store.js"
printf config > "$installation/.env.install"
printf image > "$installation/.env.image"
cat > "$installation/scripts/web-update-ready.sh" <<'READY'
#!/usr/bin/env bash
test ! -f suppress-heartbeat && test -s worker-started
READY
cat > "$installation/scripts/web-update-agent.sh" <<'WORKER'
#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
printf '%s\n' "$(id -u)" > worker-started
exec sleep infinity
WORKER
digest=$(printf '%s' "$installation" | sha256sum)
unit="liangyi-updater-${digest:0:16}.service"
cleanup() {
  if [[ ${1:-0} != 0 ]]; then
    sudo systemctl status --no-pager "$unit" || :
    sudo journalctl --no-pager -u "$unit" -n 50 || :
  fi
  sudo systemctl disable --now "$unit" >/dev/null 2>&1 || :
  if sudo test -f "/etc/systemd/system/$unit"; then sudo mv "/etc/systemd/system/$unit" "$evidence/retired-$unit"; fi
  sudo systemctl daemon-reload
}
trap 'cleanup "$?"' EXIT
wait_marker() {
  for attempt in {1..30}; do
    if [[ -f "$installation/worker-started" ]] && [[ $(sudo cat "$installation/worker-started") == "$1" ]]; then return 0; fi
    sleep 1
  done
  return 1
}
bash "$installation/scripts/enable-web-updates.sh" --auto
wait_marker "$(id -u)"
[[ $(systemctl show --property User --value "$unit") == "$(id -u)" ]]
systemctl is-active --quiet "$unit"
sudo systemd-analyze verify "/etc/systemd/system/$unit"
printf '%s\n' 'ok: non-root auto setup registers a real systemd unit and starts it as the installation user'

sudo systemctl stop "$unit"
mv "$installation/worker-started" "$evidence/first-start-marker"
sudo bash "$installation/scripts/enable-web-updates.sh"
[[ $(systemctl show --property User --value "$unit") == "$(id -u)" ]]
wait_marker "$(id -u)"
printf '%s\n' 'ok: manual sudo setup preserves the owner of a normal installation'
sudo systemctl stop "$unit"
mv "$installation/worker-started" "$evidence/manual-start-marker"
sudo chown root:root "$installation/.env.install" "$installation/.env.image"
sudo chmod 600 "$installation/.env.install" "$installation/.env.image"
sudo bash "$installation/scripts/enable-web-updates.sh" --auto
wait_marker 0
[[ $(systemctl show --property User --value "$unit") == 0 ]]
printf '%s\n' 'ok: sudo installation uses the actual root installer and reads root-owned configuration'
touch "$installation/suppress-heartbeat"
if sudo bash "$installation/scripts/enable-web-updates.sh" > "$evidence/not-ready.log" 2>&1; then exit 1; fi
grep -q '尚未就绪' "$evidence/not-ready.log"
grep -q "sudo systemctl restart $unit" "$evidence/not-ready.log"
if grep -q '服务已就绪' "$evidence/not-ready.log"; then exit 1; fi
timeout 5 sudo bash "$installation/scripts/enable-web-updates.sh" --auto > "$evidence/active-auto.log" 2>&1
if grep -q '服务已就绪' "$evidence/active-auto.log"; then exit 1; fi
printf '%s\n' 'ok: active automatic setup returns without waiting for its own heartbeat or claiming readiness'
mv "$installation/suppress-heartbeat" "$evidence/suppressed-heartbeat-fixture"
printf '%s\n' 'ok: a running unit without a worker heartbeat is not reported as ready'
sudo systemctl stop "$unit"

# Both flags must be accepted, and an unreadable config must not register a unit.
sudo bash "$installation/scripts/enable-web-updates.sh" --auto --uid "$(id -u)"
[[ $(systemctl show --property User --value "$unit") == 0 ]]
printf '%s\n' 'ok: auto plus uid flags coexist and unreadable configuration is refused'

cat > "$evidence/bin/install" <<'INSTALL'
#!/usr/bin/env bash
exit 1
INSTALL
chmod 755 "$evidence/bin/install"
sudo env PATH="$evidence/bin:$PATH" bash "$installation/scripts/enable-web-updates.sh" --auto
if sudo env PATH="$evidence/bin:$PATH" bash "$installation/scripts/enable-web-updates.sh"; then exit 1; fi
printf '%s\n' 'ok: automatic setup failure cannot fail panel startup; explicit setup reports failure'
printf 'Systemd updater evidence: %s\n' "$evidence"
