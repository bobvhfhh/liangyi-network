import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { formatReleaseVersion } from "../public/js/version-format.js";
import { AboutService, compareVersions } from "../src/services/about-service.js";
import { renderAboutView } from "../public/js/views/about-view.js";
import { renderSpeedView } from "../public/js/views/speed-view.js";
import { state } from "../public/js/state.js";

test("release labels use 1.1 and 1.2 while published metadata stays compatible with old update checkers", async () => {
  assert.equal(formatReleaseVersion("1.1.0"), "1.1");
  assert.equal(formatReleaseVersion("1.2.0"), "1.2");
  assert.equal(formatReleaseVersion("1.2.1"), "1.2.1");
  assert.equal(formatReleaseVersion("0.1.1-hardened.16"), "0.1.1-hardened.16");
  const release = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(release.version, "1.2.0");
  assert.equal(compareVersions("0.1.1-hardened.16", release.version), -1);
  const old = new AboutService({ currentVersion: "0.1.1-hardened.16", fetchImpl: async () => Response.json(release) });
  assert.equal((await old.checkForUpdate()).updateAvailable, true);
});

test("About displays short current and upstream release labels", t => {
  const saved = { ...state }, previousDocument = globalThis.document, app = {};
  t.after(() => { Object.assign(state, saved); globalThis.document = previousDocument; });
  globalThis.document = { querySelector: () => app };
  Object.assign(state, { connected: true, mainSection: "about", view: "domains", about: {
    current: { version: "1.1.0" }, update: { latestVersion: "1.2.0", updateAvailable: true },
  } });
  renderAboutView();
  assert.match(app.innerHTML, /当前版本<\/span><strong>1\.1<\/strong>/);
  assert.match(app.innerHTML, /发现新版本 1\.2/);
  assert.doesNotMatch(app.innerHTML, /1\.1\.0|1\.2\.0/);
});

test("speed configuration groups its four fields and folds detailed instructions", t => {
  const saved = { ...state }, previousDocument = globalThis.document, app = {};
  t.after(() => { Object.assign(state, saved); globalThis.document = previousDocument; });
  globalThis.document = { querySelector: () => app };
  Object.assign(state, { connected: true, mainSection: "speed", view: "domains", speedStep: "domains", speedForm: {}, speedDomainsOpen: false });
  renderSpeedView();
  for (const name of ["accessDomain", "targetDomain", "fallbackOrigin", "optimizedDomain"]) assert.match(app.innerHTML, new RegExp(`name="${name}"`));
  assert.match(app.innerHTML, /<legend>访问与源站<\/legend>/);
  assert.match(app.innerHTML, /<legend>加速线路<\/legend>/);
  assert.match(app.innerHTML, /<details class="speed-examples">/);
  assert.doesNotMatch(app.innerHTML, /加速别人的网站|假如你的服务器ip|使用前必看/);
});
