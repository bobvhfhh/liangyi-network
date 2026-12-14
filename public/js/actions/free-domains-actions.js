import { createProviderAccount, deleteProviderAccount, fetchProviderAccounts, fetchProviderDomains, fetchProviderRecords, importProviderDomain, removeProviderDomain, removeProviderRecord, saveProviderRecord } from "../api.js";
import { captureAccountContext, isAccountContextCurrent } from "../request-context.js";
import { createProviderRecordDraft, state } from "../state.js";

export function createFreeDomainsActions({ renderApp }) {
  let sequence = 0;
  const active = () => state.mainSection === "free" && state.view === "domains" && !state.selectingCloudflareAccount;
  const account = () => state.freeDomains.accounts.find((item) => item.id === state.freeDomains.accountId);
  function context() {
    const model = state.freeDomains, scope = captureAccountContext(), generation = state.zoneViewGeneration;
    const accountId = model.accountId, domain = model.domainName;
    return { model, accountId, domain, current: () => active() && model === state.freeDomains && model.accountId === accountId && model.domainName === domain && isAccountContextCurrent(scope) && generation === state.zoneViewGeneration };
  }
  async function loadFreeDomains() {
    if (!active() || state.freeDomains.saving) return;
    const ctx = context(), seq = ++sequence;
    ctx.model.loading = true; ctx.model.loaded = false; ctx.model.recordsLoaded = false;
    ctx.model.domains = []; ctx.model.records = []; ctx.model.domainName = "";
    const selected = ctx.accountId;
    renderApp();
    const valid = () => active() && state.freeDomains === ctx.model && isAccountContextCurrent(captureScope) && state.zoneViewGeneration === generation && sequence === seq;
    const captureScope = captureAccountContext(), generation = state.zoneViewGeneration;
    try {
      const accounts = await fetchProviderAccounts();
      if (!valid()) return;
      ctx.model.accounts = accounts;
      ctx.model.accountId = accounts.some((item) => item.id === selected) ? selected : accounts[0]?.id || "";
      if (ctx.model.accountId) {
        const domains = await fetchProviderDomains(ctx.model.accountId);
        if (!valid()) return;
        ctx.model.domains = domains;
      }
      ctx.model.loaded = true;
    } catch (error) { if (valid()) ctx.model.notice = error.message; }
    finally { if (valid()) { ctx.model.loading = false; renderApp(); } }
  }
  async function ensureFreeDomainsLoaded() {
    if (active() && !state.freeDomains.loaded && !state.freeDomains.loading) await loadFreeDomains();
  }
  async function changeProviderAccount(event) {
    if (!active() || state.freeDomains.saving) return;
    Object.assign(state.freeDomains, { accountId: event.target.value, domainName: "", recordDraft: createProviderRecordDraft(), notice: "", loaded: false });
    await loadFreeDomains();
  }
  async function selectProviderDomain(name) {
    if (!active() || state.freeDomains.saving || !state.freeDomains.domains.some((domain) => domain.name === name)) return;
    Object.assign(state.freeDomains, { domainName: name, records: [], recordDraft: createProviderRecordDraft(), recordsLoaded: false, notice: "" });
    await loadProviderRecords();
  }
  async function loadProviderRecords() {
    if (!active() || !account()?.capabilities.dns || !state.freeDomains.domainName || state.freeDomains.saving) { renderApp(); return; }
    const ctx = context(), seq = ++sequence, current = () => ctx.current() && seq === sequence;
    ctx.model.loading = true; ctx.model.recordsLoaded = false; ctx.model.records = []; renderApp();
    try {
      const records = await fetchProviderRecords(ctx.accountId, ctx.domain);
      if (current()) { ctx.model.records = records; ctx.model.recordsLoaded = true; }
    } catch (error) { if (current()) ctx.model.notice = error.message; }
    finally { if (current()) { ctx.model.loading = false; renderApp(); } }
  }
  async function write(operation, success, refresh, apply = () => {}) {
    if (!active() || state.freeDomains.loading || state.freeDomains.saving) return;
    const ctx = context(); ctx.model.saving = true; ctx.model.notice = ""; renderApp();
    try {
      const result = await operation(ctx);
      if (!ctx.current()) return;
      apply(ctx.model, result); ctx.model.notice = success; ctx.model.saving = false;
      if (refresh === "records") await loadProviderRecords(); else if (refresh === "domains") await loadFreeDomains();
    } catch (error) { if (ctx.current()) ctx.model.notice = error.message; }
    finally { if (ctx.current()) { ctx.model.saving = false; renderApp(); } }
  }
  function toggleProviderConnection(event) {
    if (active() && event.currentTarget.isConnected) state.freeDomains.accountFormOpen = !event.currentTarget.parentElement.open;
  }
  function changeProviderType(event) {
    if (!active() || state.freeDomains.saving) return;
    const form = document.querySelector("#provider-account-form");
    state.freeDomains.accountNameDraft = String(new FormData(form).get("name") || "");
    state.freeDomains.accountProvider = event.target.value; renderApp();
  }
  async function submitProviderAccount(event) {
    event.preventDefault();
    if (!active() || state.freeDomains.loading || state.freeDomains.saving) return;
    const form = new FormData(document.querySelector("#provider-account-form"));
    const body = Object.fromEntries(["provider", "name", "apiKey", "apiSecret"].map((key) => [key, String(form.get(key) || "")]));
    state.freeDomains.accountProvider = body.provider; state.freeDomains.accountNameDraft = body.name;
    await write(() => createProviderAccount(body), "服务商连接已保存。", "domains", (model, created) => { model.accountNameDraft = ""; model.accountFormOpen = false; model.accountId = created.id; model.domainName = ""; });
  }
  async function disconnectProviderAccount() {
    if (!active() || !account() || state.freeDomains.loading || state.freeDomains.saving) return;
    const selected = account();
    if (!window.confirm(`移除连接“${selected.name}”？已注册域名及远端 DNS 记录会保留。`)) return;
    await write(() => deleteProviderAccount(selected.id), "服务商连接已移除。", "domains", (model) => { model.accountId = ""; model.accountFormOpen = null; model.recordDraft = createProviderRecordDraft(); });
  }
  async function submitImportedDomain(event) {
    event.preventDefault();
    if (!active() || !account()?.capabilities.importDomains || state.freeDomains.loading || state.freeDomains.saving) return;
    const form = new FormData(document.querySelector("#provider-import-form"));
    const draft = Object.fromEntries(["name", "expiresAt", "nameServers"].map((key) => [key, String(form.get(key) || "")]));
    state.freeDomains.importDraft = draft;
    const body = { ...draft, nameServers: draft.nameServers.split(/[\s,]+/).filter(Boolean) };
    await write((ctx) => importProviderDomain(ctx.accountId, body), "手动域名清单已保存。", "domains", (model) => { model.importDraft = { name: "", expiresAt: "", nameServers: "" }; });
  }
  async function removeImportedDomain(name) {
    if (!active() || !account()?.capabilities.importDomains || state.freeDomains.loading || state.freeDomains.saving || !state.freeDomains.domains.some((domain) => domain.name === name)) return;
    if (!window.confirm(`从手动清单移除 ${name}？`)) return;
    await write((ctx) => removeProviderDomain(ctx.accountId, name), "已从手动清单移除。", "domains");
  }
  function draftProviderRecord(event) {
    if (!active() || state.freeDomains.saving || !Object.hasOwn(state.freeDomains.recordDraft, event.target.name)) return;
    state.freeDomains.recordDraft[event.target.name] = event.target.value;
    if (event.target.name === "type") renderApp();
  }
  function editProviderRecord(id) {
    if (!active() || state.freeDomains.loading || state.freeDomains.saving || !state.freeDomains.recordsLoaded) return;
    const record = state.freeDomains.records.find((item) => item.id === id);
    if (!record) return;
    if (!account()?.capabilities.recordTypes.includes(record.type)) {
      state.freeDomains.notice = "此记录类型暂不支持编辑，请在服务商后台管理。";
      renderApp(); return;
    }
    state.freeDomains.recordDraft = { ...record, ttl: record.ttl ?? "600", priority: record.priority ?? "10" }; renderApp();
  }
  function cancelProviderRecord() { if (!state.freeDomains.saving) { state.freeDomains.recordDraft = createProviderRecordDraft(); renderApp(); } }
  async function submitProviderRecord(event) {
    event.preventDefault();
    if (!active() || !account()?.capabilities.dns || !state.freeDomains.recordsLoaded || state.freeDomains.loading || state.freeDomains.saving) return;
    const form = new FormData(document.querySelector("#provider-record-form"));
    const draft = { id: state.freeDomains.recordDraft.id, ...Object.fromEntries(["type", "name", "content", "ttl", "priority"].map((key) => [key, String(form.get(key) || "")])) };
    state.freeDomains.recordDraft = draft;
    const { id, ...body } = draft;
    await write((ctx) => saveProviderRecord(ctx.accountId, ctx.domain, body, id), "DNS 记录已保存。", "records", (model) => { model.recordDraft = createProviderRecordDraft(); });
  }
  async function deleteProviderRecord(id) {
    if (!active() || !account()?.capabilities.dns || !state.freeDomains.recordsLoaded || state.freeDomains.loading || state.freeDomains.saving) return;
    const record = state.freeDomains.records.find((item) => item.id === id);
    if (!record || !window.confirm(`删除 ${record.name} 的 ${record.type} 记录？\n${record.content}`)) return;
    await write((ctx) => removeProviderRecord(ctx.accountId, ctx.domain, id), "DNS 记录已删除。", "records", (model) => { if (model.recordDraft.id === id) model.recordDraft = createProviderRecordDraft(); });
  }
  return { loadFreeDomains, ensureFreeDomainsLoaded, changeProviderAccount, selectProviderDomain, loadProviderRecords, toggleProviderConnection, changeProviderType, submitProviderAccount, disconnectProviderAccount, submitImportedDomain, removeImportedDomain, draftProviderRecord, editProviderRecord, cancelProviderRecord, submitProviderRecord, deleteProviderRecord };
}
