import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const app = read("../preview-v3.8.2/app.js");
const html = read("../preview-v3.8.2/index.html");
const css = read("../preview-v3.8.2/app.css");
const sw = read("../preview-v3.8.2/sw.js");

test("v3.8.2 preview JavaScript parses", () => new vm.Script(app));
test("v3.8.2 preview exposes live-view sliders and actions", () => {
  const paneStart = html.indexOf('id="videoPane"');
  const pane = html.slice(paneStart, html.indexOf("</section>", paneStart));
  for (const id of ["liveOverlay", "zoom", "fps", "receiveVolume", "livePtt", "liveTorch"]) {
    assert.match(pane, new RegExp('id="' + id + '"'));
  }
  assert.match(pane, /id="fps" type="range" min="10" max="60"/);
});
test("v3.8.2 preview slider bar scrolls horizontally on touch screens", () => {
  assert.match(css, /\.liveOverlayControls\{[^}]*overflow-x:auto/s);
  assert.match(css, /-webkit-overflow-scrolling:touch/);
});
test("v3.8.2 preview uses a fresh service-worker cache", () => {
  assert.match(sw, /remote-camera-web3-shell-v3\.8\.2/);
  assert.match(html, /app\.js\?v=3\.8\.2/);
  assert.match(html, /app\.css\?v=3\.8\.2/);
});
test("v3.8.2 preview HTML has unique IDs and app references all existing IDs", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  const referenced = [...new Set([...app.matchAll(/\$\("([^"]+)"\)/g)].map(m => m[1]))];
  assert.deepEqual(referenced.filter(id => !ids.includes(id)), []);
});
test("v3.8.2 preview adaptive packet-loss ratio uses interval deltas", () => {
  assert.match(app, /videoPacketsLost: lost/);
  assert.match(app, /const lostDelta = previousStats \? Math\.max\(0, lost - previousStats\.videoPacketsLost\)/);
});
