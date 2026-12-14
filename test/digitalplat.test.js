import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FreeDomainsService } from "../src/services/free-domains-service.js";
import { SqliteStore } from "../src/services/sqlite-store.js";

function fixture(t, fetchImpl) {
  const store = new SqliteStore({ databasePath: join(mkdtempSync(join(tmpdir(), "digitalplat-")), "panel.sqlite"), secretKey: "digitalplat-fixture-secret" });
  t.after(() => store.close());
  return { store, service: new FreeDomainsService({ store, fetchImpl }) };
}
const item = { domain: "demo.us.kg", status: "active", expires_at: "2027-04-08", nameservers: ["ns1.example.net", "ns2.example.net"] };

test("DigitalPlat authenticates at the official host and maps live domain inventory", async (t) => {
  const calls = [];
  const { service, store } = fixture(t, async (url, options) => {
    calls.push({ url, options });
    return Response.json({ success: true, data: [item], meta: {} });
  });
  const account = service.createAccount({ provider: "digitalplat", name: "DigitalPlat", apiKey: "dp_live_fixture" });
  assert.equal(account.mode, "api");
  assert.equal(account.capabilities.importDomains, false);
  assert.equal(account.capabilities.dns, false);
  const domains = await service.listDomains(account.id);
  assert.deepEqual(domains, [{ id: item.domain, name: item.domain, status: "active", expiresAt: item.expires_at, nameServers: item.nameservers, source: "api" }]);
  assert.equal(new URL(calls[0].url).origin, "https://domain-api.digitalplat.org");
  assert.equal(new URL(calls[0].url).pathname, "/api/v1/domains");
  assert.equal(calls[0].options.headers.Authorization, "Bearer dp_live_fixture");
  assert.equal(calls[0].options.redirect, "error");
  assert.doesNotMatch(String(calls[0].url), /dp_live/);
  assert.doesNotMatch(JSON.stringify(service.listAccounts()), /dp_live_fixture/);
  assert.match(store.database.prepare("SELECT api_key FROM domain_provider_accounts WHERE id=?").get(account.id).api_key, /^enc:v1:/);
});

test("DigitalPlat rejects missing credentials and removed Gname connections", (t) => {
  const { service } = fixture(t, async () => { throw new Error("unexpected network"); });
  assert.throws(() => service.createAccount({ provider: "digitalplat", name: "Missing" }), e => e.statusCode === 400);
  assert.throws(() => service.createAccount({ provider: "digitalplat", name: "Invalid", apiKey: "token\nsecret" }), e => e.statusCode === 400);
  assert.throws(() => service.createAccount({ provider: "gname", name: "Removed", apiKey: "id", apiSecret: "secret" }), e => e.statusCode === 400);
});

test("DigitalPlat reads all declared pages and rejects duplicates or incomplete pages", async (t) => {
  const { service } = fixture(t, async (url) => {
    const page = Number(new URL(url).searchParams.get("page") || 1);
    return Response.json({ success: true, data: [{ ...item, domain: page === 1 ? "first.us.kg" : "second.us.kg" }], meta: { page, per_page: 1, total: 2, total_pages: 2 } });
  });
  const account = service.createAccount({ provider: "digitalplat", name: "Paged", apiKey: "dp_live_fixture" });
  assert.deepEqual((await service.listDomains(account.id)).map(d => d.name), ["first.us.kg", "second.us.kg"]);
  service.fetchImpl = async (url) => Response.json({ success: true, data: [item], meta: { page: Number(new URL(url).searchParams.get("page") || 1), per_page: 1, total: 2, total_pages: 2 } });
  await assert.rejects(service.listDomains(account.id), e => e.statusCode === 502);
});

test("DigitalPlat validates failures and upstream fields without exposing tokens", async (t) => {
  const { service } = fixture(t, async () => Response.json({ success: false, error: { message: "dp_live_sensitive" } }));
  const account = service.createAccount({ provider: "digitalplat", name: "Error", apiKey: "dp_live_sensitive" });
  for (const body of [{ success: false, error: { message: "dp_live_sensitive" } }, { success: true, data: {} }, { success: true, data: [{ ...item, domain: "bad/path" }] }, { success: true, data: [{ ...item, expires_at: "2027-02-30" }] }]) {
    service.fetchImpl = async () => Response.json(body);
    await assert.rejects(service.listDomains(account.id), e => e.statusCode === 502 && !e.message.includes("dp_live_sensitive"));
  }
  await assert.rejects(service.listRecords(account.id, item.domain), e => e.statusCode === 400);
});

test("legacy DigitalPlat inventories remain readable while removed Gname accounts stay hidden", async (t) => {
  const { store, service } = fixture(t, async () => { throw new Error("unexpected network"); });
  const legacy = store.createDomainProviderAccount({ provider: "digitalplat", name: "Old", apiKey: "", apiSecret: "" });
  store.importProviderDomain(legacy.id, { name: item.domain, expiresAt: item.expires_at, nameServers: item.nameservers });
  const removed = store.createDomainProviderAccount({ provider: "gname", name: "Removed", apiKey: "id", apiSecret: "secret" });
  assert.equal(service.listAccounts().length, 1);
  assert.equal((await service.listDomains(legacy.id))[0].name, item.domain);
  await assert.rejects(service.listDomains(removed.id), e => e.statusCode === 404);
});


test("DigitalPlat authentication failures tell users how to fix their Token without exposing upstream bodies", async (t) => {
  const { service } = fixture(t, async () => { throw new Error("unexpected network"); });
  const account = service.createAccount({ provider: "digitalplat", name: "Auth", apiKey: "dp_live_sensitive" });
  for (const [status, message] of [[401, /Token.*无效/], [403, /Token.*权限/], [500, /HTTP 500/]]) {
    service.fetchImpl = async () => Response.json({ success: false, error: { message: "dp_live_sensitive" } }, { status });
    await assert.rejects(service.listDomains(account.id), error => error.statusCode === 502 && message.test(error.message) && !error.message.includes("dp_live_sensitive"));
  }
});

test("removed Gname credentials can be deleted without decrypting or exposing them", (t) => {
  const { service, store } = fixture(t, async () => { throw new Error("unexpected network"); });
  const removed = store.createDomainProviderAccount({ provider: "gname", name: "Removed", apiKey: "old-key", apiSecret: "old-secret" });
  store.database.prepare("UPDATE domain_provider_accounts SET api_key = ? WHERE id = ?").run("enc:v1:unreadable-old-key", removed.id);
  assert.deepEqual(service.listAccounts(), []);
  assert.deepEqual(service.deleteAccount(removed.id), { success: true });
  assert.equal(store.database.prepare("SELECT id FROM domain_provider_accounts WHERE id = ?").get(removed.id), undefined);
  assert.throws(() => service.deleteAccount(removed.id), error => error.statusCode === 404);
});
