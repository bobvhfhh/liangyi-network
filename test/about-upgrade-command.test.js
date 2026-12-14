import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { upgradeCommand } from "../src/services/about-service.js";
const upgradeScript = readFileSync(new URL("../scripts/upgrade.sh", import.meta.url), "utf8");

const targetRevision = "0123456789abcdef0123456789abcdef01234567";
const fixtureImage = `sha256:${"a".repeat(64)}`;

function bashPath() {
  if (process.platform !== "win32") return "/bin/bash";

  const gitPath = execFileSync("where.exe", ["git.exe"], { encoding: "utf8" })
    .split(/\r?\n/)
    .find((candidate) => candidate.trim());
  const candidate = join(dirname(dirname(gitPath.trim())), "bin", "bash.exe");
  if (existsSync(candidate)) return candidate;
  return "bash.exe";
}

function executable(path, contents) {
  writeFileSync(path, contents, "utf8");
  chmodSync(path, 0o700);
}

function fixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), "about-upgrade-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const scripts = join(root, "scripts");
  mkdirSync(bin);
  mkdirSync(scripts);
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, ".env.image"), `PANEL_IMAGE=${fixtureImage}\n`);
  writeFileSync(join(root, "compose.yaml"), "services:\n  panel:\n    environment:\n      SECRET_KEY_PATH: /run/panel-key/secret.key\n");
  writeFileSync(join(root, "compose.https.yaml"), "services: {}\n");
  writeFileSync(join(root, "panel.env"), "");
  writeFileSync(join(root, ".env.install"), overrides.FIXTURE_INSTALL_MODE === "public"
    ? "PANEL_INSTALL_MODE=public\nPANEL_DOMAIN=panel.example.test\nPANEL_ALLOWED_CIDRS=192.0.2.10\n"
    : "PANEL_INSTALL_MODE=local\n");
  const log = join(root, "upgrade.log");
  const dataDir = join(root, "data");
  mkdirSync(dataDir);
  writeFileSync(join(dataDir, "panel.sqlite"), "sqlite fixture\n");
  writeFileSync(join(dataDir, "secret.key"), "volume secret fixture\n");
  if (overrides.FIXTURE_WITH_WAL) {
    writeFileSync(join(dataDir, "panel.sqlite-wal"), "wal fixture\n");
    writeFileSync(join(dataDir, "panel.sqlite-shm"), "shm fixture\n");
  }
  let fixtureDbPath = "";
  let fixtureKeyPath = "";
  if (overrides.FIXTURE_DB_PATH) {
    fixtureDbPath = join(root, overrides.FIXTURE_DB_PATH);
    mkdirSync(dirname(fixtureDbPath), { recursive: true });
    writeFileSync(fixtureDbPath, "custom sqlite fixture\n");
  }
  if (overrides.FIXTURE_KEY_PATH) {
    fixtureKeyPath = join(root, overrides.FIXTURE_KEY_PATH);
    mkdirSync(dirname(fixtureKeyPath), { recursive: true });
    writeFileSync(fixtureKeyPath, "custom secret fixture\n");
  }
  const gitScript = `#!/bin/sh
printf 'git %s\\n' "$*" >> "$UPGRADE_LOG"
case "$*" in
  'rev-parse --show-toplevel') pwd ;;
  'status --porcelain=v1 --untracked-files=all') [ "${"${FIXTURE_DIRTY:-}"}" = true ] && printf '%s\\n' ' M README.md' || : ;;
  'branch --show-current') printf '%s\\n' "${"${FIXTURE_BRANCH:-main}"}" ;;
  remote) printf '%s\\n' publication ;;
  'remote get-url publication') printf '%s\\n' "${"${FIXTURE_REMOTE_URL:-https://github.com/bobvhfhh/liangyi-network.git}"}" ;;
  'fetch --quiet publication main') : ;;
  'rev-parse --verify FETCH_HEAD^{commit}') printf '%s\\n' "${"${FIXTURE_TARGET_REVISION:-${targetRevision}}"}" ;;
  'merge-base --is-ancestor HEAD ${targetRevision}') [ "${"${FIXTURE_NOT_ANCESTOR:-}"}" != true ] ;;
  'merge --ff-only ${targetRevision}') : ;;
  *) printf 'unexpected git call: %s\\n' "$*" >&2; exit 90 ;;
esac
`;
  const dockerScript = `#!/bin/sh
printf 'docker %s\\n' "$*" >> "$UPGRADE_LOG"
printf 'owner=%s\\n' "\${PANEL_INSTALL_OWNER:-}" >> "$UPGRADE_LOG"
printf 'panel_image=%s\\n' "\${PANEL_IMAGE:-}" >> "$UPGRADE_LOG"
if [ "$1" = image ] && [ "$2" = inspect ]; then
  [ "\${FIXTURE_MISSING_PIN:-}" != true ] || exit 1
  exit 0
fi
mount=''
previous=''
for argument do
  if [ "$previous" = -v ]; then mount=$argument; fi
  previous=$argument
done
case "$*" in
  *' run --rm --no-deps --entrypoint /bin/sh panel -c '*)
    docker_arguments=$*
    probe_script=
    while [ "$#" -gt 0 ]; do
      if [ "$1" = -c ]; then shift; probe_script=$1; break; fi
      shift
    done
    [ -n "$probe_script" ] || { printf '%s\\n' 'missing environment probe script' >&2; exit 93; }
    if grep -Eq '(^|[[:space:]-])PANEL_SECRET_KEY([:=[:space:]]|$)' "$PWD/compose.yaml" "$PWD/.env.install" "$PWD/.env.image" "$PWD/panel.env" 2>/dev/null; then PANEL_SECRET_KEY=fixture-secret-value; export PANEL_SECRET_KEY; fi
    case "$docker_arguments" in *compose.https.yaml*) if grep -Eq '(^|[[:space:]-])PANEL_SECRET_KEY([:=[:space:]]|$)' "$PWD/compose.https.yaml" 2>/dev/null; then PANEL_SECRET_KEY=fixture-secret-value; export PANEL_SECRET_KEY; fi ;; esac
    sh -c "$probe_script"
    ;;
  *' run '*panel*)
    backup=
    backup_script=
    case "$mount" in *:/backup) backup=\${mount%:/backup} ;; esac
    while [ "$#" -gt 0 ]; do
      case "$1" in
        -c) shift; backup_script=$1 ;;
        -e) shift; case "$1" in BACKUP_UID=*) BACKUP_UID=\${1#*=}; export BACKUP_UID ;; BACKUP_GID=*) BACKUP_GID=\${1#*=}; export BACKUP_GID ;; esac ;;
      esac
      shift
    done
    [ -n "$backup" ] && [ -n "$backup_script" ] || { printf '%s\\n' 'missing backup arguments' >&2; exit 91; }
    if command -v cygpath >/dev/null 2>&1; then
      BACKUP_ROOT=$(cygpath -u "$backup")
      DATA_DIR=$(cygpath -u "$FIXTURE_DATA_DIR")
    else
      BACKUP_ROOT=$backup
      DATA_DIR=$FIXTURE_DATA_DIR
    fi
    export BACKUP_ROOT DATA_DIR
    if [ -n "${"${FIXTURE_DB_PATH:-}"}" ]; then SQLITE_PATH=$FIXTURE_DB_PATH; export SQLITE_PATH; fi
    if [ -n "${"${FIXTURE_KEY_PATH:-}"}" ]; then SECRET_KEY_PATH=$FIXTURE_KEY_PATH; export SECRET_KEY_PATH; fi
    if [ "${"${FIXTURE_OMIT_DB:-}"}" = true ]; then rm -f "$DATA_DIR/panel.sqlite"; fi
    if [ "${"${FIXTURE_OMIT_KEY:-}"}" = true ]; then rm -f "$DATA_DIR/secret.key"; fi
    translated_script=$(printf '%s' "$backup_script" | sed 's#/backup#\${BACKUP_ROOT}#g')
    sh -c "$translated_script"
    ;;
  *) printf 'unexpected docker call: %s\\n' "$*" >&2; exit 92 ;;
esac
`;
  executable(join(bin, "git"), gitScript);
  executable(join(bin, "docker"), dockerScript);
  executable(join(scripts, "upgrade.sh"), upgradeScript);
  executable(join(scripts, "panel.sh"), "#!/bin/sh\nprintf 'panel %s owner=%s\\n' \"$*\" \"${PANEL_INSTALL_OWNER:-}\" >> \"$UPGRADE_LOG\"\n");
  executable(join(scripts, "build-hardened.sh"), "#!/bin/sh\nprintf '%s\\n' build >> \"$UPGRADE_LOG\"\n");
  return {
    root,
    log,
    imagePin: fixtureImage,
    env: {
      ...process.env,
      FIXTURE_BIN: bin,
      FIXTURE_DATA_DIR: dataDir,
      FIXTURE_DB_PATH: fixtureDbPath,
      FIXTURE_KEY_PATH: fixtureKeyPath,
      UPGRADE_LOG: log,
      FIXTURE_TARGET_REVISION: targetRevision,
      ...overrides,
    },
  };
}

function runUpgrade(fixtureValue) {
  const pathSetup = process.platform === "win32"
    ? `export PATH="$(cygpath -u "$FIXTURE_BIN"):$PATH"`
    : `export PATH="$FIXTURE_BIN:$PATH"`;
  return spawnSync(bashPath(), ["-c", `${pathSetup}\n${upgradeCommand}`], {
    cwd: fixtureValue.root,
    env: fixtureValue.env,
    encoding: "utf8",
    timeout: 15_000,
  });
}

test("installer upgrade creates a verified backup before merging and restarting", (t) => {
  const hostImageOverride = `sha256:${"f".repeat(64)}`;
  const testFixture = fixture(t, { FIXTURE_WITH_WAL: true, PANEL_IMAGE: hostImageOverride });

  const result = runUpgrade(testFixture);

  assert.equal(result.status, 0, result.stderr);
  const backupName = readdirSync(join(testFixture.root, "backups"))[0];
  const backup = join(testFixture.root, "backups", backupName);
  assert.match(backupName, /^\d{8}-\d{6}Z$/);
  assert.equal(readFileSync(join(backup, "data", "panel.sqlite"), "utf8"), "sqlite fixture\n");
  assert.equal(readFileSync(join(backup, "data", "panel.sqlite-wal"), "utf8"), "wal fixture\n");
  assert.equal(readFileSync(join(backup, "data", "panel.sqlite-shm"), "utf8"), "shm fixture\n");
  assert.equal(readFileSync(join(backup, "key", "secret.key"), "utf8"), "volume secret fixture\n");
  assert.equal(readFileSync(join(backup, ".env.image"), "utf8"), `PANEL_IMAGE=${testFixture.imagePin}\n`);
  assert.equal(readFileSync(join(backup, ".env.install"), "utf8"), "PANEL_INSTALL_MODE=local\n");
  const log = readFileSync(testFixture.log, "utf8");
  const orderedSteps = ["git fetch", "--entrypoint /bin/sh panel -c", "panel stop", "run --rm --no-deps --user 0", "git merge --ff-only", "build", "panel start", "panel apply"];
  let previousIndex = -1;
  for (const step of orderedSteps) {
    const index = log.indexOf(step);
    assert.ok(index > previousIndex, `expected ${step} after previous step in:\n${log}`);
    previousIndex = index;
  }
  assert.match(log, /git remote get-url publication/);
  const pinCheck = log.indexOf(`docker image inspect ${testFixture.imagePin}\n`);
  assert.ok(pinCheck >= 0);
  assert.ok(pinCheck < log.indexOf("git fetch"));
  assert.doesNotMatch(log, new RegExp(hostImageOverride));
  assert.ok(log.split("\n").filter((line) => line.startsWith("panel_image=")).every((line) => line === `panel_image=${testFixture.imagePin}`));
  const physicalRoot = execFileSync(bashPath(), ["-c", "pwd -P"], { cwd: testFixture.root, encoding: "utf8" }).trim();
  const expectedOwner = createHash("sha256").update(physicalRoot).digest("hex");
  const dockerOwners = log.split("\n").filter((line) => line.startsWith("owner="));
  assert.equal(dockerOwners.length, 3);
  assert.ok(dockerOwners.every((line) => line === `owner=${expectedOwner}`));
  for (const command of ["stop", "start", "apply"]) {
    assert.ok(log.includes(`panel ${command} owner=${expectedOwner}\n`));
  }
  assert.doesNotMatch(log, /git pull/);
  if (process.platform !== "win32") {
    assert.equal(statSync(backup).mode & 0o777, 0o700);
    assert.equal(statSync(join(backup, ".env.install")).mode & 0o777, 0o600);
    assert.equal(statSync(join(backup, "data", "panel.sqlite-wal")).mode & 0o777, 0o600);
    assert.equal(statSync(join(backup, "data", "panel.sqlite-shm")).mode & 0o777, 0o600);
  }
});

test("installer upgrade rejects an unavailable image pin before fetch, backup, or shutdown", (t) => {
  const unavailableImage = `sha256:${"b".repeat(64)}`;
  const testFixture = fixture(t, {
    FIXTURE_MISSING_PIN: "true",
    PANEL_IMAGE: `sha256:${"f".repeat(64)}`,
  });
  writeFileSync(join(testFixture.root, ".env.image"), `PANEL_IMAGE=${unavailableImage}\n`);

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /固定镜像不可用/);
  const log = readFileSync(testFixture.log, "utf8");
  assert.match(log, new RegExp(`docker image inspect ${unavailableImage}\\n`));
  assert.doesNotMatch(log, /git fetch|docker compose|panel stop|git merge|build/);
  assert.equal(readdirSync(testFixture.root).includes("backups"), false);
  assert.equal(readFileSync(join(testFixture.root, ".env.image"), "utf8"), `PANEL_IMAGE=${unavailableImage}\n`);
});

test("installer upgrade rejects a symlink image pin before fetch, backup, or shutdown", {
  skip: process.platform === "win32",
}, (t) => {
  const testFixture = fixture(t);
  writeFileSync(join(testFixture.root, ".env.image.target"), `PANEL_IMAGE=${fixtureImage}\n`);
  rmSync(join(testFixture.root, ".env.image"));
  symlinkSync(".env.image.target", join(testFixture.root, ".env.image"));

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /普通文件/);
  const log = readFileSync(testFixture.log, "utf8");
  assert.doesNotMatch(log, /docker image inspect|git fetch|docker compose|panel stop|git merge|build/);
  assert.equal(readdirSync(testFixture.root).includes("backups"), false);
});

test("public installer backup runs with the HTTPS Compose override", (t) => {
  const testFixture = fixture(t, { FIXTURE_INSTALL_MODE: "public" });

  const result = runUpgrade(testFixture);

  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(testFixture.log, "utf8"), /-f .*compose\.https\.yaml run/);
});

test("installer backup follows custom database and key paths", (t) => {
  const testFixture = fixture(t, {
    FIXTURE_DB_PATH: join("custom", "panel.sqlite"),
    FIXTURE_KEY_PATH: join("secrets", "panel.key"),
  });
  const result = runUpgrade(testFixture);
  assert.equal(result.status, 0, result.stderr);
  const backupName = readdirSync(join(testFixture.root, "backups"))[0];
  const backup = join(testFixture.root, "backups", backupName);
  assert.equal(readFileSync(join(backup, "data", "panel.sqlite"), "utf8"), "custom sqlite fixture\n");
  assert.equal(readFileSync(join(backup, "key", "secret.key"), "utf8"), "custom secret fixture\n");
});

test("installer upgrade rejects another GitHub remote before stopping the panel", (t) => {
  const testFixture = fixture(t, { FIXTURE_REMOTE_URL: "https://github.com/baize-projects/network.git" });

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  const log = readFileSync(testFixture.log, "utf8");
  assert.match(log, /git remote get-url publication/);
  assert.doesNotMatch(log, /panel stop|docker compose|git merge/);
});

test("installer upgrade rejects a dirty checkout before stopping the panel", (t) => {
  const testFixture = fixture(t, { FIXTURE_DIRTY: "true" });

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  const log = readFileSync(testFixture.log, "utf8");
  assert.match(log, /git status --porcelain/);
  assert.doesNotMatch(log, /panel stop|docker compose|git merge/);
});

test("installer upgrade rejects a non-main checkout before stopping the panel", (t) => {
  const testFixture = fixture(t, { FIXTURE_BRANCH: "codex/local-feature" });

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  const log = readFileSync(testFixture.log, "utf8");
  assert.match(log, /git branch --show-current/);
  assert.doesNotMatch(log, /panel stop|docker compose|git merge/);
});

test("installer upgrade rejects a local Compose override before stopping the panel", (t) => {
  const testFixture = fixture(t);
  writeFileSync(join(testFixture.root, "compose.override.yaml"), "services: {}\n");

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  const log = readFileSync(testFixture.log, "utf8");
  assert.match(log, /git status --porcelain/);
  assert.doesNotMatch(log, /panel stop|docker compose|git merge/);
});

test("installer upgrade rejects the .yml Compose override before stopping the panel", (t) => {
  const testFixture = fixture(t);
  writeFileSync(join(testFixture.root, "compose.override.yml"), "services: {}\n");

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /compose\.override\.yml/);
  const log = readFileSync(testFixture.log, "utf8");
  assert.doesNotMatch(log, /panel stop|docker compose .* run .*--user 0|git merge --ff-only/);
});

test("installer upgrade rejects an inline PANEL_SECRET_KEY before stopping the panel", (t) => {
  const testFixture = fixture(t, { PANEL_SECRET_KEY: "fixture-inline-secret-with-more-than-thirty-two-characters" });

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stderr, /fixture-inline-secret/);
  assert.doesNotMatch(readFileSync(testFixture.log, "utf8"), /panel stop|docker compose|git merge/);
});

test("installer upgrade rejects inline PANEL_SECRET_KEY in Compose list syntax before stopping the panel", (t) => {
  const testFixture = fixture(t);
  writeFileSync(join(testFixture.root, "compose.yaml"), "services:\n  panel:\n    environment:\n      - PANEL_SECRET_KEY=fixture-secret-value\n");

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stderr, /fixture-secret-value/);
  assert.match(result.stderr, /PANEL_SECRET_KEY/);
  assert.match(readFileSync(testFixture.log, "utf8"), /docker compose .*test -z/);
  assert.doesNotMatch(readFileSync(testFixture.log, "utf8"), /panel stop|docker compose .* run .*--user 0|git merge --ff-only/);
});

test("installer upgrade rejects inline PANEL_SECRET_KEY in the public Compose overlay before stopping the panel", (t) => {
  const testFixture = fixture(t, { FIXTURE_INSTALL_MODE: "public" });
  writeFileSync(join(testFixture.root, "compose.https.yaml"), "services:\n  panel:\n    environment:\n      PANEL_SECRET_KEY: fixture-secret-value\n");

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stderr, /fixture-secret-value/);
  assert.match(result.stderr, /PANEL_SECRET_KEY/);
  assert.match(readFileSync(testFixture.log, "utf8"), /docker compose .*test -z/);
  assert.doesNotMatch(readFileSync(testFixture.log, "utf8"), /panel stop|docker compose .* run .*--user 0|git merge --ff-only/);
});

test("installer upgrade rejects PANEL_SECRET_KEY injected by a service env_file before stopping the panel", (t) => {
  const testFixture = fixture(t);
  writeFileSync(join(testFixture.root, "compose.yaml"), "services:\n  panel:\n    env_file: panel.env\n");
  writeFileSync(join(testFixture.root, "panel.env"), "PANEL_SECRET_KEY=fixture-secret-value\n");

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stderr, /fixture-secret-value/);
  assert.match(result.stderr, /PANEL_SECRET_KEY/);
  assert.match(readFileSync(testFixture.log, "utf8"), /docker compose .*test -z/);
  assert.doesNotMatch(readFileSync(testFixture.log, "utf8"), /panel stop|docker compose .* run .*--user 0|git merge --ff-only/);
});

test("installer upgrade stops before pull when the database or secret backup is absent", (t) => {
  const testFixture = fixture(t, { FIXTURE_OMIT_KEY: "true" });

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  const log = readFileSync(testFixture.log, "utf8");
  assert.match(log, /panel stop/);
  assert.match(log, /docker compose/);
  assert.doesNotMatch(log, /git merge --ff-only|^build$|panel start/m);
});

test("installer upgrade rejects an empty database backup before merging", (t) => {
  const testFixture = fixture(t, { FIXTURE_OMIT_DB: "true" });

  const result = runUpgrade(testFixture);

  assert.notEqual(result.status, 0);
  const log = readFileSync(testFixture.log, "utf8");
  assert.match(log, /docker compose/);
  assert.doesNotMatch(log, /git merge --ff-only|^build$|panel start/m);
});
