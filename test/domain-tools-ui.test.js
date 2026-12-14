import assert from "node:assert/strict";
import test from "node:test";
import { createSaasActions } from "../public/js/actions/saas-actions.js";
import { createFreeDomainsActions } from "../public/js/actions/free-domains-actions.js";
import { resetCloudflareAccountData, state } from "../public/js/state.js";
import { renderSaasView } from "../public/js/views/saas-view.js";
import { renderFreeDomainsView } from "../public/js/views/free-domains-view.js";

const submit = { preventDefault() {} };
function setup(t, section) {
  const old = { ...state };
  t.after(() => Object.assign(state, old));
  resetCloudflareAccountData();
  Object.assign(state, { activeCloudflareAccountId: "credential-a", csrfToken: "session", mainSection: section, view: "domains", connected: true, zones: [{ id: "zone-a", name: "saas.test" }] });
  const requests = [], fields = new Map();
  for (const [key, value] of Object.entries({
    document: { querySelector: () => ({ fields }) },
    FormData: class { get(key) { return fields.get(key) ?? ""; } },
    window: { confirm: () => true },
    fetch: (path, options = {}) => new Promise((resolve, reject) => requests.push({ path, options, reply: (body, status = 200) => resolve(Response.json(body, { status })), reject })),
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  return { requests, fields, saas: createSaasActions({ renderApp() {} }), free: createFreeDomainsActions({ renderApp() {} }) };
}
const overview = { zone: { id: "zone-a", name: "saas.test" }, fallback: { origin: "origin.saas.test", status: "active" }, hostnames: [], cnameTargets: [] };
const provider = { id: "provider-a", name: "DNSHE", provider: "dnshe", mode: "api", capabilities: { dns: true, recordTypes: ["A", "AAAA", "CNAME", "TXT", "MX"] } };

test("SaaS account reset discards late reads and keeps the new request loading", async (t) => {
  const { saas, requests } = setup(t, "saas");
  state.saas.zoneId = "zone-a";
  const first = saas.loadSaas();
  resetCloudflareAccountData();
  Object.assign(state, { mainSection: "saas", activeCloudflareAccountId: "credential-b" });
  state.saas.zoneId = "zone-b";
  const second = saas.loadSaas();
  requests[0].reply({ saas: overview });
  await first;
  assert.equal(state.saas.overview, null);
  assert.equal(state.saas.loading, true);
  requests[1].reply({ saas: { ...overview, zone: { id: "zone-b" } } });
  await second;
  assert.equal(state.saas.overview.zone.id, "zone-b");
});

test("DigitalPlat connection requests one Token and hides removed Gname fields", (t) => {
  setup(t, "free");
  state.freeDomains.accountProvider = "digitalplat";
  const app = {};
  document.querySelector = () => app;
  renderFreeDomainsView();
  assert.match(app.innerHTML, /API Token/);
  assert.match(app.innerHTML, /name="apiKey"[^>]*required/);
  assert.doesNotMatch(app.innerHTML, /name="apiSecret"|Gname|APPID|APPKEY/);
  state.freeDomains.accountProvider = "dnshe";
  renderFreeDomainsView();
  assert.match(app.innerHTML, /name="apiSecret"[^>]*required/);
});

test("SaaS failed writes keep the submitted draft, reject duplicate writes and preserve validation errors", async (t) => {
  const { saas, requests, fields } = setup(t, "saas");
  Object.assign(state.saas, { zoneId: "zone-a", overview, loaded: true });
  fields.set("hostname", "customer.test"); fields.set("method", "txt");
  const first = saas.submitSaasHostname(submit);
  await saas.submitSaasHostname(submit);
  assert.equal(requests.length, 1);
  assert.deepEqual(JSON.parse(requests[0].options.body), { hostname: "customer.test", method: "txt" });
  requests[0].reply({ error: "not enabled" }, 403);
  await first;
  assert.equal(state.saas.hostnameDraft, "customer.test");
  assert.match(state.saas.notice, /not enabled/);
  assert.equal(state.saas.saving, false);
});

test("provider DNS reads cannot populate a different selected domain", async (t) => {
  const { free, requests } = setup(t, "free");
  Object.assign(state.freeDomains, { accounts: [provider], accountId: provider.id, domains: [{ name: "first.test" }, { name: "second.test" }], loaded: true });
  const old = free.selectProviderDomain("first.test");
  const current = free.selectProviderDomain("second.test");
  requests[0].reply({ records: [{ id: "old", content: "old" }] });
  await old;
  assert.deepEqual(state.freeDomains.records, []);
  assert.equal(state.freeDomains.loading, true);
  requests[1].reply({ records: [{ id: "new", content: "new" }] });
  await current;
  assert.equal(state.freeDomains.records[0].id, "new");
});

test("provider failed DNS saves preserve editable draft and never reload on failure", async (t) => {
  const { free, requests, fields } = setup(t, "free");
  Object.assign(state.freeDomains, { accounts: [provider], accountId: provider.id, domainName: "customer.test", recordsLoaded: true, loaded: true });
  for (const [key, value] of Object.entries({ type: "TXT", name: "_verify", content: "token", ttl: "600", priority: "10" })) fields.set(key, value);
  const save = free.submitProviderRecord(submit);
  requests[0].reply({ error: "provider rejected" }, 400);
  await save;
  assert.equal(state.freeDomains.recordDraft.content, "token");
  assert.equal(requests.length, 1);
  assert.match(state.freeDomains.notice, /provider rejected/);
});

test("DigitalPlat manual inventory never requests a DNS API", async (t) => {
  const { free, requests } = setup(t, "free");
  Object.assign(state.freeDomains, { accounts: [{ ...provider, provider: "digitalplat", mode: "manual", capabilities: { dns: false, importDomains: true } }], accountId: provider.id, domains: [{ name: "manual.test" }] });
  await free.selectProviderDomain("manual.test");
  await free.submitProviderRecord(submit);
  assert.equal(requests.length, 0);
});

test("SaaS view renders ownership and certificate values as selectable escaped text", (t) => {
  setup(t, "saas");
  Object.assign(state.saas, { zoneId: "zone-a", loaded: true, overview: { ...overview, hostnames: [{ id: "host-1", hostname: "customer.test", status: "pending", ownershipVerification: { name: "_cf.customer.test", value: "<ownership>" }, ssl: { status: "pending_validation", method: "txt", validationRecords: [{ txt_name: "_acme.customer.test", txt_value: "certificate-token" }], validationErrors: [] }, verificationErrors: [] }] } });
  const app = {};
  document.querySelector = () => app;
  renderSaasView();
  assert.match(app.innerHTML, /&lt;ownership&gt;/);
  assert.match(app.innerHTML, /certificate-token/);
  assert.match(app.innerHTML, /pending_validation/);
  assert.doesNotMatch(app.innerHTML, /<ownership>/);
});

test("DigitalPlat view explains manual inventory and offers Cloudflare association without DNS form", (t) => {
  setup(t, "free");
  Object.assign(state.freeDomains, { accounts: [{ ...provider, provider: "digitalplat", mode: "manual", capabilities: { dns: false, importDomains: true } }], accountId: provider.id, loaded: true, domainName: "saas.test", domains: [{ name: "saas.test", expiresAt: "2027-01-01", status: "manual", nameServers: [] }] });
  const app = {};
  document.querySelector = () => app;
  renderFreeDomainsView();
  assert.match(app.innerHTML, /手动清单/);
  assert.match(app.innerHTML, /2027-01-01/);
  assert.match(app.innerHTML, /data-provider-zone="zone-a"/);
  assert.doesNotMatch(app.innerHTML, /id="provider-record-form"/);
});

test("unsupported existing DNS types cannot silently become a supported type in the editor", (t) => {
  const { free } = setup(t, "free");
  Object.assign(state.freeDomains, { accounts: [provider], accountId: provider.id, domainName: "customer.test", loaded: true, recordsLoaded: true, records: [{ id: "record-ns", name: "customer.test", type: "NS", content: "ns.customer.test" }] });
  free.editProviderRecord("record-ns");
  assert.equal(state.freeDomains.recordDraft.id, "");
  assert.match(state.freeDomains.notice, /类型/);
});

test("SaaS writes completed after leaving and returning cannot erase a later page draft", async (t) => {
  const { saas, requests, fields } = setup(t, "saas");
  Object.assign(state.saas, { zoneId: "zone-a", overview, loaded: true });
  fields.set("hostname", "old.test"); fields.set("method", "http");
  const write = saas.submitSaasHostname(submit);
  state.zoneViewGeneration += 1;
  Object.assign(state.saas, { hostnameDraft: "later.test", saving: false, notice: "new page" });
  requests[0].reply({ hostname: { id: "old", hostname: "old.test" } });
  await write;
  assert.equal(state.saas.hostnameDraft, "later.test");
  assert.equal(state.saas.notice, "new page");
  assert.equal(requests.length, 1);
});

test("provider account reset discards late DNS writes without changing the next draft", async (t) => {
  const { free, requests, fields } = setup(t, "free");
  Object.assign(state.freeDomains, { accounts: [provider], accountId: provider.id, domainName: "customer.test", recordsLoaded: true, loaded: true });
  for (const [key, value] of Object.entries({ type: "TXT", name: "@", content: "old-token", ttl: "600", priority: "10" })) fields.set(key, value);
  const write = free.submitProviderRecord(submit);
  resetCloudflareAccountData();
  Object.assign(state, { mainSection: "free", activeCloudflareAccountId: "credential-b" });
  state.freeDomains.recordDraft.content = "next-draft";
  requests[0].reply({ record: { id: "old" } });
  await write;
  assert.equal(state.freeDomains.recordDraft.content, "next-draft");
  assert.equal(state.freeDomains.saving, false);
  assert.equal(state.freeDomains.notice, "");
  assert.equal(requests.length, 1);
});

test("saving DigitalPlat selects the new connection and synchronizes its domains", async (t) => {
  const { free, requests, fields } = setup(t, "free");
  const created = { ...provider, id: "digitalplat-new", provider: "digitalplat", name: "DigitalPlat", capabilities: { dns: false, importDomains: false, recordTypes: [] } };
  Object.assign(state.freeDomains, { accounts: [provider], accountId: provider.id, loaded: true });
  for (const [key, value] of Object.entries({ provider: "digitalplat", name: "DigitalPlat", apiKey: "dp_live_fixture" })) fields.set(key, value);
  const pending = free.submitProviderAccount(submit);
  requests[0].reply({ account: created }, 201);
  await new Promise(resolve => setImmediate(resolve));
  requests[1].reply({ accounts: [provider, created] });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(requests[2].path, /digitalplat-new\/domains$/);
  requests[2].reply({ domains: [{ name: "demo.us.kg" }] });
  await pending;
  assert.equal(state.freeDomains.accountId, created.id);
  assert.equal(state.freeDomains.saving, false);
  assert.equal(state.freeDomains.domains[0].name, "demo.us.kg");
});
