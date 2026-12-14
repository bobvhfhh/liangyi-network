import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { HttpError } from "../../lib/http-error.js";

export const capabilities = (provider) => ({
  listDomains: true, dns: provider !== "digitalplat", importDomains: false,
  recordTypes: provider === "digitalplat" ? [] : ["A", "AAAA", "CNAME", "TXT", "MX"],
  ttl: provider !== "digitalplat",
});

export function invalidResponse() { return new HttpError(502, "服务商响应结构或分页无效"); }
export function text(value, max = 1024) { return typeof value === "string" && value.length <= max ? value.trim() : ""; }
export function domainName(value) {
  const raw = text(value, 253).toLowerCase();
  if (/[\/%\\?#@:]/.test(raw)) throw new HttpError(400, "域名格式无效");
  const name = domainToASCII(raw);
  if (!name || name.length > 253 || !name.includes(".") || !name.split(".").every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) throw new HttpError(400, "域名格式无效");
  return name;
}
export function identifier(value) {
  const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : text(value, 200);
  if (!/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(id)) throw new HttpError(400, "标识格式无效");
  return id;
}
export function upstreamId(value) { try { return identifier(value); } catch { throw invalidResponse(); } }
export function upstreamDomain(value) { try { return domainName(value); } catch { throw invalidResponse(); } }
export function integer(value, min, max) {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < min || n > max) throw invalidResponse();
  return n;
}
export function expiry(value) {
  if (value === undefined || value === null || value === "") return null;
  const v = text(value, 40);
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(v);
  if (!match || !Number.isFinite(Date.parse(v)) || new Date(`${match[1]}T00:00:00Z`).toISOString().slice(0, 10) !== match[1]) throw new HttpError(400, "到期时间格式无效");
  return v;
}
export function nameServers(value = []) {
  if (!Array.isArray(value) || value.length > 20) throw new HttpError(400, "名称服务器格式无效");
  return [...new Set(value.map(domainName))];
}
export function relativeName(value, domain) {
  if (value != null && (typeof value !== "string" || value.length > 253)) throw new HttpError(400, "DNS 主机名称无效");
  let name = text(value ?? "@", 253).toLowerCase();
  if (!name || name === "@" || name === domain) return "@";
  if (name.endsWith(`.${domain}`)) name = name.slice(0, -domain.length - 1);
  if (!name.split(".").every((l, index) => (l === "*" && index === 0) || /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(l))) throw new HttpError(400, "DNS 主机名称无效");
  if (`${name}.${domain}`.length > 253) throw new HttpError(400, "DNS 主机名称过长");
  return name;
}
export function validateRecord(input, domain, provider) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400, "DNS 记录参数无效");
  const type = text(input.type, 10).toUpperCase();
  if (!capabilities(provider).recordTypes.includes(type)) throw new HttpError(400, "服务商不支持该 DNS 记录类型");
  const name = relativeName(input.name, domain);
  const content = typeof input.content === "string" ? input.content.trim() : "";
  if (!content || content.length > 4096 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(content)) throw new HttpError(400, "DNS 记录值无效");
  if ((type === "A" && isIP(content) !== 4) || (type === "AAAA" && isIP(content) !== 6)) throw new HttpError(400, "DNS IP 地址无效");
  if (type === "CNAME" || type === "MX") domainName(content.replace(/\.$/, ""));
  const ttlValue = input.ttl === undefined || input.ttl === null || input.ttl === "" ? 600 : input.ttl;
  const ttl = typeof ttlValue === "number" || (typeof ttlValue === "string" && /^\d+$/.test(ttlValue)) ? Number(ttlValue) : NaN;
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 86400) throw new HttpError(400, "TTL 必须为 1–86400 的整数");
  const priorityValue = input.priority ?? 10;
  const priority = type === "MX" ? (typeof priorityValue === "number" || (typeof priorityValue === "string" && /^\d+$/.test(priorityValue)) ? Number(priorityValue) : NaN) : null;
  if (priority !== null && (!Number.isSafeInteger(priority) || priority < 0 || priority > 65535)) throw new HttpError(400, "MX 优先级无效");
  return { name, type, content, ttl, priority };
}
