import { HttpError } from "../../lib/http-error.js";
import { expiry, integer, invalidResponse, nameServers, upstreamDomain } from "./contracts.js";

const endpoint = "https://domain-api.digitalplat.org/api/v1/domains";

export class DigitalPlatProvider {
  constructor(account, request) { Object.assign(this, { account, request }); }

  async listDomains() {
    const domains = [], seen = new Set();
    let total, pageCount;
    for (let page = 1; page <= 100; page++) {
      const url = new URL(endpoint);
      url.searchParams.set("page", String(page));
      url.searchParams.set("per_page", "100");
      const response = await this.request(url, { headers: { Authorization: "Bearer " + this.account.apiKey, Accept: "application/json" } });
      if (response.success !== true) throw new HttpError(502, "DigitalPlat 请求失败，请检查 API Token 与域名读取权限");
      const rows = Array.isArray(response.data) ? response.data : response.data?.domains;
      if (!Array.isArray(rows)) throw invalidResponse();
      const meta = response.meta ?? {};
      if (!meta || typeof meta !== "object" || Array.isArray(meta)) throw invalidResponse();
      const pagination = meta.pagination ?? meta;
      if (!pagination || typeof pagination !== "object" || Array.isArray(pagination)) throw invalidResponse();
      const paged = ["page", "per_page", "total", "total_pages"].some(key => Object.hasOwn(pagination, key));
      if (paged) {
        if (integer(pagination.page, 1, 100) !== page) throw invalidResponse();
        const size = integer(pagination.per_page, 1, 1000);
        const count = integer(pagination.total, 0, 10000);
        const pages = Math.max(1, Math.ceil(count / size));
        if (pages > 100) throw invalidResponse();
        if (pagination.total_pages !== undefined) {
          const declared = integer(pagination.total_pages, 0, 100);
          if (declared !== pages && !(count === 0 && declared === 0)) throw invalidResponse();
        }
        if (page > 1 && (count !== total || pages !== pageCount)) throw invalidResponse();
        total = count; pageCount = pages;
        if (rows.length !== Math.min(size, Math.max(0, count - (page - 1) * size))) throw invalidResponse();
      } else if (page > 1) throw invalidResponse();
      for (const row of rows) {
        if (!row || typeof row !== "object" || Array.isArray(row)) throw invalidResponse();
        const name = upstreamDomain(row.domain);
        if (seen.has(name) || domains.length >= 10000) throw invalidResponse();
        seen.add(name);
        let expiresAt, servers;
        try { expiresAt = expiry(row.expires_at ?? row.expiry_date); servers = nameServers(row.nameservers ?? []); } catch { throw invalidResponse(); }
        if (row.status !== undefined && (typeof row.status !== "string" || row.status.length > 100)) throw invalidResponse();
        domains.push({ id: name, name, status: row.status || "unknown", expiresAt, nameServers: servers, source: "api" });
      }
      if (!paged || page >= pageCount) return domains;
    }
    throw invalidResponse();
  }
}
