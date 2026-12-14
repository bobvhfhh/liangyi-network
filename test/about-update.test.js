import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const upgradeScript = readFileSync(new URL("../scripts/upgrade.sh", import.meta.url), "utf8");

import { createApp } from "../src/app.js";
import { AboutService } from "../src/services/about-service.js";
import { createAboutController } from "../src/controllers/about-controller.js";
import { HttpError } from "../src/lib/http-error.js";
import { createApiRouter } from "../src/routes/api-routes.js";
import { state } from "../public/js/state.js";
import { createAboutActions } from "../public/js/actions/about-actions.js";
import { renderAboutView } from "../public/js/views/about-view.js";
import { bindEvents } from "../public/js/events.js";

test("about service exposes a fixed upgrade command and checks the pinned repository", async () => {
  const calls = [];
  const service = new AboutService({
    currentVersion: "0.1.1-hardened.14",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return Response.json({ version: "0.1.1-hardened.15" });
    },
  });

  const version = service.getVersion();
  assert.deepEqual({ version: version.version, repository: version.repository }, {
    version: "0.1.1-hardened.14",
    repository: "https://github.com/bobvhfhh/liangyi-network",
  });
  assert.match(upgradeScript, /set -eu/);
  assert.match(upgradeScript, /bash scripts\/panel\.sh stop/);
  assert.match(upgradeScript, /mkdir -p -m 700/);
  assert.match(upgradeScript, /git fetch --quiet/);
  assert.match(upgradeScript, /merge-base --is-ancestor HEAD/);
  assert.match(upgradeScript, /compose\.override\.yaml/);
  assert.match(upgradeScript, /compose\.override\.yml/);
  assert.match(upgradeScript, /PANEL_SECRET_KEY/);
  assert.match(upgradeScript, /docker compose/);
  assert.match(upgradeScript, /test -s .*panel\.sqlite/);
  assert.match(upgradeScript, /PANEL_SECRET_KEY_FILE:-\$\{SECRET_KEY_PATH:-\$data_dir\/secret\.key\}/);
  assert.match(upgradeScript, /git merge --ff-only/);
  assert.match(upgradeScript, /bash scripts\/panel\.sh apply/);
  assert.match(upgradeScript, /sh scripts\/build-hardened\.sh/);
  assert.equal(version.upgradeCommand, "bash scripts/upgrade.sh");
  const steps = upgradeScript.split("\n");
  assert.ok(steps.indexOf("git fetch --quiet \"$repo_remote\" main || fail '无法获取两仪 main，请检查网络和仓库权限。'") < steps.indexOf("bash scripts/panel.sh stop"));
  const composeConfigCheck = steps.findIndex((step) => step.startsWith("docker compose ") && step.includes(" run --rm --no-deps --entrypoint /bin/sh panel -c"));
  const composeBackup = steps.findIndex((step) => step.startsWith("docker compose ") && step.includes(" run --rm --no-deps --user 0 "));
  assert.notEqual(composeConfigCheck, -1);
  assert.ok(composeConfigCheck < steps.indexOf("bash scripts/panel.sh stop"));
  assert.ok(steps.indexOf("bash scripts/panel.sh stop") < composeBackup);
  const secretBackupCheck = upgradeScript.indexOf("test -s /backup/key/secret.key");
  assert.notEqual(secretBackupCheck, -1);
  assert.ok(secretBackupCheck < upgradeScript.indexOf("git merge --ff-only \"$target_revision\""));
  assert.ok(steps.indexOf("git merge --ff-only \"$target_revision\"") < steps.indexOf("sh scripts/build-hardened.sh"));

  const result = await service.checkForUpdate();
  assert.deepEqual(result, {
    currentVersion: "0.1.1-hardened.14",
    latestVersion: "0.1.1-hardened.15",
    updateAvailable: true,
    versionRelation: "behind",
    source: "https://raw.githubusercontent.com/bobvhfhh/liangyi-network/main/package.json",
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.redirect, "error");
});

test("about service returns a safe check failure without leaking upstream errors", async () => {
  const service = new AboutService({
    currentVersion: "0.1.1-hardened.14",
    fetchImpl: async () => { throw new Error("private upstream token"); },
  });

  await assert.rejects(service.checkForUpdate(), (error) => {
    assert.equal(error.message, "暂时无法检查更新");
    return true;
  });
});

test("about service rejects invalid upstream status, JSON and version values", async () => {
  const responses = [
    Response.json({ version: "0.1.1-hardened.16" }, { status: 503 }),
    new Response("not json", { headers: { "Content-Type": "application/json" } }),
    Response.json({ version: "main" }),
  ];

  for (const response of responses) {
    const service = new AboutService({ fetchImpl: async () => response });
    await assert.rejects(service.checkForUpdate(), { message: "暂时无法检查更新" });
  }
});

test("about service reports when the installed version is newer than GitHub main", async () => {
  const service = new AboutService({
    currentVersion: "0.1.1-hardened.15",
    fetchImpl: async () => Response.json({ version: "0.1.1-hardened.14" }),
  });

  assert.deepEqual(await service.checkForUpdate(), {
    currentVersion: "0.1.1-hardened.15",
    latestVersion: "0.1.1-hardened.14",
    updateAvailable: false,
    versionRelation: "ahead",
    source: "https://raw.githubusercontent.com/bobvhfhh/liangyi-network/main/package.json",
  });
});

test("about service aborts a stalled upstream request and clears the timeout", async () => {
  let aborted = false;
  const service = new AboutService({
    timeoutMs: 5,
    fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        aborted = true;
        reject(new Error("aborted"));
      }, { once: true });
    }),
  });

  await assert.rejects(service.checkForUpdate(), /暂时无法检查更新/);
  assert.equal(aborted, true);
});

test("about controller maps upstream update failures to a safe 502", async () => {
  const controller = createAboutController({
    aboutService: { checkForUpdate: async () => { throw new Error("private upstream token"); } },
  });

  await assert.rejects(controller.check(), (error) => {
    assert.equal(error instanceof HttpError, true);
    assert.equal(error.statusCode, 502);
    assert.equal(error.message, "暂时无法检查更新");
    return true;
  });
});

test("about update-check returns a safe HTTP error through createApp", async () => {
  const shared = new Proxy({}, { get: () => async () => ({ statusCode: 200, body: {} }) });
  const app = createApp({
    aboutController: createAboutController({ aboutService: { getVersion: () => ({}), checkForUpdate: async () => { throw new Error("private upstream token"); } } }),
    analyticsController: shared,
    automationController: shared,
    cacheSettingsController: shared,
    certificatesController: shared,
    cloudflareAccountService: { resolveSelectedAccountId: () => "", getCredentials: () => null },
    cloudflareClient: { withCredentials: (_credentials, callback) => callback() },
    credentialsController: shared,
    credentialSessionService: { getCredentials: () => ({ authenticated: true }) },
    developerResourcesController: shared,
    dnsRecordsController: shared,
    firewallRulesController: shared,
    freeDomainsController: shared,
    operationHistoryController: shared,
    operationHistoryService: { shouldRecord: () => false },
    pageRulesController: shared,
    panelAuthService: { getSetupState: () => ({ setupRequired: false }), isConfigured: () => true },
    speedDeployController: shared,
    saasController: shared,
    sslSettingsController: shared,
    workersController: shared,
    zonesController: shared,
    logger: { error() {} },
  });
  const response = { writeHead(statusCode) { this.statusCode = statusCode; }, end(body) { this.body = JSON.parse(body); } };

  await app({ method: "GET", url: "/api/about/update-check", headers: { host: "panel.test", origin: "http://panel.test" } }, response);

  assert.equal(response.statusCode, 502);
  assert.deepEqual(response.body, { error: "暂时无法检查更新" });
});

test("compareVersions orders numeric prerelease identifiers and release versions", async () => {
  const { compareVersions } = await import("../src/services/about-service.js");
  assert.equal(compareVersions("0.1.1-hardened.9", "0.1.1-hardened.15"), -1);
  assert.equal(compareVersions("0.1.1-hardened.15", "0.1.1"), -1);
  assert.equal(compareVersions("0.1.1", "0.1.1"), 0);
  assert.equal(compareVersions("invalid", "0.1.1"), 0);
});

test("about routes require the existing panel session and expose local metadata", async () => {
  const controller = createAboutController({
    aboutService: {
      getVersion: () => ({ version: "0.1.1-hardened.14" }),
      checkForUpdate: async () => ({ currentVersion: "0.1.1-hardened.14", latestVersion: "0.1.1-hardened.15", updateAvailable: true, versionRelation: "behind" }),
    },
  });
  const shared = new Proxy({}, { get: () => async () => ({ statusCode: 200, body: {} }) });
  const router = createApiRouter({
    aboutController: controller,
    analyticsController: shared,
    automationController: shared,
    cacheSettingsController: shared,
    certificatesController: shared,
    cloudflareAccountService: { resolveSelectedAccountId: () => "", getCredentials: () => null },
    cloudflareClient: { withCredentials: (_credentials, callback) => callback() },
    credentialsController: shared,
    credentialSessionService: { getCredentials: () => ({ authenticated: true }) },
    developerResourcesController: shared,
    dnsRecordsController: shared,
    firewallRulesController: shared,
    freeDomainsController: shared,
    operationHistoryController: shared,
    operationHistoryService: { shouldRecord: () => false },
    pageRulesController: shared,
    panelAuthService: { getSetupState: () => ({ setupRequired: false }), isConfigured: () => true },
    speedDeployController: shared,
    saasController: shared,
    sslSettingsController: shared,
    workersController: shared,
    zonesController: shared,
  });

  for (const [method, path, responseKey, expected] of [
    ["GET", "/api/about", "about", { version: "0.1.1-hardened.14" }],
    ["GET", "/api/about/update-check", "update", { currentVersion: "0.1.1-hardened.14", latestVersion: "0.1.1-hardened.15", updateAvailable: true, versionRelation: "behind" }],
  ]) {
    const request = { method, headers: { host: "panel.test", origin: "http://panel.test" } };
    const url = new URL(path, "http://panel.test");
    const handler = router.match(request, url);
    const result = await handler({ request, url });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body[responseKey], expected);
  }
});

test("about routes reject unauthenticated requests", async () => {
  const shared = new Proxy({}, { get: () => async () => ({ statusCode: 200, body: {} }) });
  const dependencies = {
    aboutController: createAboutController({ aboutService: { getVersion: () => ({}), checkForUpdate: async () => ({}) } }),
    analyticsController: shared,
    automationController: shared,
    cacheSettingsController: shared,
    certificatesController: shared,
    cloudflareAccountService: { resolveSelectedAccountId: () => "", getCredentials: () => null },
    cloudflareClient: { withCredentials: (_credentials, callback) => callback() },
    credentialsController: shared,
    credentialSessionService: { getCredentials: () => null },
    developerResourcesController: shared,
    dnsRecordsController: shared,
    firewallRulesController: shared,
    freeDomainsController: shared,
    operationHistoryController: shared,
    operationHistoryService: { shouldRecord: () => false },
    pageRulesController: shared,
    panelAuthService: { getSetupState: () => ({ setupRequired: false }), isConfigured: () => true },
    speedDeployController: shared,
    saasController: shared,
    sslSettingsController: shared,
    workersController: shared,
    zonesController: shared,
  };
  const router = createApiRouter(dependencies);

  for (const pathname of ["/api/about", "/api/about/update-check"]) {
    const request = { method: "GET", headers: { host: "panel.test", origin: "http://panel.test" } };
    const url = new URL(pathname, "http://panel.test");
    const result = await router.match(request, url)({ request, url });
    assert.equal(result.statusCode, 401, pathname);
  }
});

test("about view renders the current version and online update action", (t) => {
  const oldState = { ...state };
  t.after(() => Object.assign(state, oldState));
  Object.assign(state, {
    mainSection: "about",
    view: "domains",
    connected: true,
    about: {
      loading: false,
      current: { version: "0.1.1-hardened.14", repository: "https://github.com/bobvhfhh/liangyi-network", upgradeCommand: "git pull --ff-only origin main" },
      update: { latestVersion: "0.1.1-hardened.15", updateAvailable: true },
      error: "",
      notice: "",
    },
  });
  const app = {};
  globalThis.document = { querySelector: () => app };
  t.after(() => delete globalThis.document);

  renderAboutView();

  assert.match(app.innerHTML, /0\.1\.1-hardened\.14/);
  assert.match(app.innerHTML, /0\.1\.1-hardened\.15/);
  assert.match(app.innerHTML, /id="about-start-update"/);
  assert.doesNotMatch(app.innerHTML, /复制命令|id="about-upgrade-command"/);
  state.about.error = "暂时无法检查更新";
  renderAboutView();
  assert.match(app.innerHTML, /暂时无法检查更新/);

  state.about.update = { latestVersion: "0.1.1-hardened.14", updateAvailable: false, versionRelation: "ahead" };
  renderAboutView();
  assert.match(app.innerHTML, /上游版本/);
  assert.match(app.innerHTML, /当前版本高于上游版本/);
  assert.doesNotMatch(app.innerHTML, /当前已是最新版本（0\.1\.1-hardened\.14）/);
});

test("about view reports unavailable version metadata and offers a retry", (t) => {
  const oldState = { ...state };
  t.after(() => Object.assign(state, oldState));
  Object.assign(state, {
    mainSection: "about",
    view: "domains",
    connected: true,
    about: { loading: false, checking: false, current: null, update: null, error: "读取失败", notice: "" },
  });
  const app = {};
  const oldDocument = globalThis.document;
  globalThis.document = { querySelector: () => app };
  t.after(() => { globalThis.document = oldDocument; });

  renderAboutView();

  assert.match(app.innerHTML, /当前版本<\/span><strong>读取失败<\/strong>/);
  assert.match(app.innerHTML, /data-about-retry/);
});

test("retry button reloads metadata after the first request fails", async (t) => {
  const oldState = { ...state };
  const oldFetch = globalThis.fetch;
  const oldDocument = globalThis.document;
  t.after(() => Object.assign(state, oldState));
  t.after(() => { globalThis.fetch = oldFetch; });
  t.after(() => { globalThis.document = oldDocument; });
  Object.assign(state, {
    mainSection: "about",
    view: "domains",
    connected: true,
    about: { loading: false, checking: false, current: null, update: null, error: "", notice: "" },
  });
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    return attempts === 1
      ? Response.json({ error: "unavailable" }, { status: 502 })
      : Response.json({ about: { version: "0.1.1-hardened.15" } });
  };
  const actions = createAboutActions({ renderApp() {} });
  await actions.loadAbout();

  let retryHandler;
  globalThis.document = {
    querySelector: (selector) => selector === "#about-retry-load"
      ? { addEventListener: (_event, handler) => { retryHandler = handler; } }
      : null,
    querySelectorAll: () => [],
  };
  bindEvents(actions);
  assert.equal(typeof retryHandler, "function");
  await retryHandler();

  assert.equal(attempts, 2);
  assert.equal(state.about.current.version, "0.1.1-hardened.15");
  assert.equal(state.about.error, "");
});

test("about action loads metadata and checks for updates", async (t) => {
  const oldState = { ...state };
  t.after(() => Object.assign(state, oldState));
  Object.assign(state, { mainSection: "about", view: "domains", connected: true, about: { loading: false, checking: false, current: null, update: null, error: "", notice: "" } });
  const replies = [
    { about: { version: "0.1.1-hardened.14", upgradeCommand: "git pull" } },
    { update: { currentVersion: "0.1.1-hardened.14", latestVersion: "0.1.1-hardened.15", updateAvailable: true } },
    { updater: { available: true, job: null } },
  ];
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json(replies.shift());
  t.after(() => { globalThis.fetch = oldFetch; });
  const actions = createAboutActions({ renderApp() {} });

  await actions.loadAbout();
  await actions.checkForUpdate();

  assert.equal(state.about.current.version, "0.1.1-hardened.14");
  assert.equal(state.about.update.updateAvailable, true);
  assert.equal(state.about.loading, false);
  assert.equal(state.about.checking, false);
});

test("about update checking has its own loading state and button label", async (t) => {
  const oldState = { ...state };
  const oldFetch = globalThis.fetch;
  t.after(() => Object.assign(state, oldState));
  t.after(() => { globalThis.fetch = oldFetch; });
  Object.assign(state, { mainSection: "about", view: "domains", connected: true, about: { loading: false, checking: false, current: null, update: null, error: "", notice: "" } });
  let resolveFetch;
  globalThis.fetch = async url => url === "/api/about/upgrade"
    ? Response.json({ updater: { available: true, job: null } })
    : new Promise((resolve) => { resolveFetch = resolve; });
  const actions = createAboutActions({ renderApp() {} });
  const pending = actions.checkForUpdate();

  assert.equal(state.about.loading, false);
  assert.equal(state.about.checking, true);
  const app = {};
  const oldDocument = globalThis.document;
  globalThis.document = { querySelector: () => app };
  t.after(() => { globalThis.document = oldDocument; });
  renderAboutView();
  assert.match(app.innerHTML, /检查中…/);

  resolveFetch(Response.json({ update: { currentVersion: "0.1.1-hardened.15", latestVersion: "0.1.1-hardened.15", updateAvailable: false } }));
  await pending;
  assert.equal(state.about.checking, false);
});

test("about action describes a version newer than the upstream branch accurately", async (t) => {
  const oldState = { ...state };
  const oldFetch = globalThis.fetch;
  t.after(() => Object.assign(state, oldState));
  t.after(() => { globalThis.fetch = oldFetch; });
  Object.assign(state, { mainSection: "about", view: "domains", connected: true, about: { loading: false, checking: false, current: null, update: null, error: "", notice: "" } });
  globalThis.fetch = async () => Response.json({ update: { currentVersion: "0.1.1-hardened.15", latestVersion: "0.1.1-hardened.14", updateAvailable: false, versionRelation: "ahead" } });
  const actions = createAboutActions({ renderApp() {} });

  await actions.checkForUpdate();

  assert.equal(state.about.notice, "当前版本高于上游版本。");
});

test("about actions report copy success and clipboard failure", async (t) => {
  const oldState = { ...state };
  t.after(() => Object.assign(state, oldState));
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => oldNavigator
    ? Object.defineProperty(globalThis, "navigator", oldNavigator)
    : delete globalThis.navigator);
  Object.assign(state, { mainSection: "about", view: "domains", about: { loading: false, checking: false, current: null, update: null, error: "", notice: "" } });
  const actions = createAboutActions({ renderApp() {} });
  const copied = [];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { async writeText(value) { copied.push(value); } } } });

  await actions.copyUpgradeCommand({ stopPropagation() {} }, "set -eu");
  assert.deepEqual(copied, ["set -eu"]);
  assert.equal(state.about.notice, "升级命令已复制。");

  globalThis.navigator.clipboard.writeText = async () => { throw new Error("denied"); };
  await actions.copyUpgradeCommand({ stopPropagation() {} }, "set -eu");
  assert.equal(state.about.error, "浏览器未允许复制，请手动选择命令。");
});
