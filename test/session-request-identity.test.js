import assert from "node:assert/strict";
import test from "node:test";

import * as api from "../public/js/api.js";
import { createSessionActions } from "../public/js/actions/session-actions.js";
import { resetSessionState, state } from "../public/js/state.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function session(accountId = "panel-b") {
  return {
    authenticated: true, hasCredentials: true, loginRequired: true, setupRequired: false,
    activeCloudflareAccount: { id: accountId }, csrfToken: "session-token", accounts: [{ id: accountId }],
  };
}

function fixture(t, fetchImpl, loadZones = async () => {}) {
  const previous = { ...state };
  t.after(() => {
    Object.assign(state, previous);
    api.setCsrfToken("");
    api.setCloudflareAccountId?.("");
  });
  for (const [name, value] of Object.entries({
    fetch: fetchImpl,
    history: { replaceState() {} }, location: { pathname: "/" },
    document: { querySelector: () => ({}) },
    FormData: class { get(name) { return { user: "operator", password: "strong-session-password", auth: "123456" }[name] || ""; } },
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]);
  }
  Object.assign(state, {
    checkingSession: false, connectingSession: false, selectingCloudflareAccount: false,
    setupSubmitting: false, setupLoginSubmitting: false, cloudflareAccountSaving: false,
    connected: true, sessionAuthenticated: true, activeCloudflareAccountId: "panel-a", csrfToken: "session-token",
    zones: [{ id: "old-zone" }], selectedZone: { id: "old-zone" }, dnsRecords: [{ id: "old-record" }],
    setupRequired: false, setupLoadingSecret: false, sessionError: "",
  });
  api.setCsrfToken(state.csrfToken);
  api.setCloudflareAccountId?.(state.activeCloudflareAccountId);
  return createSessionActions({ loadZones, renderApp() {} });
}

test("business API requests bind reads and writes to the visible panel account", async (t) => {
  const requests = [];
  fixture(t, async (url, options) => {
    requests.push({ url, headers: new Headers(options.headers) });
    return Response.json({ zones: [], zone: {}, authenticated: true });
  });
  await api.fetchZones();
  await api.createZone({ name: "example.test" });
  await api.fetchSessionStatus();
  await api.switchCloudflareAccount("panel-b");
  await api.fetchSetupSecret("setup-token");
  assert.equal(requests[0].headers.get("X-Cloudflare-Account-Id"), "panel-a");
  assert.equal(requests[1].headers.get("X-Cloudflare-Account-Id"), "panel-a");
  assert.equal(requests.slice(2).every((entry) => !entry.headers.has("X-Cloudflare-Account-Id")), true);
});

test("about API requests do not carry a Cloudflare account selection", async (t) => {
  const requests = [];
  fixture(t, async (url, options) => {
    requests.push({ url, headers: new Headers(options.headers) });
    return Response.json(url === "/api/about" ? { about: {} } : { update: {} });
  });

  await api.fetchAbout();
  await api.checkForUpdate();
  await api.fetchZones();

  assert.equal(requests[0].headers.has("X-Cloudflare-Account-Id"), false);
  assert.equal(requests[1].headers.has("X-Cloudflare-Account-Id"), false);
  assert.equal(requests[2].headers.get("X-Cloudflare-Account-Id"), "panel-a");
});

test("session adoption updates the account header before loading business data", async (t) => {
  let header;
  const actions = fixture(t, async (url, options) => {
    if (url === "/api/session/status") return Response.json(session());
    header = new Headers(options.headers).get("X-Cloudflare-Account-Id");
    return Response.json({ zones: [] });
  }, api.fetchZones);
  await actions.checkSession();
  assert.equal(state.activeCloudflareAccountId, "panel-b");
  assert.equal(header, "panel-b");
});

test("an expired session clears old account data and returns to login even when local identity is empty", async (t) => {
  const requests = [];
  const actions = fixture(t, async (url, options) => {
    requests.push({ url, headers: new Headers(options.headers) });
    return Response.json({ authenticated: false, loginRequired: true, csrfToken: "", zones: [], zone: {} });
  });
  state.activeCloudflareAccountId = "";
  state.csrfToken = "";
  await actions.checkSession();
  assert.equal(state.connected, false);
  assert.equal(state.sessionAuthenticated, false);
  assert.deepEqual(state.zones, []);
  assert.deepEqual(state.dnsRecords, []);
  assert.equal(state.selectedZone, null);
  await api.createZone({ name: "example.test" });
  assert.equal(requests.at(-1).headers.has("X-CSRF-Token"), false);
  assert.equal(requests.at(-1).headers.has("X-Cloudflare-Account-Id"), false);
});

test("setup secret generation prevents another status read from taking over its loading owner", async (t) => {
  const secrets = [];
  let statuses = 0;
  const actions = fixture(t, async (url) => {
    if (url === "/api/session/status") {
      statuses += 1;
      return Response.json({ authenticated: false, setupRequired: true, setupState: { panelUserRequired: true } });
    }
    const pending = deferred(); secrets.push(pending); return pending.promise;
  });
  state.setupToken = "synthetic-setup-token";
  const first = actions.checkSession();
  await new Promise((done) => setImmediate(done));
  assert.equal(secrets.length, 1);
  const second = actions.checkSession();
  await new Promise((done) => setImmediate(done));
  try {
    assert.equal(statuses, 1);
    assert.equal(secrets.length, 1);
    assert.equal(state.setupLoadingSecret, true);
  } finally {
    for (const [index, pending] of secrets.entries()) pending.resolve(Response.json({ secret: `secret-${index}` }));
    await Promise.all([first, second]);
  }
  assert.equal(state.setupSecret, "secret-0");
  assert.equal(state.setupLoadingSecret, false);
});

test("session reset clears both CSRF and account headers", async (t) => {
  const requests = [];
  fixture(t, async (_url, options) => {
    requests.push(new Headers(options.headers));
    return Response.json({ zone: {} });
  });
  resetSessionState();
  await api.createZone({ name: "example.test" });
  assert.equal(requests[0].has("X-CSRF-Token"), false);
  assert.equal(requests[0].has("X-Cloudflare-Account-Id"), false);
});

test("account selection clears old rows immediately and serializes duplicate switches", async (t) => {
  const pending = deferred();
  let calls = 0;
  const actions = fixture(t, async () => { calls += 1; return pending.promise; });
  const first = actions.changeCloudflareAccount({ target: { value: "panel-b" } });
  const assertions = () => {
    assert.deepEqual(state.zones, []);
    assert.deepEqual(state.dnsRecords, []);
    assert.equal(state.selectedZone, null);
  };
  try {
    assertions();
    await actions.changeCloudflareAccount({ target: { value: "panel-c" } });
    assert.equal(calls, 1);
  } finally {
    pending.resolve(Response.json(session()));
    await first;
  }
  assert.equal(state.selectingCloudflareAccount, false);
});

test("logout invalidates a pending account switch without accepting its response or error", async (t) => {
  for (const fail of [false, true]) {
    const pending = deferred();
    let loads = 0;
    const actions = fixture(t, async (url) => url === "/api/session/logout" ? Response.json({ ok: true }) : pending.promise, async () => { loads += 1; });
    const selection = actions.changeCloudflareAccount({ target: { value: "panel-b" } });
    await actions.logoutSession();
    if (fail) pending.reject(new Error("obsolete account error"));
    else pending.resolve(Response.json(session()));
    await selection;
    assert.equal(state.sessionAuthenticated, false);
    assert.equal(state.connected, false);
    assert.equal(state.activeCloudflareAccountId, "");
    assert.equal(state.sessionError, "");
    assert.equal(state.selectingCloudflareAccount, false);
    assert.equal(loads, 0);
  }
});

test("logout prevents an old status read from adopting a session or reloading zones", async (t) => {
  const pending = deferred();
  let loads = 0;
  const actions = fixture(t, async (url) => url === "/api/session/status" ? pending.promise : Response.json({ ok: true }), async () => { loads += 1; });
  const status = actions.checkSession();
  await actions.logoutSession();
  pending.resolve(Response.json(session()));
  await status;
  assert.equal(state.sessionAuthenticated, false);
  assert.equal(state.activeCloudflareAccountId, "");
  assert.equal(state.checkingSession, false);
  assert.equal(loads, 0);
});

test("logout prevents a pending login from applying a later session", async (t) => {
  const pending = deferred();
  let statuses = 0;
  const actions = fixture(t, async (url) => {
    if (url === "/api/session/connect") return pending.promise;
    if (url === "/api/session/status") { statuses += 1; return Response.json(session()); }
    return Response.json({ ok: true });
  });
  const login = actions.connectSession({ preventDefault() {} });
  await actions.logoutSession();
  pending.resolve(Response.json(session()));
  await login;
  assert.equal(state.sessionAuthenticated, false);
  assert.equal(state.activeCloudflareAccountId, "");
  assert.equal(state.connectingSession, false);
  assert.equal(statuses, 0);
});
