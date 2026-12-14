import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { UpdateJobStore } from "../src/services/update-job-store.js";

const source = fileURLToPath(new URL("../", import.meta.url));
const bash = process.platform === "win32" ? join(dirname(dirname(execFileSync("where.exe", ["git.exe"], { encoding: "utf8" }).split(/\r?\n/)[0])), "bin/bash.exe") : "/bin/bash";
function script(path, text) { writeFileSync(path, text); chmodSync(path, 0o700); }

function fixture(t, mode) {
  const root = mkdtempSync(join(tmpdir(), "web-worker-")), bin = join(root, "bin"), data = join(root, "data");
  for (const dir of [bin, data, join(root, "scripts"), join(root, "src/services"), join(root, "src/lib")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  for (const path of ["scripts/deployment-common.sh", "scripts/web-update-agent.sh", "scripts/web-update-common.sh", "src/services/update-job-store.js", "src/lib/http-error.js"]) copyFileSync(join(source, path), join(root, path));
  writeFileSync(join(root, ".gitignore"), ".env*\n.web-update/\ndata/\nbackups/\nbin/\ncommands.log\n");
  writeFileSync(join(root, ".env.image"), "PANEL_IMAGE=sha256:" + "a".repeat(64) + "\n");
  writeFileSync(join(root, "compose.yaml"), "services: {}\n");
  script(join(root, "scripts/panel.sh"), "#!/bin/bash\nprintf 'panel %s\\n' \"$1\" >> commands.log\n");
  script(join(root, "scripts/upgrade.sh"), `#!/bin/bash
set -eu
[[ $1 == --web-job && $2 =~ ^[0-9a-f-]{36}$ ]]
printf 'upgrade %s\\n' "$2" >> commands.log
source scripts/web-update-common.sh
web_update_bridge stage "$2" backing_up
if [[ $FIXTURE_MODE == rollback ]]; then
  touch ".web-update/$2.stopped"
  mkdir -p "backups/web-$2/data" "backups/web-$2/key"
  printf database > "backups/web-$2/data/panel.sqlite"
  printf key > "backups/web-$2/key/secret.key"
  cp .env.image .env.install "backups/web-$2/"
  touch "backups/web-$2/complete"
  exit 1
fi
[[ $FIXTURE_MODE != preflight-failure ]]
web_update_bridge stage "$2" building
web_update_bridge stage "$2" restarting
`);
  script(join(bin, "docker"), `#!/bin/bash
set -eu
if command -v cygpath >/dev/null 2>&1; then FIXTURE_ROOT=$(cygpath -u "$FIXTURE_ROOT"); fi
printf 'docker' >> "$FIXTURE_ROOT/commands.log"
printf ' %q' "$@" >> "$FIXTURE_ROOT/commands.log"
printf '\\n' >> "$FIXTURE_ROOT/commands.log"
case "$1" in
  ps) printf fixture-container ;;
  inspect) printf fixture-data ;;
  exec) shift 4; node "$FIXTURE_ROOT/src/services/update-job-store.js" "$@" ;;
  run)
    while [[ $1 != /app/src/services/update-job-store.js ]]; do shift; done
    shift; node "$FIXTURE_ROOT/src/services/update-job-store.js" "$@"
    ;;
  compose) printf restored >> "$FIXTURE_ROOT/commands.log" ;;
  *) exit 91 ;;
esac
`);
  if (process.platform === "win32") script(join(bin, "flock"), "#!/bin/bash\nexit 0\n");
  for (const args of [["init", "-q", "--template="], ["config", "user.name", "Update fixture"], ["config", "user.email", "fixture@example.invalid"], ["add", "."], ["commit", "-qm", "Worker fixture"]]) execFileSync("git", args, { cwd: root, stdio: "ignore" });
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  writeFileSync(join(root, ".env.install"), `PANEL_INSTALL_MODE=local\nPANEL_HTTPS_PORT=8443\nPANEL_DOMAIN=\nPANEL_ALLOWED_CIDRS=\nPANEL_INSTALL_REVISION=${revision}\n`);
  const store = new UpdateJobStore({ directory: join(data, ".web-updates") });
  store.heartbeat(); const job = store.enqueue();
  const result = spawnSync(bash, ["scripts/web-update-agent.sh", "--once"], { cwd: root, encoding: "utf8", env: { ...process.env, PATH: bin + (process.platform === "win32" ? ";" : ":") + process.env.PATH, DATA_DIR: data, FIXTURE_ROOT: root, FIXTURE_MODE: mode }, timeout: 30000 });
  assert.equal(result.status, 0, result.stdout + result.stderr + "\n" + (result.error || ""));
  return { root, store, job, log: readFileSync(join(root, "commands.log"), "utf8"), owner: createHash("sha256").update(root).digest("hex") };
}

test("the host worker claims a data-only job and records successful completion", t => {
  const { store, job, log } = fixture(t, "success");
  assert.equal(store.getStatus().job.id, job.id);
  assert.equal(store.getStatus().job.status, "succeeded");
  assert.match(log, /--network none/);
  assert.doesNotMatch(log, /docker.sock|--privileged/);
});

test("failed preflight never stops or restores a running installation", t => {
  const { store, log } = fixture(t, "preflight-failure");
  assert.equal(store.getStatus().job.status, "failed");
  assert.doesNotMatch(log, /panel stop|panel start|restored/);
});

test("a failed stopped upgrade restores the paired data and restarts the original installation", t => {
  const { store, log } = fixture(t, "rollback");
  assert.equal(store.getStatus().job.status, "rolled_back");
  assert.match(log, /panel stop/);
  assert.match(log, /panel start/);
  assert.match(log, /panel apply/);
  assert.match(log, /restored/);
  assert.match(log, /panel.sqlite/);
  assert.match(log, /secret.key/);
});
