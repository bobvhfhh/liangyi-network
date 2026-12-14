import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { serveStaticFile } from "../src/middleware/static-files.js";
import { state, resetSessionState } from "../public/js/state.js";
import { renderConnectView } from "../public/js/views/connect-view.js";
import { renderShell } from "../public/js/views/shell-view.js";

async function staticResponse(pathname) {
  const result = {};
  await serveStaticFile(new URL(pathname, "http://127.0.0.1"), {
    writeHead(status, headers) {
      result.status = status;
      result.headers = headers;
    },
    end(body) {
      result.body = body;
    },
  });
  return result;
}

test("the shipped favicon resolves to a local passive SVG with the expected MIME", async () => {
  const index = await staticResponse("/");
  assert.equal(index.status, 200);
  const html = index.body.toString("utf8");
  assert.match(html, /<title>两仪 - /);
  const favicon = html.match(/<link rel="icon" type="image\/svg\+xml" href="([^"]+)"/);
  assert.ok(favicon, "an SVG favicon must be declared");
  const address = new URL(favicon[1], "http://127.0.0.1/");
  assert.equal(address.origin, "http://127.0.0.1");
  const response = await staticResponse(address.pathname);
  assert.equal(response.status, 200);
  assert.equal(response.headers["Content-Type"], "image/svg+xml; charset=utf-8");
  assert.equal(response.headers["Cache-Control"], "no-store");
  assert.equal(response.headers["X-Content-Type-Options"], "nosniff");
  const source = await readFile(new URL("../public/assets/liangyi-icon.svg", import.meta.url));
  assert.deepEqual(response.body, source);
  assert.ok(source.byteLength < 2048);
  const svg = source.toString("utf8");
  assert.match(svg, /viewBox="0 0 64 64"/);
  assert.doesNotMatch(svg, /<!|<\?|\bon[a-z]+\s*=|\bhref\s*=|\burl\s*\(|<\/?(?:script|style|image|use|foreignObject)\b/i);
  const tags = [...svg.matchAll(/<\/?([a-zA-Z][\w:-]*)\b/g)].map((match) => match[1]);
  assert.ok(tags.length > 0 && tags.every((tag) => ["svg", "circle", "path"].includes(tag)));
});

test("setup, login and shell load the same shipped brand asset and keep About last", async () => {
  const previousDocument = global.document;
  const app = { className: "", innerHTML: "" };
  global.document = {
    querySelector(selector) {
      assert.equal(selector, "#app");
      return app;
    },
  };
  try {
    for (const setupRequired of [true, false]) {
      resetSessionState();
      Object.assign(state, { checkingSession: false, setupRequired, setupStep: "admin" });
      renderConnectView();
      assert.match(app.innerHTML, /<h1>两仪<\/h1>/);
      assert.match(app.innerHTML, setupRequired ? /初始化两仪/ : /登录两仪面板/);
      assert.match(app.innerHTML, /src="assets\/liangyi-icon\.svg" alt="两仪太极图标"/);
      assert.doesNotMatch(app.innerHTML, /蜘蛛|spider/i);
    }
    resetSessionState();
    Object.assign(state, { mainSection: "domain", view: "domains" });
    renderShell('<section id="content-probe">content</section>');
    assert.match(app.innerHTML, /<strong>两仪<\/strong>/);
    assert.match(app.innerHTML, /src="assets\/liangyi-icon\.svg" alt="两仪太极图标"/);
    assert.match(app.innerHTML, /id="content-probe"/);
    const metadata = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.doesNotMatch(app.innerHTML, /需求开发|issues\/new/);
    const sections = [...app.innerHTML.matchAll(/data-main-section="([^"]+)"/g)].map((match) => match[1]);
    assert.equal(sections.at(-1), "about");
    assert.equal(metadata.name, "liangyi-network");
    assert.doesNotMatch(app.innerHTML, /蜘蛛|spider|baize-network-hardened/i);
  } finally {
    resetSessionState();
    global.document = previousDocument;
  }
});
