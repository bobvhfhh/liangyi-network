import { listenOnFetchSafePort } from "./helpers/fetch-safe-port.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { createContainer } from "../src/bootstrap.js";
import { createConfig } from "../src/config/env.js";

async function startPanel(t) {
  const container = createContainer(createConfig({
    SQLITE_PATH: ":memory:", PANEL_SECRET_KEY: "synthetic-static-boundary-encryption-key",
    SETUP_TOKEN: "synthetic-static-boundary-setup-token", PORT: "0",
  }));
  const server = createServer(container.app);
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    container.sqliteStore.close();
  });
  await listenOnFetchSafePort(server);
  return `http://127.0.0.1:${server.address().port}`;
}

for (const path of ["/%", "/%E0%A4", "/app.js%00"]) {
  test(`invalid static request paths return JSON 400: ${path}`, async (t) => {
    const origin = await startPanel(t);
    const response = await fetch(`${origin}${path}`);

    assert.equal(response.status, 400);
    assert.match(response.headers.get("content-type"), /application\/json/);
    assert.match((await response.json()).error, /请求路径/);
    assert.equal(response.headers.get("cache-control"), "no-store");
  });
}

test("static path validation retains encoded assets, traversal rejection and API 404 responses", async (t) => {
  const origin = await startPanel(t);
  const asset = await fetch(`${origin}/%61pp.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type"), /text\/javascript/);
  assert.match(await asset.text(), /js\/main.js/);

  const traversal = await fetch(`${origin}/%2e%2e%2fpackage.json`);
  assert.equal(traversal.status, 403);
  assert.equal(await traversal.text(), "Forbidden");

  const unknownApi = await fetch(`${origin}/api/missing`);
  assert.equal(unknownApi.status, 404);
  assert.match((await unknownApi.json()).error, /接口不存在/);
});

test("the speed page stylesheet is loaded directly and served as CSS through the application", async t => {
  const origin = await startPanel(t);
  const html = await (await fetch(origin)).text();
  const stylesheet = html.match(/<link rel="stylesheet" href="(\.\/css\/features\/speed\.css\?[^" ]+)"/);
  assert.ok(stylesheet, "speed controls need a direct stylesheet entry");
  const response = await fetch(new URL(stylesheet[1], origin));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/css/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const source = await response.text();
  assert.match(source, /\.speed-layout/);
  assert.match(source, /\.speed-fields-grid/);
  assert.doesNotMatch(source, /<!doctype html>/i);
});
