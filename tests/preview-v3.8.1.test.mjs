import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const app = read("../preview-v3.8.1/app.js");
const html = read("../preview-v3.8.1/index.html");
const css = read("../preview-v3.8.1/app.css");
const bookmarklet = read("../preview-v3.8.1/bookmarklet/bookmarklet.txt");
const connectStart = app.indexOf("async function connect(");
const connect = app.slice(connectStart, app.indexOf("\nfunction ", connectStart + 1));

test("01 Browser JavaScript syntax is valid", () => new vm.Script(app));
test("02 Bookmarklet JavaScript syntax is valid", () => new vm.Script(bookmarklet.replace(/^javascript:/, "")));
test("03 Manual connect requests microphone before its first await", () => {
  const prompt = connect.indexOf("requestViewerMicrophone({ quiet: true })");
  const firstAwait = connect.indexOf("await ");
  assert.ok(prompt >= 0 && firstAwait > prompt);
});
test("04 Microphone permission uses getUserMedia", () => assert.match(app, /navigator\.mediaDevices\.getUserMedia\(/));
test("05 Unsupported microphone API does not abort video connect", () => {
  assert.match(app, /このブラウザーではマイクを使用できません/);
  assert.doesNotMatch(connect, /return toast\("このブラウザではマイクを利用できません/);
});
test("06 NotAllowedError is handled without blocking camera video", () => {
  assert.match(app, /name === "NotAllowedError"/);
  assert.match(app, /映像接続は続行します/);
});
test("07 Microphone retry and Android camera/microphone stream buttons exist", () => {
  assert.match(html, /id="requestMic"/);
  assert.match(app, /\$\("requestMic"\)\.addEventListener\("click"/);
  assert.match(html, /id="cameraStreamToggle"/);
  assert.match(html, /id="microphoneStreamToggle"/);
});
test("08 Permission status is visible and accessible", () => {
  assert.match(html, /id="micPermissionState"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(app, /function updateMicPermissionUi\(/);
});
test("09 Audio transceiver is negotiated even if local microphone is denied", () => assert.match(app, /addTransceiver\("audio", \{ direction: "sendrecv" \}\)/));
test("10 Local microphone is attached with replaceTrack, not a second audio m-line", () => {
  assert.match(app, /replaceTrack\(currentMicTrack\)/);
  assert.doesNotMatch(app, /pc\.addTrack\(localAudioTrack/);
});
test("11 PTT requires a live microphone track attached to the audio sender", () => {
  assert.match(app, /const ready = !!track && !!S\.audioSender && S\.audioSender\.track === track/);
  assert.match(app, /if \(!S\.pc \|\| !getLocalMicTrack\(\)\) return/);
});
test("12 PTT lock tells the user to grant microphone permission", () => assert.match(app, /先にマイクを許可してください/));
test("13 Android microphone receive and audio output routing remain present", () => {
  assert.match(app, /track\.kind === "audio"/);
  assert.match(app, /attachRemoteAudio\(\)/);
});
test("14 Disconnect clears the local audio sender reference", () => assert.match(app, /S\.audioSender = null/));
test("15 YouTube and music playback references are absent from app, HTML and CSS", () => assert.doesNotMatch(app + html + css, /youtube|YouTube/i));
test("16 Bookmarklet opens the v3.8.1 preview instead of the old root URL", () => {
  assert.match(bookmarklet, /\/web3\/preview-v3\.8\.1\//);
  assert.doesNotMatch(bookmarklet, /\/web3\/\?quick=1/);
});
test("17 Bookmarklet delegates iframe camera and microphone permissions", () => assert.match(bookmarklet, /frame\.allow = "camera; microphone;/));
test("18 Bookmarklet exposes touch-friendly enlarge and shrink buttons", () => {
  assert.match(bookmarklet, /ウィンドウを少し小さく/);
  assert.match(bookmarklet, /ウィンドウを少し大きく/);
  assert.match(bookmarklet, /resizeBy\(80, 60\)/);
  assert.match(bookmarklet, /resizeBy\(-80, -60\)/);
});
test("19 Bookmarklet clamps its size to the viewport and restores minimized dimensions", () => {
  assert.match(bookmarklet, /vp\.width - 8/);
  assert.match(bookmarklet, /vp\.height - 8/);
  assert.match(bookmarklet, /minimizedBox/);
});
test("20 Bookmarklet keeps drag, CSS resize, maximize and separate-tab fallback", () => {
  assert.match(bookmarklet, /resize: "both"/);
  assert.match(bookmarklet, /bar\.addEventListener\("pointermove"/);
  assert.match(bookmarklet, /toggleMaximize/);
  assert.match(bookmarklet, /別タブで開く/);
});
