import { HttpError } from "../../lib/http-error.js";
import { invalidResponse } from "./contracts.js";

export async function requestJson(fetchImpl, url, options, requestTimeoutMs, statusMessages = {}) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new HttpError(504, "服务商请求超时，请刷新列表核对操作结果")); }, requestTimeoutMs);
  });
  const operation = async () => {
    const response = await fetchImpl(url, { ...options, signal: controller.signal, redirect: "error" });
    const max = 2 * 1024 * 1024;
    if (Number(response.headers?.get("content-length")) > max) {
      void response.body?.cancel().catch(() => {});
      throw new HttpError(502, "服务商响应过大");
    }
    if (!response.body?.getReader) throw invalidResponse();
    const reader = response.body.getReader();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    controller.signal.addEventListener("abort", cancel, { once: true });
    let complete = false;
    const chunks = []; let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) { complete = true; break; }
        bytes += value.byteLength;
        if (bytes > max) throw new HttpError(502, "服务商响应过大");
        chunks.push(value);
      }
    } finally {
      controller.signal.removeEventListener("abort", cancel);
      if (!complete) cancel();
      reader.releaseLock();
    }
    if (!response.ok) throw new HttpError(502, statusMessages[response.status] || `服务商请求失败（HTTP ${response.status}）`);
    let data;
    try { data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); } catch { throw invalidResponse(); }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw invalidResponse();
    return data;
  };
  try { return await Promise.race([operation(), timeout]); }
  catch (error) {
    controller.abort();
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, "无法连接服务商，请检查凭据、API 权限与网络");
  } finally { clearTimeout(timer); }
}
