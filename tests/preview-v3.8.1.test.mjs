import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const app = read("../preview-v3.8.1/app.js");
const html = read("../preview-v3.8.1/index.html");
const css = read("../preview-v3.8.1/app.css");
const bookmarklet = read("../preview-v3.8.1/bookmarklet/bookmarklet.txt");
const sw = read("../preview-v3.8.1/sw.js");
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

const rtc = read("../android/app/src/main/java/jp/a09848281/remotecamera/RtcEngine.kt");
const monitor = read("../android/app/src/main/java/jp/a09848281/remotecamera/MonitorService.kt");
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
const uniqueIds = new Set(ids);
test("21 HTML IDs are unique and statically referenced elements exist", () => {
  assert.equal(ids.length, uniqueIds.size, "Duplicate HTML ID exists");
  const referenced = [...new Set([...app.matchAll(/\$\("([^"]+)"\)/g)].map(match => match[1]))];
  assert.deepEqual(referenced.filter(id => !uniqueIds.has(id)), []);
});
test("22 Android camera toggle uses the RTC DataChannel command", () => {
  assert.match(app, /command\("camera_stream", \{ enabled: wanted \}\)/);
  assert.match(monitor, /"camera_stream" -> .*setCameraEnabled/);
});
test("23 Android microphone toggle uses the RTC DataChannel command", () => {
  assert.match(app, /command\("microphone_stream", \{ enabled: wanted \}\)/);
  assert.match(monitor, /"microphone_stream" -> .*setMicrophoneEnabled/);
});
test("24 Android camera OFF disables its outgoing video track and stops capture", () => {
  const start = rtc.indexOf("fun setCameraEnabled(enabled: Boolean)");
  const body = rtc.slice(start, rtc.indexOf("fun setMicrophoneEnabled", start));
  assert.match(body, /track\.setEnabled\(false\)/);
  assert.match(body, /camera\.stopCapture\(\)/);
});
test("25 Android camera ON restarts capture before publishing the enabled state", () => {
  const start = rtc.indexOf("fun setCameraEnabled(enabled: Boolean)");
  const body = rtc.slice(start, rtc.indexOf("fun setMicrophoneEnabled", start));
  assert.match(body, /camera\.startCapture\(profile\.width, profile\.height, profile\.fps\)/);
  assert.match(body, /track\.setEnabled\(true\)/);
});
test("26 Android microphone OFF disables the outgoing audio track", () => {
  const start = rtc.indexOf("fun setMicrophoneEnabled(enabled: Boolean)");
  const body = rtc.slice(start, rtc.indexOf("fun currentTargetFps", start));
  assert.match(body, /track\.setEnabled\(enabled\)/);
});
test("27 Android telemetry reports camera and microphone stream state", () => {
  assert.match(monitor, /\.put\("cameraEnabled",rtc\?\.isCameraEnabled\(\) == true\)/);
  assert.match(monitor, /\.put\("microphoneEnabled",rtc\?\.isMicrophoneEnabled\(\) == true\)/);
  assert.match(app, /applyAndroidMediaState\(d\.cameraEnabled, d\.microphoneEnabled\)/);
});
test("28 Intentional camera OFF does not trigger frozen-frame reconnect", () => {
  assert.match(app, /if \(!S\.androidCameraEnabled\) \{\s*\$\("videoState"\)\.textContent = "Androidカメラ OFF";\s*return;/);
  assert.match(app, /S\.connectedAt = Date\.now\(\);[\s\S]*?startVideoWatchdog\(S\.pc\)/);
});
test("29 Connection reservation no longer requests microphone permission", () => {
  const start = app.indexOf("async function reserveConnection()");
  const end = app.indexOf("\nfunction cancelConnectionReservation", start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(app.slice(start, end), /getUserMedia|requestViewerMicrophone/);
});
test("30 Flashlight selects a rear camera with flash and turns off the same camera", () => {
  const start = monitor.indexOf("private fun setTorch(enabled:Boolean)");
  const body = monitor.slice(start, monitor.indexOf("\n    private fun sendNetworkDiagnostic", start));
  assert.match(body, /LENS_FACING_BACK/);
  assert.match(body, /FLASH_INFO_AVAILABLE\) == true/);
  assert.match(body, /manager\.setTorchMode\(targetId, enabled\)/);
  assert.match(body, /torchCameraId = if \(enabled\) targetId else null/);
});
test("31 Flashlight UI updates only after the Android ACK succeeds", () => {
  const start = app.indexOf('$("torch").addEventListener("click"');
  const end = app.indexOf('$("cameraStreamToggle")', start);
  const body = app.slice(start, end);
  assert.ok(body.indexOf("await command(\"torch\"") < body.indexOf("S.torchEnabled = wanted"));
  assert.match(body, /catch \(error\)/);
});
test("32 Bookmarklet files and PWA script/style versions consistently use 3.8.1", () => {
  assert.match(html, /app\.js\?v=3\.8\.1/);
  assert.match(html, /app\.css\?v=3\.8\.1/);
  assert.match(sw, /remote-camera-web3-shell-v3\.8\.1/);
  assert.match(sw, /isShell = request\.mode === "navigate".*bookmarklet/);
});

test("33 Pending microphone permission is invalidated by manual disconnect", () => {
  assert.match(app, /const generation = \+\+S\.micRequestGeneration/);
  assert.match(app, /if \(generation !== S\.micRequestGeneration\)[\s\S]*?stream\.getTracks\(\)\.forEach/);
  assert.match(app, /async function disconnect\([\s\S]*?S\.micRequestGeneration \+= 1/);
});
test("34 Service worker precaches the bookmarklet and treats bookmarklet updates as network-first", () => {
  const sw = read("../preview-v3.8.1/sw.js");
  assert.match(sw, /\.\/bookmarklet\/bookmarklet\.txt/);
  assert.ok(sw.includes('"./bookmarklet/bookmarklet.txt"'));
});
test("35 Media state is reset when the Android RTC engine releases its media resources", () => {
  const stopMedia = rtc.slice(rtc.indexOf("private fun stopMedia()"));
  assert.match(stopMedia, /cameraEnabled = true/);
  assert.match(stopMedia, /microphoneEnabled = true/);
});

test("36 Camera and microphone controls explain their different media effects", () => {
  assert.match(html, /カメラOFFはAndroidの撮影を停止します/);
  assert.match(html, /Androidからの音声送信を停止します/);
  assert.match(app, /Androidマイク送信 OFF/);
});


test("37 Android torch/camera/microphone commands return operation-specific ACK text", () => {
  assert.match(monitor, /"torch" -> return setTorch\(/);
  assert.match(monitor, /"camera_stream" -> return .*setCameraEnabled/);
  assert.match(monitor, /"microphone_stream" -> return .*setMicrophoneEnabled/);
  const start = monitor.indexOf("private fun setTorch(enabled:Boolean): String");
  const end = monitor.indexOf("\n    private fun sendNetworkDiagnostic", start);
  const body = monitor.slice(start, end);
  assert.match(body, /return if \(enabled\) "ライトをONにしました。" else "ライトをOFFにしました\."/);
});

test("38 Successful media control commands immediately broadcast authoritative telemetry", () => {
  const start = monitor.indexOf("private fun handleDataChannelMessage(");
  const end = monitor.indexOf("private suspend fun executeDataChannelCommand", start);
  const body = monitor.slice(start, end);
  const ack = body.indexOf('.put("ok",true)');
  const telemetry = body.indexOf("sendTelemetry()");
  assert.ok(ack >= 0 && telemetry > ack, "State broadcast must follow successful command ACK");
  assert.match(body, /name == "torch" \|\| name == "camera_stream" \|\| name == "microphone_stream"/);
});

test("39 Torch OFF is idempotent and always targets the same rear flash camera that was enabled", () => {
  const start = monitor.indexOf("private fun setTorch(enabled:Boolean): String");
  const end = monitor.indexOf("\n    private fun sendNetworkDiagnostic", start);
  const body = monitor.slice(start, end);
  assert.match(body, /if \(!enabled\) torchCameraId \?: return "ライトはOFFです\."/);
  assert.match(body, /manager\.setTorchMode\(targetId, enabled\)/);
  assert.match(body, /torchCameraId = if \(enabled\) targetId else null/);
});
