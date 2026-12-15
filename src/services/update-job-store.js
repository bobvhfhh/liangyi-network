import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HttpError } from "../lib/http-error.js";

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const stages = new Set(["queued", "checking", "backing_up", "building", "restarting", "rolling_back"]);
const results = new Set(["succeeded", "failed", "rolled_back"]);

export class UpdateJobStore {
  constructor({ directory, now = Date.now }) { Object.assign(this, { directory, now }); }
  file(name) { return join(this.directory, name + ".json"); }
  prepare() {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (lstatSync(this.directory).isSymbolicLink()) throw new Error("Invalid update directory");
  }
  read(name) {
    const file = this.file(name);
    if (!existsSync(file)) return null;
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 4096) throw new Error("Invalid update state");
    return JSON.parse(readFileSync(file, "utf8"));
  }
  write(name, data) {
    this.prepare();
    const temporary = this.file(name + "." + randomUUID());
    writeFileSync(temporary, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    renameSync(temporary, this.file(name));
  }
  validate(job) {
    if (!job || !idPattern.test(job.id) || !["queued", "running", ...results].includes(job.status) || ![...stages, ...results].includes(job.stage) || !Number.isFinite(job.updatedAt)) throw new Error("Invalid update job");
    return { id: job.id, status: job.status, stage: job.stage, updatedAt: job.updatedAt };
  }
  heartbeat() { this.write("heartbeat", { updatedAt: this.now() }); }
  locked(operation, busy) {
    this.prepare();
    const path = join(this.directory, "queue.sqlite");
    if (existsSync(path) && !lstatSync(path).isFile()) throw new Error("Invalid update lock");
    const lock = new DatabaseSync(path);
    try {
      try { lock.exec("BEGIN IMMEDIATE"); }
      catch (error) { if (error.errcode === 5) return busy(); throw error; }
      try { return operation(); } finally { lock.exec("COMMIT"); }
    } finally { lock.close(); }
  }
  getStatus() {
    const heartbeat = this.read("heartbeat");
    const available = Number.isFinite(heartbeat?.updatedAt) && this.now() - heartbeat.updatedAt >= 0 && this.now() - heartbeat.updatedAt < 30000;
    const job = this.read("active") || this.read("request") || this.read("result");
    return { available, job: job ? this.validate(job) : null };
  }
  enqueue() {
    const busy = () => { throw new HttpError(409, "已有更新正在进行"); };
    return this.locked(() => {
      if (!this.getStatus().available) throw new HttpError(503, "服务器更新进程尚未启用或暂时离线");
      if (existsSync(this.file("active")) || existsSync(this.file("request"))) return busy();
      const job = { id: randomUUID(), status: "queued", stage: "queued", updatedAt: this.now() };
      this.write("request", job);
      return job;
    }, busy);
  }
  claim() {
    return this.locked(() => {
      if (existsSync(this.file("active"))) return null;
      const requested = this.read("request");
      if (!requested) return null;
      const job = this.validate(requested);
      if (job.status !== "queued" || job.stage !== "queued") throw new Error("Invalid pending job");
      renameSync(this.file("request"), this.file("active"));
      this.stage(job.id, "checking");
      return this.validate(this.read("active"));
    }, () => null);
  }
  stage(id, stage) {
    const job = this.validate(this.read("active"));
    if (!idPattern.test(id) || job.id !== id || !stages.has(stage) || stage === "queued") throw new Error("Invalid update transition");
    this.write("active", { id, status: "running", stage, updatedAt: this.now() });
  }
  finish(id, status) {
    const job = this.validate(this.read("active"));
    if (job.id !== id || !results.has(status)) throw new Error("Invalid update result");
    this.write("active", { id, status, stage: status, updatedAt: this.now() });
    renameSync(this.file("active"), this.file("result"));
  }
  recover() { const job = this.read("active"); if (job) this.finish(this.validate(job).id, "failed"); }
}

// The host worker invokes only these fixed operations inside a data-only container.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const store = new UpdateJobStore({ directory: join(process.env.DATA_DIR || "/data", ".web-updates") });
  const [operation, id, value, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error("Unexpected update arguments");
  if (operation === "heartbeat" && !id) store.heartbeat();
  else if (operation === "ready" && !id) { if (!store.getStatus().available) process.exitCode = 1; }
  else if (operation === "claim" && !id) { const job = store.claim(); if (job) console.log(job.id); }
  else if (operation === "poll" && !id) { store.heartbeat(); const job = store.claim(); if (job) console.log(job.id); }
  else if (operation === "active" && !id) { const job = store.read("active"); if (job) console.log(store.validate(job).id); }
  else if (operation === "stage") store.stage(id, value);
  else if (operation === "finish") store.finish(id, value);
  else if (operation === "recover" && !id) store.recover();
  else throw new Error("Unsupported update operation");
}
