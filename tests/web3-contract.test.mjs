import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const app = read("../app.js");
const gas = read("../gas/Code.gs");
const monitor = read("../android/app/src/main/java/jp/a09848281/remotecamera/MonitorService.kt");
const html = read("../index.html");
const bookmarklet = read("../bookmarklet/bookmarklet.txt");
const ably = read("../android/app/src/main/java/jp/a09848281/remotecamera/AblySignalClient.kt");
const rtc = read("../android/app/src/main/java/jp/a09848281/remotecamera/RtcEngine.kt");
const androidBuild = read("../android/app/build.gradle.kts");
const config = JSON.parse(read("../config.json"));
const workflow = read("../.github/workflows/ci.yml");
const androidConfig = read("../android/app/src/main/java/jp/a09848281/remotecamera/Config.kt");
const mainActivity = read("../android/app/src/main/java/jp/a09848281/remotecamera/MainActivity.kt");
const serviceWorker = read("../sw.js");

test("Web viewer uses split Ably channels and DataChannel controls", () => {
  assert.match(app, /@ably\/pubsub-device@3\.3\.0/);
  assert.match(app, /device\.sendChannel/);
  assert.match(app, /device\.receiveChannel/);
  assert.match(app, /connection\.whenState\("connected"\)/);
  assert.match(app, /oldAblyState === "failed"/);
  assert.match(app, /ablySubscribed/);
  assert.match(app, /createDataChannel\("remote-control"/);
  assert.match(app, /pc\.onicecandidate/);
  assert.doesNotMatch(app, /waitIce\(pc/);
  assert.match(rtc, /onSignal\(sessionId, "ice"/);
  assert.match(rtc, /onState\("接続応答を送信しました。ICE候補を交換中…"/);
  assert.doesNotMatch(app, /api\(["']send_signal["']/);
  assert.doesNotMatch(app, /api\(["']poll_signals["']/);
});

test("QR and numeric pairing share a ten-minute lifetime", () => {
  assert.match(bookmarklet, /frame\.allow="camera; microphone/);
  assert.match(app, /claimPairQr/);
  assert.match(app, /window\.jsQR\(pixels\.data/);
  assert.match(html, /jsQR\.min\.js/);
  assert.match(app, /expiresAt.*600000|600000/);
  assert.match(gas, /const CODE_MINUTES = 10/);
  assert.match(gas, /expiresAt - issuedAt > 600000/);
  assert.match(monitor, /600_000L/);
  assert.match(gas, /function pairClaimQr_/);
});

test("GAS issues short-lived, per-controller Ably capabilities", () => {
  assert.match(gas, /function ablyToken_/);
  const tokenFunction = gas.match(/function ablyToken_\(r\) \{([\s\S]*?)\n\}/)?.[1] || "";
  assert.ok(tokenFunction.length > 0);
  assert.doesNotMatch(tokenFunction, /channelName/);
  assert.match(tokenFunction, /expiresAt = issuedAt \+ 300/);
  assert.match(gas, /x-ably-capability/);
  assert.match(gas, /to-controller:/);
  assert.match(gas, /function authController_/);
  assert.match(gas, /30 \* 60 \* 1000/);
});

test("Android consumes Web3 Ably offers and publishes responses privately", () => {
  assert.match(ably, /PubSubDevice\.clientBuilder/);
  assert.match(ably, /camera:\$deviceId:from-controller/);
  assert.match(monitor, /sessionReplyChannels\[sessionId\]/);
  assert.match(monitor, /isTerminalFailure\(\)/);
  assert.match(monitor, /rtcEngineLock/);
  assert.match(monitor, /synchronized\(rtcEngineLock\)/);
  assert.match(monitor, /publishAblyErrorAndClear/);
  assert.match(ably, /ConnectionState\.failed/);
  assert.match(ably, /Failed to close partially initialized Ably client/);
  assert.match(monitor, /ablySignal\?\.publish\(target, sid, type, data\)/);
  assert.doesNotMatch(monitor, /optJSONArray\("signals"\)/);
  assert.match(monitor, /DataChannel carries all live controls and telemetry/);
});

test("Android ICE engine accepts optional TURN relay URLs", () => {
  assert.ok(rtc.includes('it.startsWith("turn:", true)'));
  assert.ok(rtc.includes('it.startsWith("turns:", true)'));
  assert.match(rtc, /setUsername/);
  assert.match(rtc, /setPassword/);
});

test("PWA JavaScript DOM references all exist and are unique", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  const unique = new Set(ids);
  assert.equal(ids.length, unique.size, "HTML contains duplicate element IDs");
  const referenced = [...new Set([...app.matchAll(/\$\("([^"]+)"\)/g)].map(match => match[1]))];
  const missing = referenced.filter(id => !unique.has(id));
  assert.deepEqual(missing, [], "app.js references missing HTML elements");
});

test("PWA preserves active pairings when local storage is unavailable", () => {
  assert.match(app, /function storageGet\(/);
  assert.match(app, /function storageSet\(/);
  assert.match(app, /storageWriteUnavailable/);
  assert.match(app, /const merged = new Map\(savedDevices/);
});

test("GitHub Pages refuses to publish without a configured GAS URL", () => {
  assert.match(workflow, /Validate GAS deployment URL before publishing/);
  assert.match(workflow, /GAS_EXEC_URL_HERE/);
});

test("Web3 APK installs alongside the stable Android app", () => {
  assert.match(androidBuild, /applicationId = "jp\.a09848281\.remotecamera\.web3"/);
});

test("Android loads the same published config as the PWA and has a cache fallback", () => {
  assert.ok(androidConfig.includes("https://a09848281-prog.github.io/web3/config.json"));
  assert.ok(!androidConfig.includes("raw.githubusercontent.com"));
  assert.ok(androidConfig.includes("FALLBACK_GAS_URL"));
  assert.ok(mainActivity.includes("Triple(cached"));
  assert.ok(mainActivity.includes("Triple(builtIn"));
  assert.ok(mainActivity.includes("private fun isValidGasUrl"));
  assert.ok(mainActivity.includes("ScrollView(this)"));
});

test("service worker cleanup is scoped to this app's cache namespace", () => {
  assert.ok(serviceWorker.includes("remote-camera-web3-shell-v3.2.0"));
  assert.ok(serviceWorker.includes('startsWith("remote-camera-web3-shell-")'));
});

test("optional TURN is injected only by authenticated GAS responses", () => {
  assert.match(gas, /TURN_URLS/);
  assert.match(gas, /TURN_SHARED_SECRET/);
  assert.match(gas, /TURN_CREDENTIAL_TTL_SECONDS/);
  assert.match(gas, /computeHmacSha1Signature/);
  assert.ok(gas.includes("function getIceConfig_(r)"));
  assert.ok(gas.includes("authController_(r)"));
});

test("Ably client initialization is serialized across concurrent commands", () => {
  assert.match(app, /function ensureAbly\(device\)/);
  assert.match(app, /async function ensureAblyInternal\(device\)/);
  assert.match(app, /const previous = S\.ablyReady \|\| Promise\.resolve\(\)/);
  assert.match(app, /S\.ablyReady = task/);
});

test("idle browser commands use Ably sockets rather than the GAS command queue", () => {
  assert.match(app, /async function sendAblyCommand/);
  assert.match(app, /makeSignalEnvelope\("command"/);
  assert.match(app, /ablyPendingCommands/);
  assert.match(app, /message.messageType === "ack"/);
  const commandStart = app.indexOf("async function command(name,payload={}) {");
  assert.ok(commandStart >= 0);
  const commandBody = app.slice(commandStart, commandStart + 500);
  assert.ok(commandBody.includes("await sendAblyCommand(name,payload);"));
  assert.doesNotMatch(commandBody, /send_command/);
  assert.doesNotMatch(app, /api\(["']send_command["']/);
  assert.match(app, /sendAblyCommand\("disconnect"/);
  assert.match(monitor, /"command" -> scope\.launch/);
  assert.match(monitor, /ablySignal\?\.publish\(replyChannel, sessionId, "ack"/);
});

test("Ably pre-connect commands cover supported Android operations and diagnostics", () => {
  for (const name of ["torch", "diagnostics", "speaker_volume", "settings_update", "mic_noise", "mic_sensitivity", "mic_gain", "night_mode"]) {
    assert.ok(monitor.includes('"' + name + '"') || monitor.includes('"' + name + '",'));
  }
  assert.match(monitor, /acknowledgement\.put\("data", networkInfo\(\)/);
  assert.match(app, /pending\.resolve\(payload\.data \?\? true\)/);
});

test("Android keeps ICE server config before creating a PeerConnection", () => {
  assert.match(monitor, /latestIceServers = bootstrap\.optJSONArray\("iceServers"\)/);
  assert.match(monitor, /engine\.setIceServers\(latestIceServers\)/);
  assert.match(rtc, /it\.startsWith\("turns:", true\)/);
});

test("Android scheduler accepts second-precision start and end times", () => {
  assert.match(mainActivity, /HH:mm:ss/);
  assert.match(mainActivity, /parseClockSeconds/);
  assert.match(mainActivity, /Calendar\.DAY_OF_YEAR/);
  assert.match(mainActivity, /指定時刻に予約/);
  assert.match(mainActivity, /今すぐ開始/);
  assert.match(mainActivity, /scheduleStartTime/);
  assert.doesNotMatch(mainActivity, /pollIntervalInput|startDelayInput|runDurationInput/);
});

test("Android config no longer resolves raw GitHub content hosts", () => {
  assert.ok(androidConfig.includes("REMOTE_CONFIG_URL"));
  assert.ok(androidConfig.includes("FALLBACK_GAS_URL"));
  assert.ok(!androidConfig.includes("raw.githubusercontent.com"));
  assert.match(mainActivity, /connectTimeout = 7000/);
});

test("remote video is displayed at intrinsic size and only shrunk to fit", () => {
  assert.match(read("../app.css"), /width:auto!important/);
  assert.match(read("../app.css"), /height:auto!important/);
  assert.match(read("../app.css"), /max-width:100%/);
  assert.match(read("../app.css"), /max-height:100%/);
});

test("Android keeps GAS polling low-rate while realtime transport is used", () => {
  assert.match(androidConfig, /POLL_SECONDS = 60L/);
  assert.match(monitor, /delay\(if \(rtc\?\.hasOpenControlChannel\(\)==true\) 250L else pollIntervalSeconds\*1000L\)/);
  assert.match(monitor, /DataChannel carries all live controls and telemetry/);
  assert.match(monitor, /"command" -> scope\.launch/);
});

test("public client config contains no relay credentials or API key", () => {
  assert.ok(Array.isArray(config.stunUrls) && config.stunUrls.every(url => url.startsWith("stun:")));
  assert.equal(config.pairingTokenTtlSeconds, 600);
  assert.equal(config.appVersion, "3.2.0");
  assert.ok(!Object.keys(config).some(key => /secret|api.?key/i.test(key)));
  assert.ok(config.gasUrl === "GAS_EXEC_URL_HERE" || config.gasUrl.startsWith("https://script.google.com/macros/s/"));
  assert.doesNotMatch(config.gasUrl, /:\w{8,}/);
});
