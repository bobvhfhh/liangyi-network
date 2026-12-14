import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { UpdateJobStore } from "../src/services/update-job-store.js";
import { AboutService } from "../src/services/about-service.js";
import { createAboutController } from "../src/controllers/about-controller.js";
import { createApiRouter } from "../src/routes/api-routes.js";
import { createAboutActions } from "../public/js/actions/about-actions.js";
import { state } from "../public/js/state.js";
import { renderAboutView } from "../public/js/views/about-view.js";

function fixture() {
  let clock = Date.now();
  const directory = join(mkdtempSync(join(tmpdir(), "panel-updates-")), "jobs");
  const store = new UpdateJobStore({ directory, now: () => clock });
  return { store, directory, advance: (ms) => { clock += ms; } };
}

test("web updates require a live host worker and never accept a second job", () => {
  const { store, advance } = fixture();
  assert.equal(store.getStatus().available, false);
  assert.throws(() => store.enqueue(), error => error.statusCode === 503);
  store.heartbeat();
  const queued = store.enqueue();
  assert.match(queued.id, /^[0-9a-f-]{36}$/);
  assert.equal(queued.status, "queued");
  assert.throws(() => store.enqueue(), error => error.statusCode === 409);
  assert.equal(store.claim().id, queued.id);
  assert.equal(store.claim(), null);
  assert.throws(() => store.enqueue(), error => error.statusCode === 409);
  store.stage(queued.id, "backing_up");
  assert.equal(store.getStatus().job.stage, "backing_up");
  store.finish(queued.id, "succeeded");
  assert.equal(store.getStatus().job.status, "succeeded");
  advance(31000);
  assert.equal(store.getStatus().available, false);
  assert.throws(() => store.enqueue(), error => error.statusCode === 503);
});

test("update jobs survive an app restart and reject forged stages and IDs", () => {
  const { store, directory } = fixture();
  store.heartbeat();
  const queued = store.enqueue();
  store.claim();
  const restored = new UpdateJobStore({ directory });
  assert.equal(restored.getStatus().job.id, queued.id);
  assert.throws(() => restored.stage("../../invalid", "building"));
  assert.throws(() => restored.stage(queued.id, "sh -c anything"));
  restored.stage(queued.id, "rolling_back");
  restored.finish(queued.id, "rolled_back");
  assert.equal(store.getStatus().job.status, "rolled_back");
  assert.doesNotMatch(JSON.stringify(store.getStatus()), /secret|command|\.sqlite/);
});

test("interrupted jobs are reported as failed and are never automatically replayed", () => {
  const { store, directory } = fixture();
  store.heartbeat();
  store.enqueue();
  store.claim();
  new UpdateJobStore({ directory }).recover();
  assert.equal(store.getStatus().job.status, "failed");
  assert.equal(store.claim(), null);
});

test("a malformed queue entry cannot inject host arguments", () => {
  const { store, directory } = fixture();
  store.heartbeat();
  store.enqueue();
  writeFileSync(join(directory, "request.json"), JSON.stringify({ id: "$(touch /tmp/injected)", status: "queued" }));
  assert.throws(() => store.claim());
});

test("About starts only a detected update and exposes persistent job status", async () => {
  const { store } = fixture();
  store.heartbeat();
  const service = new AboutService({ currentVersion: "0.1.1-hardened.15", updateJobs: store, fetchImpl: async () => Response.json({ version: "0.1.1-hardened.16" }) });
  assert.equal(service.getVersion().updater.available, true);
  const job = await service.startUpdate();
  assert.equal(service.getUpdateStatus().job.id, job.id);
  await assert.rejects(service.startUpdate(), error => error.statusCode === 409);
  store.claim(); store.finish(job.id, "succeeded");
  service.fetchImpl = async () => Response.json({ version: "0.1.1-hardened.15" });
  await assert.rejects(service.startUpdate(), error => error.statusCode === 409);
});

test("this release can be discovered by the previous .15 update checker", async () => {
  const release = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const previous = new AboutService({ currentVersion: "0.1.1-hardened.15", fetchImpl: async () => Response.json(release) });
  assert.equal((await previous.checkForUpdate()).updateAvailable, true);
});

test("an installed image detects new main commits even when its version number is unchanged", async () => {
  const revision = "a".repeat(40), calls = [];
  const service = new AboutService({ currentVersion: "0.1.1-hardened.16", currentRevision: revision, fetchImpl: async url => {
    calls.push(String(url));
    return Response.json(calls.length === 1 ? { version: "0.1.1-hardened.16" } : { status: "ahead", ahead_by: 2, behind_by: 0 });
  } });
  const update = await service.checkForUpdate();
  assert.equal(update.updateAvailable, true);
  assert.equal(update.updateReason, "source");
  assert.equal(calls[1], `https://api.github.com/repos/bobvhfhh/liangyi-network/compare/${revision}...main`);
  service.fetchImpl = async url => Response.json(String(url).includes("/compare/") ? { status: "identical", ahead_by: 0, behind_by: 0 } : { version: "0.1.1-hardened.16" });
  assert.equal((await service.checkForUpdate()).updateAvailable, false);
  service.fetchImpl = async url => Response.json(String(url).includes("/compare/") ? { status: "diverged", ahead_by: 2, behind_by: 1 } : { version: "0.1.1-hardened.16" });
  await assert.rejects(service.checkForUpdate(), /暂时无法检查更新/);
});

test("starting an update requires a panel login, same-origin request and valid CSRF", async () => {
  let started = 0;
  const shared = new Proxy({}, { get: () => async () => ({ statusCode: 200, body: {} }) });
  for (const [authenticated, csrf, origin, expected, method = "POST"] of [[false, true, "https://panel.test", 401], [false, true, "https://panel.test", 401, "GET"], [true, false, "https://panel.test", 403], [true, true, "https://evil.test", 403], [true, true, "https://panel.test", 202]]) {
    const router = createApiRouter({
      aboutController: createAboutController({ aboutService: { startUpdate: async () => { started++; return { id: "queued" }; } } }),
      analyticsController: shared, automationController: shared, cacheSettingsController: shared, certificatesController: shared,
      cloudflareAccountService: { resolveSelectedAccountId: () => "", getCredentials: () => null },
      cloudflareClient: { withCredentials: (_credentials, callback) => callback() },
      credentialSessionService: { getCredentials: () => ({ authenticated }), verifyCsrf: () => csrf },
      panelAuthService: { getSetupState: () => ({ setupRequired: false }), isConfigured: () => false },
      credentialsController: shared, developerResourcesController: shared, dnsRecordsController: shared, firewallRulesController: shared,
      freeDomainsController: shared, operationHistoryController: shared, operationHistoryService: { shouldRecord: () => false },
      pageRulesController: shared, saasController: shared, speedDeployController: shared, sslSettingsController: shared, workersController: shared, zonesController: shared,
      publicOrigin: "https://panel.test",
    });
    const request = { method, headers: { host: "panel.test", origin } };
    const url = new URL("https://panel.test/api/about/upgrade");
    assert.equal((await router.match(request, url)({ request, url })).statusCode, expected);
  }
  assert.equal(started, 1);
});

function aboutFixture(t) {
  const previous = { about: state.about, mainSection: state.mainSection, view: state.view, connected: state.connected, fetch: globalThis.fetch, window: globalThis.window };
  t.after(() => { for (const key of ["about", "mainSection", "view", "connected"]) state[key] = previous[key]; globalThis.fetch = previous.fetch; globalThis.window = previous.window; });
  Object.assign(state, { mainSection: "about", view: "domains", connected: true, about: { loading: false, checking: false, current: { version: "0.1.1-hardened.15" }, update: { updateAvailable: true }, updater: { available: true, job: null } } });
  let reloads = 0;
  globalThis.window = { confirm: () => true, location: { reload() { reloads++; } } };
  return { actions: createAboutActions({ renderApp() {} }), reloads: () => reloads };
}

test("the update button confirms once and duplicate clicks cannot queue two updates", async (t) => {
  const { actions } = aboutFixture(t);
  let resolve, requests = 0;
  globalThis.fetch = async (url, options) => { assert.equal(url, "/api/about/upgrade"); assert.equal(options.method, "POST"); requests++; return new Promise(done => { resolve = done; }); };
  const pending = actions.startPanelUpdate();
  await actions.startPanelUpdate();
  assert.equal(requests, 1);
  assert.equal(state.about.starting, true);
  resolve(Response.json({ job: { id: "job", status: "queued", stage: "queued" } }, { status: 202 }));
  await pending;
  assert.equal(state.about.updater.job.status, "queued");
});

test("the page retries during downtime and reloads only after the host reports success", async (t) => {
  const { actions, reloads } = aboutFixture(t);
  state.about.updater.job = { id: "job", status: "running", stage: "restarting" };
  globalThis.fetch = async () => { throw new Error("offline"); };
  await actions.refreshUpdateStatus();
  assert.equal(state.about.reconnecting, true);
  assert.equal(reloads(), 0);
  globalThis.fetch = async (url) => url === "/api/about/upgrade"
    ? Response.json({ updater: { available: true, job: { id: "job", status: "succeeded", stage: "succeeded" } } })
    : Response.json({ about: { version: "0.1.1-hardened.16" } });
  await actions.refreshUpdateStatus();
  assert.equal(state.about.reconnecting, false);
  assert.equal(reloads(), 1);
});

test("a completed update reloads even if reading version metadata would fail", async (t) => {
  const { actions, reloads } = aboutFixture(t);
  state.about.updater.job = { id: "job", status: "running", stage: "restarting" };
  globalThis.fetch = async url => {
    if (url === "/api/about") throw new Error("brief metadata outage");
    return Response.json({ updater: { available: true, job: { id: "job", status: "succeeded", stage: "succeeded" } } });
  };
  await actions.refreshUpdateStatus();
  assert.equal(reloads(), 1);
});

test("starting an update reports an upstream outage as a safe 502 and does not queue", async () => {
  const { store } = fixture(); store.heartbeat();
  const service = new AboutService({ updateJobs: store, fetchImpl: async () => { throw new Error("private network detail"); } });
  await assert.rejects(service.startUpdate(), error => error.statusCode === 502 && error.message === "暂时无法检查更新");
  assert.equal(store.getStatus().job, null);
});

test("checking for updates refreshes worker readiness instead of keeping the page-load value", async t => {
  const { actions } = aboutFixture(t);
  state.about.updater = { available: false, job: null };
  const paths = [];
  globalThis.fetch = async url => {
    paths.push(url);
    return Response.json(url === "/api/about/update-check"
      ? { update: { latestVersion: "1.2.0", updateAvailable: true } }
      : { updater: { available: true, job: null } });
  };
  await actions.checkForUpdate();
  assert.equal(state.about.updater.available, true);
  assert.deepEqual(paths, ["/api/about/update-check", "/api/about/upgrade"]);
});

test("a detected update with an offline worker explains the required activation", async t => {
  const { actions } = aboutFixture(t);
  globalThis.fetch = async url => Response.json(url === "/api/about/update-check"
    ? { update: { latestVersion: "1.2.0", updateAvailable: true } }
    : { updater: { available: false, job: null } });
  await actions.checkForUpdate();
  assert.match(state.about.notice, /先启用.*更新服务/);
  assert.doesNotMatch(state.about.notice, /可以点击/);
  const previousDocument = globalThis.document, app = {};
  t.after(() => { globalThis.document = previousDocument; });
  globalThis.document = { querySelector: () => app };
  renderAboutView();
  assert.match(app.innerHTML, /sudo bash scripts\/enable-web-updates\.sh/);
  assert.match(app.innerHTML, /需要启用更新服务/);
  state.about.updater.available = true;
  state.about.update = { latestVersion: "1.1.0", updateAvailable: false, versionRelation: "equal" };
  renderAboutView();
  assert.match(app.innerHTML, /id="about-start-update"[^>]*disabled[^>]*>[\s\S]*?已是最新版本/);
});

test("an idle status request cannot erase a newly submitted update job", async t => {
  const { actions } = aboutFixture(t);
  let resolveStatus;
  globalThis.fetch = async (_url, options) => options.method === "POST"
    ? Response.json({ job: { id: "new-job", status: "queued", stage: "queued" } }, { status: 202 })
    : new Promise(resolve => { resolveStatus = resolve; });
  const idle = actions.refreshUpdateStatus();
  await actions.startPanelUpdate();
  resolveStatus(Response.json({ updater: { available: true, job: null } }));
  await idle;
  assert.equal(state.about.updater.job.id, "new-job");
  assert.equal(state.about.updater.job.status, "queued");
});

test("an unavailable status endpoint reports unknown readiness without activation advice", async t => {
  const { actions } = aboutFixture(t);
  globalThis.fetch = async url => {
    if (url === "/api/about/upgrade") throw new Error("temporary connection failure");
    return Response.json({ update: { latestVersion: "1.2.0", updateAvailable: true } });
  };
  await actions.checkForUpdate();
  assert.match(state.about.notice, /无法读取.*状态/);
  assert.doesNotMatch(state.about.notice, /先启用/);
  const previousDocument = globalThis.document, app = {};
  t.after(() => { globalThis.document = previousDocument; });
  globalThis.document = { querySelector: () => app };
  renderAboutView();
  assert.match(app.innerHTML, /更新服务状态未知/);
  assert.doesNotMatch(app.innerHTML, /sudo bash scripts\/enable-web-updates\.sh/);
});
