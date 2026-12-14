import { HttpError } from "../lib/http-error.js";
import { capabilities, domainName, expiry, identifier, nameServers, text, validateRecord } from "./domain-providers/contracts.js";
import { requestJson } from "./domain-providers/http-client.js";
import { DnsheProvider } from "./domain-providers/dnshe.js";
import { DigitalPlatProvider } from "./domain-providers/digitalplat.js";

const safeAccount = (a) => {
  const manual = a.provider === "digitalplat" && !a.apiKey && !a.hasApiKey;
  return { id: a.id, provider: a.provider, name: a.name, mode: manual ? "manual" : "api", capabilities: { ...capabilities(a.provider), importDomains: manual } };
};

export class FreeDomainsService {
  constructor({ store, fetchImpl = fetch, requestTimeoutMs = 15000 }) {
    Object.assign(this, { store, fetchImpl, requestTimeoutMs });
  }

  listAccounts() { return this.store.listDomainProviderAccounts().filter(a => ["dnshe", "digitalplat"].includes(a.provider)).map(safeAccount); }
  createAccount(input = {}) {
    const provider = text(input.provider, 30).toLowerCase();
    const name = text(input.name, 100);
    if (!["dnshe", "digitalplat"].includes(provider) || !name) throw new HttpError(400, "服务商或账号名称无效");
    const apiKey = text(input.apiKey, 2048);
    const apiSecret = provider === "digitalplat" ? "" : text(input.apiSecret, 2048);
    if (!apiKey || (provider === "dnshe" && !apiSecret) || /[\r\n\u0000-\u001f\u007f]/.test(apiKey + apiSecret)) throw new HttpError(400, "请填写有效的 API 凭据");
    return safeAccount(this.store.createDomainProviderAccount({ provider, name, apiKey, apiSecret }));
  }
  account(id) {
    const account = this.store.getDomainProviderAccount(identifier(id));
    if (!account || !["dnshe", "digitalplat"].includes(account.provider)) throw new HttpError(404, "服务商账号不存在");
    return account;
  }
  deleteAccount(id) {
    if (!this.store.deleteDomainProviderAccount(identifier(id))) throw new HttpError(404, "服务商账号不存在");
    return { success: true };
  }
  adapter(account) {
    const statusMessages = account.provider === "digitalplat" ? {
      401: "DigitalPlat API Token 无效或已失效，请在服务商后台检查 Token",
      403: "DigitalPlat API Token 缺少访问权限，请检查域名读取权限",
    } : {};
    const request = (url, options) => requestJson(this.fetchImpl, url, options, this.requestTimeoutMs, statusMessages);
    return account.provider === "dnshe" ? new DnsheProvider(account, request) : new DigitalPlatProvider(account, request);
  }
  async listDomains(id) {
    const account = this.account(id);
    if (account.provider === "digitalplat" && !account.apiKey) return this.store.listImportedProviderDomains(id).map((d) => ({ ...d, status: d.expiresAt && Date.parse(d.expiresAt) < Date.now() ? "expired" : "manual", source: "manual" }));
    return this.adapter(account).listDomains();
  }
  importDomain(id, input = {}) {
    const account = this.account(id);
    if (account.provider !== "digitalplat" || account.apiKey) throw new HttpError(400, "该服务商通过 API 同步域名");
    const domain = { name: domainName(input.name), expiresAt: expiry(input.expiresAt), nameServers: nameServers(input.nameServers ?? []) };
    this.store.importProviderDomain(id, domain);
    return { ...domain, id: domain.name, status: domain.expiresAt && Date.parse(domain.expiresAt) < Date.now() ? "expired" : "manual", source: "manual" };
  }
  removeImportedDomain(id, domain) {
    const account = this.account(id);
    if (account.provider !== "digitalplat" || account.apiKey) throw new HttpError(400, "仅支持移除手动导入的域名");
    if (!this.store.removeImportedProviderDomain(id, domainName(domain))) throw new HttpError(404, "手动域名不存在");
    return { success: true };
  }
  async ownedDomain(id, domain) {
    const name = domainName(domain);
    const account = this.account(id);
    if (!capabilities(account.provider).dns) throw new HttpError(400, "请在 DNS 托管商管理解析记录，DigitalPlat 在此同步域名信息");
    const adapter = this.adapter(account);
    const owned = (await adapter.listDomains()).find((d) => d.name === name);
    if (!owned) throw new HttpError(404, "域名不属于当前服务商账号");
    return { account, adapter, domain: owned };
  }
  async listRecords(id, domain) {
    const context = await this.ownedDomain(id, domain);
    return context.adapter.listRecords(context.domain);
  }
  async saveRecord(id, domain, input, recordId = "") {
    const context = await this.ownedDomain(id, domain);
    const data = validateRecord(input, context.domain.name, context.account.provider);
    let current;
    if (recordId) {
      recordId = identifier(recordId);
      current = (await context.adapter.listRecords(context.domain)).find((r) => r.id === recordId);
      if (!current) throw new HttpError(404, "DNS 记录不属于当前域名");
    }
    return context.adapter.saveRecord(context.domain, data, recordId, current);
  }
  async deleteRecord(id, domain, recordId) {
    const context = await this.ownedDomain(id, domain);
    recordId = identifier(recordId);
    if (!(await context.adapter.listRecords(context.domain)).some((r) => r.id === recordId)) throw new HttpError(404, "DNS 记录不属于当前域名");
    await context.adapter.deleteRecord(context.domain, recordId);
    return { success: true };
  }
}
