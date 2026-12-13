import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const deployment = readFileSync(new URL("../DEPLOYMENT.md", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const installedImage = `sha256:${"a".repeat(64)}`;
const builtImage = `sha256:${"b".repeat(64)}`;

function bashPath() {
  if (process.platform !== "win32") return "/bin/bash";

  const gitPath = execFileSync("where.exe", ["git.exe"], { encoding: "utf8" })
    .split(/\r?\n/)
    .find((candidate) => candidate.trim());
  const candidate = join(dirname(dirname(gitPath.trim())), "bin", "bash.exe");
  return existsSync(candidate) ? candidate : "bash.exe";
}

function runGit(cwd, args) {
  execFileSync("git", args, { cwd, stdio: "ignore" });
}

function executable(path, contents) {
  writeFileSync(path, contents, "utf8");
  chmodSync(path, 0o700);
}

function shellBlock(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing document section: ${marker}`);
  const openFence = source.indexOf("```bash\n", start);
  assert.notEqual(openFence, -1, `missing bash block after ${marker}`);
  const closeFence = source.indexOf("\n```", openFence + 8);
  assert.notEqual(closeFence, -1, `missing closing fence after ${marker}`);
  return source.slice(openFence + 8, closeFence);
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "about-deployment-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repository = join(root, "repository");
  const upstream = join(root, "upstream.git");
  const bin = join(root, "bin");
  const evidence = join(root, "evidence");
  mkdirSync(repository);
  mkdirSync(bin);
  mkdirSync(evidence);

  runGit(root, ["init", "--bare", upstream]);
  runGit(repository, ["init", "--initial-branch=main"]);
  runGit(repository, ["config", "user.name", "Deployment test"]);
  runGit(repository, ["config", "user.email", "deployment-test@example.invalid"]);
  writeFileSync(join(repository, ".gitignore"), ".env.image\n.env.image.*\n.env.install\nbackups/\ncompose.override.yaml\ncompose.override.yml\n");
  writeFileSync(join(repository, "README.md"), "baseline\n");
  writeFileSync(join(repository, "compose.yaml"), "services: {}\n");
  writeFileSync(join(repository, "compose.https.yaml"), "services: {}\n");
  mkdirSync(join(repository, "scripts"));
  writeFileSync(join(repository, "scripts", "build-hardened.sh"), `printf '%s\\n' 'PANEL_IMAGE=${builtImage}' > .env.image\n`);
  runGit(repository, ["add", "."]);
  runGit(repository, ["commit", "-m", "baseline"]);
  runGit(repository, ["remote", "add", "origin", "https://github.com/bobvhfhh/liangyi-network.git"]);
  runGit(repository, ["push", upstream, "main"]);
  writeFileSync(join(repository, "README.md"), "updated\n");
  runGit(repository, ["commit", "-am", "upstream update"]);
  runGit(repository, ["push", upstream, "main"]);
  runGit(repository, ["reset", "--hard", "HEAD^"]);
  writeFileSync(join(repository, ".env.image"), `PANEL_IMAGE=${installedImage}\n`);

  const dockerLog = join(evidence, "docker.log");
  const fetchLog = join(evidence, "fetch.log");
  const shellLog = join(evidence, "shell.log");
  executable(join(bin, "docker"), `#!/bin/sh
printf 'docker %s domain=%s allow=%s\\n' "$*" "\${PANEL_DOMAIN:-}" "\${PANEL_ALLOWED_CIDRS:-}" >> "$DOCKER_LOG"
if [ "$1" = image ] && [ "$2" = inspect ]; then
  [ "\${FIXTURE_MISSING_PIN:-}" != true ] || exit 1
  exit 0
fi
image_from_file=''
while [ "$#" -gt 0 ]; do
  if [ "$1" = --env-file ]; then
    shift
    [ -f "$1" ] || { printf 'missing env file: %s\\n' "$1" >&2; exit 72; }
    case "$1" in */.env.image) image_from_file=$(sed -n 's/^PANEL_IMAGE=//p' "$1") ;; esac
  elif [ "$1" = run ] || [ "$1" = up ]; then
    printf '%s image=%s\\n' "$1" "\${PANEL_IMAGE-$image_from_file}" >> "$DOCKER_LOG"
    break
  fi
  shift
done
`);
  executable(join(bin, "sh"), `#!/bin/sh
printf 'sh %s\\n' "$*" >> "$SHELL_LOG"
exec /usr/bin/sh "$@"
`);

  const publicUpgrade = join(evidence, "upgrade-public.sh");
  const publicRollback = join(evidence, "rollback-public.sh");
  const localUpgrade = join(evidence, "upgrade-local.sh");
  const localRollback = join(evidence, "rollback-local.sh");
  writeFileSync(publicUpgrade, shellBlock(deployment, "#### 公网 HTTPS"));
  writeFileSync(publicRollback, shellBlock(deployment, "公网回退命令："));
  writeFileSync(localUpgrade, shellBlock(deployment, "#### 本地 HTTPS"));
  writeFileSync(localRollback, shellBlock(deployment, "本地回退命令："));

  return {
    repository,
    upstream,
    dockerLog,
    fetchLog,
    shellLog,
    publicUpgrade,
    publicRollback,
    localUpgrade,
    localRollback,
    env: {
      ...process.env,
      FIXTURE_BIN: bin,
      UPGRADE_TEST_UPSTREAM: upstream,
      DOCKER_LOG: dockerLog,
      FETCH_LOG: fetchLog,
      SHELL_LOG: shellLog,
      PANEL_IMAGE: `sha256:${"f".repeat(64)}`,
      PANEL_DOMAIN: "panel.example.test",
      PANEL_ALLOWED_CIDRS: "192.0.2.10/32",
    },
  };
}

function runBlock(fixtureValue, block, { trace = false } = {}) {
  const pathSetup = process.platform === "win32"
    ? 'export PATH="$(cygpath -u "$FIXTURE_BIN"):$PATH"'
    : 'export PATH="$FIXTURE_BIN:$PATH"';
  const harness = `${pathSetup}
${trace ? "set -x\n" : ""}
git() {
  if [ "\${1:-}" = fetch ]; then
    printf 'git %s\\n' "$*" >> "$FETCH_LOG"
    shift
    shift
    upstream_path="$UPGRADE_TEST_UPSTREAM"
    if command -v cygpath >/dev/null 2>&1; then upstream_path="file:///$(cygpath -m "$upstream_path")"; fi
    printf 'path=%s\\n' "$upstream_path" >> "$FETCH_LOG"
    command git fetch "$upstream_path" "$@"
  else
    command git "$@"
  fi
}
source "$BLOCK_FILE"
`;
  return spawnSync(bashPath(), ["-c", harness], {
    cwd: fixtureValue.repository,
    env: { ...fixtureValue.env, BLOCK_FILE: block },
    encoding: "utf8",
    timeout: 15_000,
  });
}

test("public manual upgrade and rollback work without installer env file", (t) => {
  const testFixture = fixture(t);

  const upgrade = runBlock(testFixture, testFixture.publicUpgrade);

  assert.equal(upgrade.status, 0, upgrade.stderr);
  assert.equal(readFileSync(join(testFixture.repository, "README.md"), "utf8").trim(), "updated");
  assert.doesNotMatch(readFileSync(testFixture.dockerLog, "utf8"), /\.env\.install/);
  assert.match(readFileSync(testFixture.dockerLog, "utf8"), /compose\.https\.yaml/);
  assert.match(readFileSync(testFixture.dockerLog, "utf8"), /domain=panel\.example\.test allow=192\.0\.2\.10\/32/);
  const backup = readdirSync(join(testFixture.repository, "backups"))[0];
  assert.equal(existsSync(join(testFixture.repository, "backups", backup, ".env.install")), false);
  const settings = readFileSync(join(testFixture.repository, "backups", backup, "manual.env"), "utf8");
  assert.match(settings, /^PANEL_DOMAIN=panel\.example\.test$/m);
  assert.ok(settings.includes(`PANEL_ALLOWED_CIDRS=${testFixture.env.PANEL_ALLOWED_CIDRS}\n`));

  writeFileSync(testFixture.dockerLog, "");
  const rollback = runBlock(testFixture, testFixture.publicRollback);

  assert.equal(rollback.status, 0, rollback.stderr);
  assert.doesNotMatch(readFileSync(testFixture.dockerLog, "utf8"), /\.env\.install/);
  assert.match(readFileSync(testFixture.dockerLog, "utf8"), /compose\.https\.yaml/);
  assert.match(readFileSync(testFixture.dockerLog, "utf8"), /backups\/[^ ]+\/manual\.env/);
});

test("manual upgrade rejects tracked backups before fetch or Docker calls", (t) => {
  const testFixture = fixture(t);
  mkdirSync(join(testFixture.repository, "backups"));
  writeFileSync(join(testFixture.repository, "backups", "tracked.txt"), "tracked backup\n");
  runGit(testFixture.repository, ["add", "-f", "backups/tracked.txt"]);
  runGit(testFixture.repository, ["commit", "-m", "track backup fixture"]);

  const result = runBlock(testFixture, testFixture.localUpgrade, { trace: true });

  assert.notEqual(result.status, 0);
  assert.equal(existsSync(testFixture.fetchLog), false);
  assert.equal(existsSync(testFixture.dockerLog), false);
  assert.match(result.stderr, /git ls-files -- compose\.override\.yaml compose\.override\.yml backups/);
  assert.doesNotMatch(result.stderr, /git fetch|docker compose/);
});

for (const mode of ["local", "public"]) {
  test(`${mode} manual upgrade rejects a symlink image pin before fetch or Docker calls`, {
    skip: process.platform === "win32",
  }, (t) => {
    const testFixture = fixture(t);
    writeFileSync(join(testFixture.repository, ".env.image.target"), `PANEL_IMAGE=${installedImage}\n`);
    rmSync(join(testFixture.repository, ".env.image"));
    symlinkSync(".env.image.target", join(testFixture.repository, ".env.image"));

    const result = runBlock(testFixture, testFixture[`${mode}Upgrade`]);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /镜像配置必须是普通文件/);
    assert.equal(existsSync(testFixture.fetchLog), false);
    assert.equal(existsSync(testFixture.dockerLog), false);
    assert.equal(existsSync(join(testFixture.repository, "backups")), false);
  });

  test(`${mode} manual upgrade and rollback use the correct image despite a shell override`, (t) => {
    const testFixture = fixture(t);
    const upgrade = runBlock(testFixture, testFixture[`${mode}Upgrade`]);
    assert.equal(upgrade.status, 0, upgrade.stderr);
    const rollback = runBlock(testFixture, testFixture[`${mode}Rollback`]);
    assert.equal(rollback.status, 0, rollback.stderr);

    const log = readFileSync(testFixture.dockerLog, "utf8");
    assert.deepEqual(log.match(/^(?:run|up) image=.*$/gm), [
      `run image=${installedImage}`, `run image=${installedImage}`,
      `up image=${builtImage}`, `up image=${builtImage}`,
      `up image=${installedImage}`,
    ]);
  });

  test(`${mode} manual upgrade rejects an unavailable image pin before fetch or Docker Compose`, (t) => {
    const testFixture = fixture(t);
    testFixture.env.FIXTURE_MISSING_PIN = "true";
    const result = runBlock(testFixture, testFixture[`${mode}Upgrade`]);

    assert.notEqual(result.status, 0);
    const dockerLog = readFileSync(testFixture.dockerLog, "utf8");
    assert.ok(dockerLog.includes(`docker image inspect ${installedImage}`));
    assert.doesNotMatch(dockerLog, /docker compose/);
    assert.equal(existsSync(testFixture.fetchLog), false);
    assert.equal(existsSync(join(testFixture.repository, "backups")), false);
  });
}

test("deployment shell blocks pass Bash syntax validation", () => {
  const blocks = [...deployment.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]);
  assert.ok(blocks.length > 0);

  for (const [index, block] of blocks.entries()) {
    const result = spawnSync(bashPath(), ["-n"], { input: block, encoding: "utf8" });
    assert.equal(result.status, 0, `Bash block ${index + 1}: ${result.stderr}`);
  }
});
