import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const app = read("../preview-v3.8.3/app.js");
const html = read("../preview-v3.8.3/index.html");
const css = read("../preview-v3.8.3/app.css");
const sw = read("../preview-v3.8.3/sw.js");

test("v3.8.3 preview JavaScript parses", () => new vm.Script(app));
test("v3.8.3 live control dock is below the video and scrolls horizontally", () => {
  const videoStart = html.indexOf('id="videoPane"');
  const dockStart = html.indexOf('id="liveControlDock"');
  const videoFooter = html.indexOf("<footer>", videoStart);
  const videoEnd = html.indexOf("</div>", videoFooter);
  assert.ok(videoStart >= 0 && dockStart > videoEnd);
  for (const id of ["liveControlDock", "liveOverlay", "liveControlsPrev", "liveControlsNext", "zoom", "fps", "receiveVolume", "livePtt", "liveTorch"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(css, /\.liveOverlay\{[^}]*overflow-x:auto/s);
  assert.match(css, /\.liveOverlay::-webkit-scrollbar\{height:/);
  assert.match(css, /\.videoPane\.zoomActive #remoteVideo\{touch-action:none/);
});
test("v3.8.3 live control interactions are bound and exclude the zoom pan gesture", () => {
  assert.match(app, /function scrollLiveControls\(direction\)/);
  assert.match(app, /\$\("liveControlsPrev"\)\.addEventListener\("click"/);
  assert.match(app, /\$\("liveControlsNext"\)\.addEventListener\("click"/);
  assert.match(app, /closest\("#liveControlDock, #liveOverlay, button, input, label"\)/);
});
test("v3.8.3 FPS controller uses decoded frames and preserves manual resolution settings", () => {
  assert.match(app, /videoFramesDecoded: framesDecoded/);
  assert.match(app, /function maybeAdaptQuality\(rttMs, lossPercent, measuredFps\)/);
  assert.match(app, /measuredFps < Math\.max\(8, targetFps \* 0\.68\)/);
  assert.doesNotMatch(app, /if \(selectedQuality !== "auto" && selectedMode !== "auto"\) return/);
  assert.match(app, /resetAdaptive: !automatic/);
});
test("v3.8.3 full-screen stage includes its controls dock", () => {
  assert.match(html, /id="liveStage"/);
  assert.match(app, /const stage=\$\("liveStage"\)/);
  assert.match(app, /stage\.requestFullscreen\(\)/);
  assert.match(css, /\.liveStage:fullscreen/);
});
test("v3.8.3 preview cache and asset URLs use the same release version", () => {
  assert.match(html, /app\.js\?v=3\.8\.3/);
  assert.match(html, /id="zoom" type="range" min="100" max="300" step="5"/);
  assert.match(html, /app\.css\?v=3\.8\.3/);
  assert.match(sw, /remote-camera-web3-shell-v3\.8\.3/);
});
test("v3.8.3 preview HTML IDs are unique and all static app references exist", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  const referenced = [...new Set([...app.matchAll(/\$\("([^"]+)"\)/g)].map(m => m[1]))];
  assert.deepEqual(referenced.filter(id => !ids.includes(id)), []);
});
