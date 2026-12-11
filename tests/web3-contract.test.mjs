import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const app = read("../app.js");
const gas = read("../gas/Code.gs");
const monitor = read("../android/app/src/main/java/jp/a09848281/remotecamera/MonitorService.kt");
const scheduleReceiver = read("../android/app/src/main/java/jp/a09848281/remotecamera/MonitorScheduleReceiver.kt");
const motionCamera = read("../android/app/src/main/java/jp/a09848281/remotecamera/MotionMonitorCamera.kt");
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
const historyBuffer = read("../history-buffer.js");
const audioUtilsSource = read("../audio-utils.js");

test("Web viewer uses Ably for pairing/signalling and DataChannel for RTC controls", () => {
  assert.match(app, /@ably\/pubsub-device@3\.3\.0/);
  assert.match(app, /device\.sendChannel/);
  assert.match(app, /device\.receiveChannel/);
  assert.match(app, /connection\.whenState\("connected"\)/);
  assert.match(app, /ablySubscribed/);
  assert.match(app, /createDataChannel\("remote-control"/);
  assert.match(app, /pc\.onicecandidate/);
  assert.doesNotMatch(app, /waitIce\(pc/);
  assert.match(rtc, /onSignal\(sessionId, "ice"/);
  assert.match(rtc, /onState\("接続応答を送信しました。ICE候補を交換中…"/);
  assert.doesNotMatch(app, /api\(["']send_signal["']/);
  assert.doesNotMatch(app, /api\(["']poll_signals["']/);
});

test("QR and numeric pairing support one-use configurable expiry including unlimited", () => {
  assert.match(bookmarklet, /frame\.allow\s*=\s*"camera; microphone/);
  assert.match(app, /claimPairQr/);
  assert.match(app, /window\.jsQR\(pixels\.data/);
  assert.match(html, /jsQR\.min\.js/);
  assert.match(app, /pair\.expiryMode === "unlimited"/);
  assert.match(gas, /ALLOWED_CODE_TTL_MINUTES = \[0, 10, 60, 1440\]/);
  assert.match(gas, /pairingCodeIsActive_/);
  assert.match(monitor, /pairingCodeTtlMinutes/);
  assert.match(mainActivity, /無制限/);
  assert.match(gas, /function pairClaimQr_/);
});

test("Unlimited paired Web controllers persist until explicitly blocked or unpaired", () => {
  const countBody = gas.match(/function activeControllerCount_\(deviceId\) \{([\s\S]*?)\n\}/)?.[1] || "";
  const authBody = gas.match(/function authController_\(r\) \{([\s\S]*?)\n\}/)?.[1] || "";
  assert.ok(countBody.length > 0 && authBody.length > 0);
  assert.doesNotMatch(countBody, /30\s*\*\s*60\s*\*\s*1000|revoked/);
  assert.doesNotMatch(authBody, /30\s*\*\s*60\s*\*\s*1000|setValue\("revoked"\)/);
  assert.match(authBody, /lastSeen is telemetry only/);
  assert.match(gas, /function setDeviceControllerStatus_/);
  assert.match(gas, /function unpairDevice_/);
  assert.match(html, /ブロックまたは解除するまで保持/);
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
  assert.match(gas, /lastSeen is telemetry only/);
});

test("Android receives only Ably signalling messages, not remote control commands", () => {
  assert.match(ably, /PubSubDevice\.clientBuilder/);
  assert.match(ably, /camera:\$deviceId:from-controller/);
  assert.match(monitor, /sessionReplyChannels\[sessionId\]/);
  assert.match(monitor, /isTerminalFailure\(\)/);
  assert.match(monitor, /rtcEngineLock/);
  assert.match(monitor, /synchronized\(rtcEngineLock\)/);
  assert.match(monitor, /publishAblyErrorAndClear/);
  assert.match(ably, /ConnectionState\.failed/);
  assert.match(ably, /Failed to close partially initialized Ably client/);
    assert.match(monitor, /client\\.publish\\(target, sid, type, data\\)/);
  assert.match(monitor, /throw error/);
  assert.doesNotMatch(monitor, /optJSONArray\("signals"\)/);
  assert.doesNotMatch(monitor, /"command" -> scope\.launch/);
  assert.doesNotMatch(monitor, /processCommand\(command: JSONObject\)/);
});

test("All ordinary Android commands use correlated RTC DataChannel ACKs only", () => {
  assert.match(app, /function sendDataChannelCommand\(/);
  assert.match(app, /dcPendingCommands\.get\(requestId\)/);
  assert.match(app, /pending\.resolve\(d\.message\|\|true\)/);
  assert.match(app, /async function command\(name,payload=\{\}\)/);
  const commandStart = app.indexOf("async function command(name,payload={})");
  const commandBody = app.slice(commandStart, commandStart + 500);
  assert.match(commandBody, /sendDataChannelCommand/);
  assert.doesNotMatch(commandBody, /Ably|api\(/);
  assert.doesNotMatch(app, /sendAblyCommand|ablyPendingCommands|makeSignalEnvelope\("command"/);
  assert.doesNotMatch(app, /api\(["']send_command["']/);
  assert.match(app, /function queueDeviceSettingsSave\(/);
  assert.match(app, /api\("save_settings"/);
  assert.match(monitor, /handleDataChannelMessage\(/);
  assert.match(monitor, /executeDataChannelCommand\(/);
  assert.match(monitor, /"requestId",requestId/);
  assert.match(monitor, /"ok",true/);
  assert.doesNotMatch(monitor, /response\.optJSONArray\("commands"\)/);
});

test("PWA uses Ably realtime only and no longer exposes Web Push settings", () => {
  assert.match(app, /@ably\/pubsub-device@3\.3\.0/);
  assert.match(app, /device\.sendChannel/);
  assert.match(app, /device\.receiveChannel/);
  assert.doesNotMatch(app, /@ably\/pubsub-device@3\.3\.0\/push/);
  assert.doesNotMatch(app, /\.push\.activate\(\)|subscribeClient\(\)/);
  assert.doesNotMatch(html, /motionNotify|motionPushEnabled|motionPushNotify/);
  assert.doesNotMatch(serviceWorker, /addEventListener\(["']push["']/);
  assert.doesNotMatch(serviceWorker, /showNotification/);
});
test("Background Push camera detection is disabled; viewer-side motion analysis remains", () => {
  assert.match(html, /id="motionEnabled"/);
  assert.doesNotMatch(html, /motionPushEnabled|motionPushNotify|motionNotify/);
  assert.match(app, /function startMotionDetection/);
  assert.match(app, /function flushMotionEvents/);
  assert.match(monitor, /private fun syncMotionMonitorCamera\(\)/);
  assert.match(monitor, /putBoolean\("motionPushEnabled", false\)/);
  assert.doesNotMatch(monitor, /"push_motion"/);
});
test("PWA element IDs are unique and every statically referenced ID exists", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  const unique = new Set(ids);
  assert.equal(ids.length, unique.size, "HTML contains duplicate element IDs");
  const referenced = [...new Set([...app.matchAll(/\$\("([^"]+)"\)/g)].map(match => match[1]))];
  const missing = referenced.filter(id => !unique.has(id));
  assert.deepEqual(missing, [], "app.js references missing HTML elements");
});

test("PWA preserves paired devices and local preferences when browser storage is limited", () => {
  assert.match(app, /function storageGet\(/);
  assert.match(app, /function storageSet\(/);
  assert.match(app, /storageWriteUnavailable/);
  assert.match(app, /const merged = new Map\(savedDevices/);
  assert.match(app, /rc_live_settings_/);
});

test("GitHub Pages refuses to publish without a configured GAS URL", () => {
  assert.match(workflow, /Validate GAS deployment URL before publishing/);
  assert.match(workflow, /GAS_EXEC_URL_HERE/);
});

test("Web3 APK uses a separate application ID and increments its version", () => {
  assert.match(androidBuild, /applicationId = "jp\.a09848281\.remotecamera\.web3"/);
  assert.match(androidBuild, /versionCode = 600/);
  assert.match(androidBuild, /versionName = "4\.0\.0"/);
});
test("Android loads the published config with safe fallback URLs", () => {
  assert.ok(androidConfig.includes("https://a09848281-prog.github.io/web3/config.json"));
  assert.ok(!androidConfig.includes("raw.githubusercontent.com"));
  assert.ok(androidConfig.includes("FALLBACK_GAS_URL"));
  assert.ok(mainActivity.includes("Triple(cached"));
  assert.ok(mainActivity.includes("Triple(builtIn"));
  assert.ok(mainActivity.includes("private fun isValidGasUrl"));
  assert.ok(mainActivity.includes("ScrollView(this)"));
});

test("Service worker is versioned, app-scoped, and does not handle Push events", () => {
  assert.ok(serviceWorker.includes("remote-camera-web3-shell-v4.0.0"));
  assert.ok(serviceWorker.includes('startsWith("remote-camera-web3-shell-")'));
  assert.doesNotMatch(serviceWorker, /addEventListener\(["']push["']/);
  assert.doesNotMatch(serviceWorker, /notificationclick|showNotification/);
});
test("ICE is STUN-only: no TURN relay URLs or credentials are configured", () => {
  const iceFunction = gas.match(/function iceServers_\(\) \{([\s\S]*?)\n\}/)?.[1] || "";
  assert.ok(iceFunction.length > 0);
  assert.match(iceFunction, /stun:/);
  assert.doesNotMatch(iceFunction, /turns?:/i);
  assert.doesNotMatch(gas, /TURN_URLS|TURN_SHARED_SECRET|computeHmacSha1Signature/);
  assert.ok(rtc.includes('urls.filter { it.startsWith("stun:", true) }'));
  assert.doesNotMatch(rtc, /startsWith\("turns?:/);
  assert.match(app, /stun:/i);
  assert.match(app, /iceCandidatePoolSize:\s*1/);
});

test("Ably client initialization is serialized to avoid duplicate clients", () => {
  assert.match(app, /function ensureAbly\(device\)/);
  assert.match(app, /async function ensureAblyInternal\(device\)/);
  assert.match(app, /const previous = S\.ablyReady \|\| Promise\.resolve\(\)/);
  assert.match(app, /S\.ablyReady = task/);
});

test("iPad fullscreen has a CSS fallback when Safari rejects the Fullscreen API", () => {
  assert.match(app, /function updateFullscreenButton\(/);
  assert.match(app, /fullscreen-fallback/);
  assert.match(read("../app.css"), /body\.fullscreen-open/);
  assert.match(html, /id="fullscreen"/);
});

test("Android scheduler supports no-time unlimited wait and TimePicker scheduling", () => {
  assert.match(mainActivity, /TimePickerDialog/);
  assert.match(mainActivity, /hint = "時刻を選択"/);
  assert.match(mainActivity, /parseClockSeconds/);
  assert.match(mainActivity, /Calendar\.DAY_OF_YEAR/);
  assert.match(mainActivity, /putInt\("runDurationSeconds", 0\)/);
  const immediate = mainActivity.slice(
    mainActivity.indexOf("private fun startMonitoring(immediately: Boolean)"),
    mainActivity.indexOf("private fun startMonitoringNow(")
  );
  assert.ok(immediate.indexOf("if (immediately)") < immediate.indexOf("parseClockSeconds"));
  assert.match(immediate, /startMonitoringNow\(0\)/);
});
test("Android notification action stops the foreground monitor safely", () => {
  assert.match(mainActivity, /notificationOk/);
  assert.match(mainActivity, /ContextCompat\.startForegroundService\(this, stopIntent\)/);
  assert.match(monitor, /PendingIntent\.getForegroundService/);
  assert.match(monitor, /\.addAction\(android\.R\.drawable\.ic_media_pause, "監視を停止"/);
  assert.match(monitor, /stopMonitoringNow\(startId\)/);
});

test("Android keeps GAS polling low-rate for registration and revocation only", () => {
  assert.match(androidConfig, /POLL_SECONDS = 60L/);
  assert.match(monitor, /pollIntervalSeconds\*1000L/);
  assert.match(monitor, /GAS remains a low-rate registration, pairing and revocation fallback/);
  assert.doesNotMatch(monitor, /processCommand|optJSONArray\("commands"\)/);
});

test("Monthly app traffic is persisted locally and shown in the PWA", () => {
  assert.match(monitor, /TrafficStats\.getUidTxBytes/);
  assert.match(monitor, /usageMonthId/);
  assert.match(monitor, /usageMonthTx/);
  assert.match(monitor, /monthlyTotalBytes/);
  assert.match(html, /id="monthDataUsage"/);
  assert.match(app, /monthDataUsage/);
});

test("PWA exposes a simple microphone preset instead of advanced controls", () => {
  assert.match(html, /id="micMode"/);
  assert.match(html, /value="ambient"/);
  assert.match(html, /value="voice"/);
  assert.doesNotMatch(html, /id="micNoise"|id="micSensitivity"|id="micGain"/);
  assert.doesNotMatch(app, /\$\("micNoise"\)|\$\("micSensitivity"\)|\$\("micGain"\)/);
});

test("Web release and GAS API versions are aligned for this deployment", () => {
  assert.match(gas, /const version = "3\.11\.0"/);
  assert.equal(config.appVersion, "3.11.0");
});

test("Public client config is v3.11.0 STUN-only and contains no credentials", () => {
  assert.equal(config.appVersion, "3.11.0");
  assert.ok(Array.isArray(config.stunUrls) && config.stunUrls.every(url => url.startsWith("stun:")));
  assert.equal(config.pairingTokenTtlSeconds, 0);
  assert.deepEqual(config.pairingCodeTtlOptionsMinutes, [10, 60, 1440, 0]);
  assert.equal(config.networkMode, "stun-only");
  assert.equal(config.turnEnabled, false);
  assert.ok(!Object.keys(config).some(key => /secret|api.?key/i.test(key)));
  assert.ok(config.gasUrl === "GAS_EXEC_URL_HERE" || config.gasUrl.startsWith("https://script.google.com/macros/s/"));
  assert.doesNotMatch(config.gasUrl, /:\w{8,}/);
});


test("Every PWA RTC connect uses local STUN config instead of a GAS ICE fetch", () => {
  assert.match(app, /S\.cfg\.stunUrls/);
  assert.doesNotMatch(app, /api\(["']get_ice_config["']/);
  assert.match(app, /iceCandidatePoolSize:\s*1/);
  assert.equal(config.networkMode, "stun-only");
});

test("Connected settings are sent by RTC DataChannel before asynchronous persistence", () => {
  const start = app.indexOf("async function saveSettings()");
  const end = app.indexOf("\nfunction sendControl", start);
  const body = app.slice(start, end);
  assert.ok(body.indexOf('sendDataChannelCommand("settings_update"') < body.indexOf("queueDeviceSettingsSave"));
});

test("PWA announces its device type and Android stores the active viewer name", () => {
  assert.match(app, /function detectViewerDeviceName/);
  assert.match(app, /sendDataChannelCommand\("viewer_info"/);
  assert.match(monitor, /"viewer_info" ->/);
  assert.match(monitor, /putString\("lastViewerName", viewerName\)/);
  assert.match(mainActivity, /pairedViewerView/);
  assert.match(mainActivity, /viewerName/);
});

test("Android defaults to the widest rear camera using measured horizontal field of view", () => {
  assert.match(rtc, /SENSOR_INFO_PHYSICAL_SIZE/);
  assert.match(rtc, /horizontalFovDegrees/);
  assert.match(rtc, /thenByDescending/);
  assert.match(rtc, /背面・最広角/);
});

test("Flashlight follows the active WebRTC Camera2 session and reports its state", () => {
  assert.match(rtc, /fun setTorchEnabled\(enabled: Boolean\)/);
  assert.match(rtc, /CaptureRequest\.FLASH_MODE_TORCH/);
  assert.match(rtc, /CaptureRequest\.FLASH_MODE_OFF/);
  assert.match(rtc, /captureSession\.setRepeatingRequest/);
  assert.match(rtc, /CameraCharacteristics\.LENS_FACING_BACK/);
  assert.match(rtc, /CameraCharacteristics\.FLASH_INFO_AVAILABLE\) == true/);
  assert.match(monitor, /engine\.setTorchEnabled\(enabled\)/);
  assert.match(monitor, /rtc\?\.isTorchEnabled\(\) == true/);
  assert.doesNotMatch(monitor, /manager\.setTorchMode|torchCameraId/);
});

test("Mobile network changes trigger automatic connection recovery", () => {
  assert.match(app, /requestNetworkRecovery/);
  assert.match(app, /navigator\.connection\.addEventListener\("change"/);
  assert.match(app, /window\.addEventListener\("online"/);
});

test("Fullscreen fallback has an in-view exit control and never crops remote video", () => {
  assert.match(html, /id="fullscreenExit"/);
  assert.match(app, /fullscreenExit/);
  assert.match(app, /function updateFullscreenButton/);
  assert.match(app, /style\.objectFit = "contain"/);
  assert.match(read("../app.css"), /object-fit:contain!important/);
});

test("Pairing dialog close controls are bound directly for mobile Safari", () => {
  assert.match(app, /querySelectorAll\("\[data-dialog-close\]"\)/);
  assert.match(app, /dialog\.close\(\)/);
});

test("Bandwidth mode labels correspond to Android encoder limits", () => {
  assert.match(html, /約350kbps/);
  assert.match(html, /約650kbps/);
  assert.match(rtc, /"ultra" -> base\.copy\(fps = minOf\(base\.fps, 10\), bitrate = 350000\)/);
  assert.match(rtc, /"save" -> base\.copy\(fps = minOf\(base\.fps, 15\), bitrate = 650000\)/);
  assert.match(rtc, /"high" -> base\.copy\(bitrate = minOf\(3500000/);
});


test("Pair claim returns a scoped five-minute Ably bootstrap JWT in the same trusted response", () => {
  assert.match(gas, /result\.ablyBootstrapToken = auth\.token/);
  assert.match(gas, /result\.ablyBootstrapExpiresAt = auth\.expiresAt/);
  assert.match(gas, /function pairClaimQr_\([\s\S]*?ablyToken_\(/);
  assert.match(gas, /function pairClaimCode_\([\s\S]*?ablyToken_\(/);
  assert.match(app, /device\.bootstrapToken/);
  assert.match(app, /bootstrapTokenExpiresAt/);
  assert.match(app, /const \{ bootstrapToken, bootstrapTokenExpiresAt, \.\.\.persistable \} = device/);
  assert.match(app, /tokenValue = device\.bootstrapToken/);
});

test("Ably bootstrap JWT is stripped before browser storage persistence", () => {
  const start = app.indexOf("function saveDevices()");
  const end = app.indexOf("\nasync function loadConfig", start);
  const body = app.slice(start, end);
  assert.match(body, /safeDevices/);
  assert.match(body, /bootstrapToken/);
  assert.match(body, /storageSet\(STORAGE_KEY, JSON\.stringify\(safeDevices\)\)/);
});


test("Camera output keeps the selected lens native aspect ratio and auto-recovers from interruptions", () => {
  assert.doesNotMatch(html, /id="aspectRatio"/);
  assert.doesNotMatch(app, /aspectRatio/);
  assert.match(rtc, /SCALER_STREAM_CONFIGURATION_MAP/);
  assert.match(rtc, /getOutputSizes\(SurfaceTexture::class\.java\)/);
  assert.match(rtc, /CameraVideoCapturer\.CameraEventsHandler/);
  assert.match(rtc, /requestCameraRecovery/);
});

test("Android acknowledges completed pairing over Ably so APK state updates immediately", () => {
  assert.match(app, /announcePairingToAndroid/);
  assert.match(app, /publishAblyDeviceEvent\("paired"/);
  assert.match(monitor, /"paired" ->/);
  assert.match(monitor, /putBoolean\("serverPaired", true\)/);
  assert.match(monitor, /broadcastCode\("", expectedDeviceId\)/);
});

test("Android network changes notify the browser over Ably and use shorter recovery", () => {
  assert.match(monitor, /registerDefaultNetworkCallback/);
  assert.match(monitor, /"network_changed"/);
  assert.match(app, /message\.messageType === "network_changed"/);
  assert.match(app, /const waits = \[600, 1200, 2500/);
});

test("Android manifest declares audio-routing permission for the Web speaker volume control", () => {
  const manifest = read("../android/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /android\.permission\.MODIFY_AUDIO_SETTINGS/);
});

test("Web-to-Android microphone audio volume controls the communication speaker route", () => {
  assert.match(monitor, /MODE_IN_COMMUNICATION/);
  assert.match(monitor, /STREAM_VOICE_CALL/);
  assert.match(monitor, /applySpeakerVolume/);
  assert.match(html, /id="androidSpeakerVolume"/);
});

test("RTC descriptions require DTLS fingerprints and PWA shell updates are network-first", () => {
  assert.match(app, /a=fingerprint:sha-/);
  assert.match(monitor, /DTLS暗号化フィンガープリント/);
  assert.match(serviceWorker, /fetch\(request, \{ cache: "no-store" \}\)/);
  assert.match(serviceWorker, /remote-camera-web3-shell-v3\.11\.0/);
});

test("Bookmarklet uses the tracked source and offers a top-level fallback for iframe-restricted pages", () => {
  assert.match(app, /fetch\("\.\/bookmarklet\/bookmarklet\.txt"/);
  assert.match(bookmarklet, /別タブで開く/);
  assert.match(bookmarklet, /frame\.allow\s*=\s*"camera; microphone; autoplay; fullscreen; clipboard-write"/);
});


test("APK distinguishes paired-but-idle from an unpaired Web controller", () => {
  assert.match(mainActivity, /serverPaired/);
  assert.match(mainActivity, /ペアリング済み・接続待ち/);
  assert.match(mainActivity, /RTC接続中/);
});

test("Camera interruption recovery recreates the capturer instead of only retrying the old camera handle", () => {
  assert.match(rtc, /Recreating camera capturer failed/);
  assert.match(rtc, /Camera2Enumerator\(context\)/);
  assert.match(rtc, /startCaptureWithFallback\(/);
});

test("Android speaker volume is sent while dragging, then persisted on release", () => {
  assert.match(app, /speakerVolumeSendTimer/);
  assert.match(app, /sendDataChannelCommand\("volume", \{ percent \}\)/);
  assert.match(app, /androidSpeakerVolume.*addEventListener\("change"/s);
});


test("Android does not rotate a still-valid pairing code before its configured TTL", () => {
  assert.match(monitor, /Respect the selected TTL, including unlimited codes/);
  assert.match(monitor, /if \(!pairingCodeActive\) refreshCode\(\)/);
  assert.match(monitor, /if \(!codeActive\) refreshCode\(\)/);
  assert.doesNotMatch(monitor, /lastCodeRefresh > 8 \* 60 \* 1000L/);
});


test("Forced network-change recovery does not postpone an already sooner retry", () => {
  assert.match(app, /S\.reconnectDueAt/);
  assert.match(app, /if \(!forceReconnect \|\| \(S\.reconnectDueAt && S\.reconnectDueAt <= dueAt\)\) return/);
  assert.match(app, /requestedWait = initialWait === null/);
});

test("First-time WebRTC failures and unanswered offers enter automatic recovery", () => {
  assert.match(app, /autoReconnectEnabled: false/);
  assert.match(app, /S\.autoReconnectEnabled = true/);
  assert.match(app, /S\.handshakeTimer = setTimeout/);
  assert.match(app, /}, 30000\)/);
  assert.match(app, /if \(S\.autoReconnectEnabled && !S\.manualDisconnect\) scheduleReconnect\(null, false\)/);
  assert.match(app, /\["failed", "disconnected", "closed"\]\.includes\(state\)/);
});

test("Manual disconnect and blocked controllers stop automatic reconnect", () => {
  assert.match(app, /S\.autoReconnectEnabled = false/);
  assert.match(app, /message\.messageType === "blocked"[\s\S]{0,220}S\.manualDisconnect = true/);
  assert.match(app, /if \(automatic && \(!S\.autoReconnectEnabled \|\| S\.manualDisconnect\)\) return false/);
});

test("Automatic recovery avoids waiting for a best-effort hangup on a broken network", () => {
  assert.match(app, /if \(S\.pc\) await disconnect\(false, automatic, !automatic\)/);
});

test("PWA viewer frame is aspect-ratio based and keeps the entire video visible", () => {
  const css = read("../app.css");
  assert.match(css, /aspect-ratio:16\/9!important/);
  assert.match(css, /object-fit:contain!important/);
  assert.match(css, /max-height:min\(72dvh,760px\)/);
  assert.match(css, /@media\(max-width:760px\)/);
});

test("Android releases individual failed RTC sessions from viewer bookkeeping", () => {
  assert.match(rtc, /onConnectionState\(sessionId, "SESSION_FAILED"\)/);
  assert.match(monitor, /"SESSION_FAILED" -> scope\.launch/);
  assert.match(monitor, /closeRtcViewerSession\(sessionId\)/);
});

test("Android network recovery compares the active route and frees old RTC peers", () => {
  assert.match(monitor, /manager\.activeNetwork/);
  assert.match(monitor, /links\?\.linkAddresses/);
  assert.match(monitor, /networkRecoveryJob/);
  assert.match(monitor, /delay\(900L\)[\s\S]{0,500}closeRtcViewerSession/);
});

test("Android pairing card adapts its QR layout to narrow screens", () => {
  assert.match(mainActivity, /screenWidthDp < 390/);
  assert.match(mainActivity, /orientation = if \(compactLayout\) LinearLayout\.VERTICAL else LinearLayout\.HORIZONTAL/);
  assert.match(mainActivity, /P2P MONITORING  ·  WEB3 3\.9\.0/);
});

test("Bookmarklet clamps to tiny viewports, handles orientation changes and avoids host ID collisions", () => {
  assert.match(bookmarklet, /data-remote-camera-web3/);
  assert.match(bookmarklet, /getElementById\("rc-web3-overlay"\)/);
  assert.match(bookmarklet, /orientationchange/);
  assert.match(bookmarklet, /const viewport = \(\) =>/);
  assert.match(bookmarklet, /maxWidth: Math\.max\(1, initial\.width - 8\)/);
  assert.match(bookmarklet, /frame\.removeEventListener\("load", onFrameLoad\)/);
});


test("Android speaker slider uses communication volume first and media volume only as fallback", () => {
  const start = monitor.indexOf("private fun applySpeakerVolume");
  const end = monitor.indexOf("private fun registerNetworkCallback", start);
  const body = monitor.slice(start, end);
  assert.ok(body.indexOf("applyStreamVolume(audio, AudioManager.STREAM_VOICE_CALL") < body.indexOf("applyStreamVolume(audio, AudioManager.STREAM_MUSIC"));
  assert.match(body, /Voice-call volume is not adjustable; trying media stream/);
});

test("PWA v4.0.0 visible branding and local asset cache versions use package version", () => {
  const release = JSON.parse(read("../package.json")).version;
  assert.equal(release, "4.0.0");
  assert.equal(config.releaseVersion, release);
  assert.equal(config.appVersion, "3.11.0"); // Keep the deployed GAS API compatibility version independent.
  assert.ok(html.includes(`<title>Remote Camera Web3 · ${release}</title>`));
  assert.ok(html.includes(`<small>Web3 · ${release}</small>`));
  for (const asset of ["app.css", "motion-core.js", "audio-utils.js", "history-buffer.js", "app.js"]) {
    assert.ok(html.includes(`./${asset}?v=${release}`), `${asset} must use the current release for cache busting`);
  }
  assert.ok(serviceWorker.includes(`remote-camera-web3-shell-v${release}`));
});


test("Android paired controller management supports unlimited registrations while retaining the live RTC cap", () => {
  assert.match(gas, /function listDeviceControllers_/);
  assert.match(gas, /function setDeviceControllerStatus_/);
  assert.match(gas, /function controllerCapacity_/);
  assert.match(gas, /maxPairedControllers:\s*0/);
  assert.doesNotMatch(gas, /activeControllerCount_\(deviceId\)\s*>=\s*3/);
  assert.doesNotMatch(gas, /activeControllerCount_\(device\.deviceId\)\s*>=\s*3/);
  assert.match(rtc, /check\(peers\.size < 3\)/);
  assert.match(mainActivity, /登録上限なし/);
  assert.match(mainActivity, /同時接続最大3台/);
  assert.match(app, /登録上限なし/);
  assert.match(app, /同時接続は最大3台/);
  assert.match(monitor, /ACTION_BLOCK_CONTROLLER/);
  assert.match(app, /messageType === "blocked"/);
  assert.match(html, /id="viewerCapacity"/);
});

test("Pairing checks the Ably bootstrap dependency before consuming the one-use code", () => {
  assert.match(gas, /function ablyApiKeyParts_\(\)/);
  const codeClaim = gas.match(/function pairClaimCode_\(r\) \{([\s\S]*?)\n\}/)?.[1] || "";
  const qrClaim = gas.match(/function pairClaimQr_\(r\) \{([\s\S]*?)\n\}/)?.[1] || "";
  assert.ok(codeClaim.indexOf("ablyApiKeyParts_()") >= 0);
  assert.ok(codeClaim.indexOf("ablyApiKeyParts_()") < codeClaim.indexOf("claimDevice_("));
  assert.ok(qrClaim.indexOf("ablyApiKeyParts_()") >= 0);
  assert.ok(qrClaim.indexOf("ablyApiKeyParts_()") < qrClaim.indexOf("claimDevice_("));
  assert.match(gas, /one-time code is consumed/);
});

test("Bookmarklet source parses and has cleanup, mobile controls, and top-level fallback", () => {
  const source = bookmarklet.replace(/^javascript:/, "");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "bookmarklet.txt" }));
  assert.match(bookmarklet, /__rcCleanup/);
  assert.match(bookmarklet, /quick=1&embedded=1/);
  assert.match(bookmarklet, /別タブで開く/);
  assert.match(bookmarklet, /Web3を再読み込み/);
  assert.match(bookmarklet, /最大化/);
  assert.match(bookmarklet, /pointerdown/);
  assert.match(bookmarklet, /const link\s*=\s*document\.createElement\("a"\)/);
  assert.doesNotMatch(bookmarklet, /window\.open\(appUrl/);
  assert.match(bookmarklet, /camera; microphone; autoplay; fullscreen; clipboard-write/);
});
test("Pairing QR supports a normal HTTPS query URL and legacy URL fragments", () => {
  assert.match(mainActivity, /web3\/\?pair=/);
  assert.match(app, /url\.searchParams\.get\("pair"\)/);
  assert.match(app, /url\.hash\.startsWith\("#pair="\)/);
});
test("APK QR sharing uses FileProvider and URI read permission", () => {
  assert.match(mainActivity, /FileProvider\.getUriForFile/);
  assert.match(mainActivity, /Intent\.ACTION_SEND/);
  assert.match(read("../android/app/src/main/AndroidManifest.xml"), /androidx\.core\.content\.FileProvider/);
});
test("Scheduled monitoring pre-starts its foreground service and registers separate wake-up alarms", () => {
  assert.match(mainActivity, /action = MonitorService\.ACTION_SCHEDULE/);
  assert.match(mainActivity, /ContextCompat\.startForegroundService\(this, scheduleIntent\)/);
  assert.match(mainActivity, /savedStart == startAt && savedEnd == endAt/);
  assert.match(mainActivity, /開始 .* formatScheduleTime\(scheduledAt\).*終了/);
  assert.match(monitor, /MonitorScheduleAlarms\.schedule\(this, startAt, startAt \+ runSeconds \* 1000L\)/);
  assert.match(monitor, /startMonitoringForeground\("監視予約中：開始時刻まで待機"\)/);
  assert.match(scheduleReceiver, /setAlarmClock/);
  assert.match(scheduleReceiver, /setExactAndAllowWhileIdle/);
  assert.match(scheduleReceiver, /ACTION_SCHEDULE_START/);
  assert.match(scheduleReceiver, /ACTION_SCHEDULE_END/);
  assert.doesNotMatch(monitor, /armScheduledStart/);
});


test("P2P connected state is not overwritten by initial waiting state", () => {
  assert.match(app, /if\s*\(pc\.connectionState === "connected" \|\| control\.readyState === "open"\)/);
  assert.match(app, /status\("監視中・P2P直接接続", true\)/);
});
test("Viewer zoom supports bounded drag panning and reset", () => {
  assert.match(app, /function viewerPanLimits\(scale\)/);
  assert.match(app, /translate3d\(/);
  assert.match(app, /function beginViewerPan\(/);
  assert.match(app, /function moveViewerPan\(/);
});
test("Rear torch control uses the already selected rear capture session", () => {
  assert.match(rtc, /check\(!frontCamera\)/);
  assert.match(rtc, /readCameraField\(activeCapturer, "currentSession"\)/);
  assert.match(rtc, /CameraCaptureSession/);
  assert.match(rtc, /FLASH_MODE_TORCH/);
  assert.doesNotMatch(monitor, /setTorchMode|torchCameraId/);
});
test("Adaptive quality does not treat missing RTC stats as good network", () => {
  assert.match(app, /const hasRtt = Number\.isFinite\(rttMs\)/);
  assert.match(app, /const hasFps = Number\.isFinite/);
  assert.match(app, /const good = !bad && networkGood && fpsGood/);
});
test("Automatic FPS cannot exceed user selected FPS", () => {
  assert.match(app, /fps: Math\.min\(userFps, tier\.fps\)/);
  assert.match(monitor, /minOf\(payload\.optInt\("fps", currentFps\).*requestedFps\)/);
  assert.match(monitor, /minOf\(prefs\.getInt\("adaptiveFps", requestedFps\).*requestedFps\)/);
});
test("Changing FPS resets adaptive cache", () => {
  assert.match(monitor, /requestedDataMode != previousDataMode \|\| requestedFps != previousFps/);
});
test("Low tier resolution fallback selects smallest supported camera mode", () => {
  assert.match(rtc, /available\.minByOrNull \{ it\.first\.toLong\(\) \* it\.second\.toLong\(\) \}/);
});
test("Selected camera FPS respects Camera2 advertised range", () => {
  assert.match(rtc, /CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES/);
  assert.match(rtc, /minOf\(requestedFps\.coerceIn\(10, 60\), cameraMax/);
});
test("Camera capture format errors attempt capturer recovery", () => {
  assert.match(rtc, /Camera format update failed; recreating capturer/);
  assert.match(rtc, /Previous camera format could not be restored/);
});
test("Android telemetry separates requested FPS and active capture FPS", () => {
  assert.match(monitor, /videoTargetFps/);
  assert.match(monitor, /videoCaptureFps/);
  assert.match(rtc, /currentTargetFps\(\)/);
  assert.match(rtc, /currentCaptureFps\(\)/);
  assert.match(app, /Android目標 /);
  assert.match(app, /カメラ設定 /);
});
test("Zero Android speaker volume uses explicit mute and positive volume unmutes", () => {
  assert.match(monitor, /AudioManager\.ADJUST_MUTE/);
  assert.match(monitor, /AudioManager\.ADJUST_UNMUTE/);
  assert.match(monitor, /if \(percent == 0\)/);
});
test("Browser receive volume correctly clamps zero to zero gain", () => {
  const sandbox = { module: { exports: {} }, globalThis: {} };
  vm.runInNewContext(audioUtilsSource, sandbox);
  assert.equal(sandbox.module.exports.clampReceivePercent(0), 0);
  assert.equal(sandbox.module.exports.receiveGain(0), 0);
});
test("Final speaker slider change flushes pending debounce", () => {
  assert.match(app, /if \(speakerVolumeSendTimer\) clearTimeout\(speakerVolumeSendTimer\)/);
  assert.match(app, /speakerVolumeSendTimer = null;\s*saveSettings\(\)/);
});
test("Android route changes wait for stability and queue later changes", () => {
  assert.match(monitor, /stableSamples >= 2/);
  assert.match(monitor, /networkRecoveryPending = true/);
  assert.match(monitor, /while \(networkRecoveryPending && scope\.isActive\)/);
});
test("PWA attempts recovery after network restoration and tab resume", () => {
  assert.match(app, /window\.addEventListener\("online"/);
  assert.match(app, /requestNetworkRecovery\("visibility"\)/);
});
test("Network handover only releases the matching stale session", () => {
  assert.match(monitor, /sessionReplyChannels\[sessionId\] == replyChannel/);
});
test("Rejected video sender parameters produce visible state", () => {
  assert.match(rtc, /映像エンコード設定を受け付けませんでした/);
});
test("GAS API compatibility and web release versions are tracked separately", () => {
  assert.equal(config.appVersion, "3.11.0");
  assert.equal(JSON.parse(read("../package.json")).version, "4.0.0");
  assert.match(workflow, /web3-pages-v4-0-0-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(workflow, /cp -R preview-v3\.8\.3 dist\/preview-v3\.8\.3/);
});
test("Zoom pointer handling is attached to the video viewport", () => {
  assert.match(app, /\$\("videoPane"\)\.addEventListener\("pointerdown", beginViewerPan\)/);
  assert.match(app, /\$\("videoPane"\)\.addEventListener\("pointermove", moveViewerPan\)/);
});


test("Live controls sit below the video in a touch-scrollable dock with explicit scroll buttons", () => {
  const videoStart = html.indexOf('id="videoPane"');
  const videoEnd = html.indexOf("</div>", html.indexOf("<footer>", videoStart));
  const dockStart = html.indexOf('id="liveControlDock"');
  assert.ok(videoStart >= 0 && videoEnd > videoStart && dockStart > videoEnd);
  for (const id of ["liveOverlay", "liveControlDock", "liveControlsPrev", "liveControlsNext", "zoom", "fps", "receiveVolume", "livePtt", "liveTorch"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /id="fps" type="range" min="10" max="60"/);
  assert.match(app, /\$\("livePtt"\)\.addEventListener\("pointerdown"/);
  assert.match(app, /\$\("liveTorch"\)\.addEventListener\("click"/);
  assert.match(app, /function scrollLiveControls\(direction\)/);
  assert.match(app, /strip\.scrollBy\(\{left:direction/);
  assert.match(read("../app.css"), /\.liveOverlay\{[^}]*overflow-x:auto/s);
  assert.match(read("../app.css"), /\.liveOverlay::-webkit-scrollbar\{height:/);
  assert.match(read("../app.css"), /\.videoPane\.zoomActive #remoteVideo\{touch-action:none/);
  assert.doesNotMatch(read("../app.css"), /\.videoPane\.zoomActive\{touch-action:none/);
});

test("FPS stabilization uses decoded-frame deltas and also works in manual resolution modes", () => {
  assert.match(app, /videoPacketsReceived: packets/);
  assert.match(app, /videoPacketsLost: lost/);
  assert.match(app, /videoFramesDecoded: framesDecoded/);
  assert.match(app, /const receivedDelta = previousStats \? Math\.max\(0, packets - previousStats\.videoPacketsReceived\)/);
  assert.match(app, /const lostDelta = previousStats \? Math\.max\(0, lost - previousStats\.videoPacketsLost\)/);
  assert.match(app, /const decodedDelta = previousStats \? Math\.max\(0, framesDecoded - previousStats\.videoFramesDecoded\)/);
  assert.match(app, /function maybeAdaptQuality\(rttMs, lossPercent, measuredFps\)/);
  assert.match(app, /measuredFps < Math\.max\(8, targetFps \* 0\.68\)/);
  assert.doesNotMatch(app, /if \(selectedQuality !== "auto" && selectedMode !== "auto"\) return/);
  assert.match(monitor, /FPS stabilization is independent from the resolution\/data-mode auto/);
  assert.doesNotMatch(monitor, /if \(requestedQuality != "auto" && requestedDataMode != "auto"\) return/);
});

test("Exact schedules require permission and are restored after restart events", () => {
  assert.match(scheduleReceiver, /AlarmManager\.RTC_WAKEUP/);
  assert.match(scheduleReceiver, /setExactAndAllowWhileIdle/);
  assert.match(scheduleReceiver, /Intent\.ACTION_BOOT_COMPLETED/);
  assert.match(scheduleReceiver, /Intent\.ACTION_TIME_CHANGED/);
  assert.match(mainActivity, /ACTION_REQUEST_SCHEDULE_EXACT_ALARM/);
  assert.match(mainActivity, /completePendingExactAlarmSchedule/);
  assert.match(read("../android/app/src/main/AndroidManifest.xml"), /SCHEDULE_EXACT_ALARM/);
  assert.match(read("../android/app/src/main/AndroidManifest.xml"), /RECEIVE_BOOT_COMPLETED/);
});


test("Manual reconnect resets stale adaptive FPS state but automatic reconnect preserves it", () => {
  assert.match(app, /if \(!automatic\) resetAdaptiveQuality\(\)/);
  assert.match(app, /resetAdaptive = !automatic \|\| !S\.adaptive\.enabled/);
  assert.match(monitor, /settings\.optBoolean\("resetAdaptive", false\)/);
  assert.match(monitor, /val resetAdaptiveState = requestChanged \|\| resetAdaptive/);
  assert.match(monitor, /if \(resetAdaptiveState\) \{/);
  assert.match(monitor, /if \(automatic && !resetAdaptiveState\)/);
});

test("Automatic mode returns to its supported 20 FPS cap without overriding manual mode", () => {
  assert.match(app, /fps: autoMode \? Math\.min\(userFps, 20\) : userFps/);
  assert.match(app, /quality: autoQuality \? tier\.quality : selectedQuality/);
  assert.match(app, /dataMode: autoMode \? tier\.dataMode : selectedMode/);
});

test("v4.0.0 starts the schedule service while the Activity is visible", () => {
  const scheduleBlock = mainActivity.slice(
    mainActivity.indexOf("private fun scheduleMonitoringAt"),
    mainActivity.indexOf("private fun completePendingExactAlarmSchedule")
  );
  assert.match(scheduleBlock, /hasExactAlarmPermission/);
  assert.match(scheduleBlock, /action = MonitorService\.ACTION_SCHEDULE/);
  assert.match(scheduleBlock, /ContextCompat\.startForegroundService\(this, scheduleIntent\)/);
  assert.match(monitor, /if \(action == ACTION_SCHEDULE\) return scheduleMonitoring/);
  assert.match(monitor, /startMonitoringForeground\("監視予約中：開始時刻まで待機"\)/);
});

test("FPS adapts under manual 720p settings while preserving the selected image quality", () => {
  const start = monitor.indexOf("private fun applyAdaptiveQuality");
  const end = monitor.indexOf("private fun applySettings", start);
  const body = monitor.slice(start, end);
  assert.match(body, /currentQuality = if \(autoQuality\) quality else requestedQuality/);
  assert.match(body, /currentDataMode = if \(autoDataMode\) dataMode else requestedDataMode/);
  assert.match(body, /currentFps = fps/);
});

test("Full-screen view includes the scrollable control dock", () => {
  assert.match(html, /id="liveStage"/);
  assert.match(app, /const stage=\$\("liveStage"\)/);
  assert.match(app, /stage\.requestFullscreen\(\)/);
  assert.match(read("../app.css"), /\.liveStage:fullscreen/);
});


test("Android camera and microphone stream toggles are wired through acknowledged RTC DataChannel commands", () => {
  assert.match(html, /id="liveCameraStream"/);
  assert.match(html, /id="liveMicrophoneStream"/);
  assert.match(app, /toggleAndroidStream\("camera"\)/);
  assert.match(app, /toggleAndroidStream\("microphone"\)/);
  assert.match(app, /sendDataChannelCommand\(isCamera \? "camera_stream" : "microphone_stream"/);
  assert.match(monitor, /"camera_stream" ->/);
  assert.match(monitor, /"microphone_stream" ->/);
  assert.match(monitor, /"cameraEnabled"/);
  assert.match(monitor, /"microphoneEnabled"/);
  assert.match(rtc, /fun setCameraEnabled\(enabled: Boolean\)/);
  assert.match(rtc, /fun setMicrophoneEnabled\(enabled: Boolean\)/);
});

test("One-hour history buffer is local, rolling, segmented and connected to a seekable Web timeline", () => {
  assert.match(historyBuffer, /indexedDB\.open/);
  assert.match(historyBuffer, /const WINDOW_MS = 60 \* 60 \* 1000/);
  assert.match(historyBuffer, /const SEGMENT_MS = 15000/);
  assert.match(historyBuffer, /MAX_BYTES = 300 \* 1024 \* 1024/);
  assert.match(historyBuffer, /storeSegment\(record, this\.maxBytes\)/);
  assert.match(historyBuffer, /async pause\(\)/);
  assert.match(historyBuffer, /resume\(\)/);
  assert.match(html, /id="historySeek" type="range"/);
  assert.match(html, /id="historyVideo"/);
  assert.match(app, /function playHistoryAt\(/);
  assert.match(app, /function startHistoryBuffer\(/);
  assert.match(app, /historyBufferAutoEnabled\(\)/);
  assert.match(app, /RemoteCameraHistoryBuffer\.clear/);
  assert.match(workflow, /history-buffer\.js config\.json/);
  assert.match(serviceWorker, /history-buffer\.js/);
});

test("Android online/offline status is published through a least-privilege Ably status channel", () => {
  assert.match(gas, /capability\[namespace \+ ":status"\] = \["publish"\]/);
  assert.match(gas, /capability\[namespace \+ ":status"\] = \["subscribe"\]/);
  assert.match(ably, /camera:\$deviceId:status/);
  assert.match(ably, /publishDeviceStatus\(online: Boolean\)/);
  assert.match(monitor, /startStatusHeartbeat\(\)/);
  assert.match(monitor, /publishDeviceStatus\(true\)/);
  assert.match(monitor, /statusHeartbeatJob\?\.cancel\(\)/);
  assert.match(app, /S\.ablyStatusChannel\.subscribe\("status"/);
  assert.match(app, /function handleDeviceStatus\(/);
  assert.match(app, /Date\.now\(\) - reference > 35000/);
  assert.match(html, /id="deviceOnlineStatus"/);
});

test("Android offline presence stops RTC retry loops and resumes only after online returns", () => {
  const stateStart = app.indexOf("function setDeviceOnlineState(state)");
  const stateEnd = app.indexOf("\nfunction handleDeviceStatus", stateStart);
  const stateBody = app.slice(stateStart, stateEnd);
  assert.ok(stateStart >= 0 && stateEnd > stateStart);
  assert.match(stateBody, /if \(offline\)/);
  assert.match(stateBody, /disconnect\(false, false, false\)/);
  assert.match(app, /payload\.reason === "android_stopped"/);
  assert.match(monitor, /JSONObject\(\)\.put\("reason", "android_stopped"\)/);
  assert.match(stateBody, /S\.deviceStopCleanup/);
  assert.match(stateBody, /scheduleReconnect\(null, false, 700\)/);
  const retryStart = app.indexOf("function scheduleReconnect(");
  const retryEnd = app.indexOf("\nasync function disconnect", retryStart);
  const retryBody = app.slice(retryStart, retryEnd);
  assert.match(retryBody, /S\.deviceOnlineState === "offline" \|\| S\.deviceStopCleanup/);
  assert.match(app, /Androidがオフラインです。監視待機とネットワーク状態を確認してください。/);
});

test("Audio meter and zoom renderer avoid unnecessary work", () => {
  const meterStart = app.indexOf("function startAudioMeter()");
  const meterEnd = app.indexOf("\nfunction stopAudioMeter()", meterStart);
  const meterBody = app.slice(meterStart, meterEnd);
  assert.match(meterBody, /setTimeout\(tick, 200\)/);
  assert.doesNotMatch(meterBody, /requestAnimationFrame\(tick\)/);
  assert.match(app, /zoom > 100 \? .* : "none"/);
  assert.match(read("../app.css"), /\.videoPane\.zoomActive video\{will-change:transform\}/);
});

test("New installations use a lighter 720p streaming preset", () => {
  assert.match(html, /option value="auto" selected>軽量・自動/);
  assert.match(html, /id="fps"[^>]*value="20"/);
  assert.match(monitor, /currentDataMode = "auto"/);
  assert.match(rtc, /currentDataMode = "auto"/);
  assert.match(monitor, /if \(resetAdaptiveState\) "auto"/);
  assert.match(monitor, /currentFps = 20/);
  assert.match(rtc, /currentFps = 20/);
});

test("Android releases stale RTC viewer sessions when a browser page closes its DataChannel", () => {
  assert.match(rtc, /DataChannel\.State\.CLOSED/);
  assert.match(rtc, /Remote viewer DataChannel closed/);
  assert.match(rtc, /peers\[sessionId\] === peer/);
  assert.match(rtc, /controlChannels\[sessionId\] === channel/);
  assert.match(rtc, /failSession\(sessionId, peer, "Remote viewer DataChannel closed"\)/);
  assert.match(monitor, /"SESSION_FAILED" -> scope\.launch/);
});

test("Android RTC keeps IPv6 available and gathers new candidates after route changes", () => {
  assert.match(rtc, /disableIPv6OnWifi = false/);
  assert.match(rtc, /GATHER_CONTINUALLY/);
  assert.match(rtc, /onIceCandidate\(candidate: IceCandidate\)/);
  assert.match(rtc, /onSignal\(sessionId, "ice"/);
});

test("Web and Android receive multiple public STUN endpoints without enabling TURN", () => {
  assert.ok(config.stunUrls.includes("stun:stun.cloudflare.com:3478"));
  const ice = gas.match(/function iceServers_\(\) \{([\s\S]*?)\n\}/)?.[1] || "";
  assert.match(ice, /stun:stun\.l\.google\.com:19302/);
  assert.match(ice, /stun:stun1\.l\.google\.com:19302/);
  assert.match(ice, /stun:stun\.cloudflare\.com:3478/);
  assert.equal(config.turnEnabled, false);
  assert.equal(config.networkMode, "stun-only");
  assert.doesNotMatch(gas, /turns?:/i);
});

test("Trickle ICE candidates are serialized in callback order on Web and Android", () => {
  assert.match(app, /let icePublishChain = Promise\.resolve\(\)/);
  assert.match(app, /queueLocalIceCandidate\(candidate\)/);
  assert.match(rtc, /outgoingIceQueues/);
  assert.match(rtc, /Channel<JSONObject>\(Channel\.UNLIMITED\)/);
  assert.match(rtc, /outgoingIceQueue\.trySend\(value\)/);
  assert.match(rtc, /for \(candidate in outgoingIceQueue\)/);
  assert.match(rtc, /outgoingIceQueues\.remove\(sessionId\)\?\.close\(\)/);
});

test("Queued Web ICE candidates cannot leak into a replacement device or session", () => {
  assert.match(app, /const iceSessionId = S\.session/);
  assert.match(app, /S\.pc !== pc \|\| S\.session !== iceSessionId/);
  assert.match(app, /S\.device\.deviceId !== device\.deviceId/);
});

test("Viewer diagnostics report selected ICE candidate type and address family without exposing IP addresses", () => {
  assert.match(app, /selectedCandidatePair = item/);
  assert.match(app, /candidatePairType/);
  assert.match(app, /addressFamily/);
  assert.match(app, /"IPv6" : address\.includes\("\."\) \? "IPv4"/);
});


test("Viewer sends one-way DataChannel heartbeats every five seconds and stops them on close", () => {
  assert.match(app, /function startViewerHeartbeat\(pc, channel\)/);
  assert.match(app, /channel\.send\(JSON\.stringify\(\{ type: "heartbeat", sentAtMs: Date\.now\(\) \}\)\)/);
  assert.match(app, /setInterval\(send, 5000\)/);
  assert.match(app, /function stopViewerHeartbeat\(\)/);
  assert.match(app, /stopViewerHeartbeat\(\);\s*rejectPendingDataChannelCommands/);
  assert.match(app, /startViewerHeartbeat\(pc, control\)/);
});

test("Android expires an individual Web viewer after 15 seconds without heartbeat and returns to standby when last viewer leaves", () => {
  assert.match(rtc, /fun hasOpenControlChannel\(sessionId: String\)/);
  assert.match(monitor, /lastViewerHeartbeatAtMs = ConcurrentHashMap/);
  assert.match(monitor, /now - it\.value >= 15_000L/);
  assert.match(monitor, /heartbeat\.optString\("type"\) == "heartbeat"/);
  assert.match(monitor, /lastViewerHeartbeatAtMs\.remove\(sessionId, observedAt\)/);
  assert.match(monitor, /closeRtcViewerSession\(sessionId\)/);
  assert.match(monitor, /映像を解放して監視待機中/);
  assert.match(monitor, /応答がないWeb端末だけ切断しました/);
});

test("Viewer liveness timestamps and cleanup are isolated per session for multi-viewer use", () => {
  assert.match(monitor, /lastViewerHeartbeatAtMs\[sessionId\]/);
  assert.match(monitor, /lastViewerHeartbeatAtMs\.remove\(sessionId\)/);
  assert.match(monitor, /engine\.hasOpenControlChannel\(sessionId\)/);
  assert.match(rtc, /fun peerCount\(\):Int=peers\.size/);
  assert.match(monitor, /if \(\(rtc\?\.peerCount\(\) \?: 0\) == 0\)/);
});

test("History clips are stitched into a sequential MediaSource timeline with a rolling decode buffer", () => {
  assert.match(app, /new MediaSource\(\)/);
  assert.match(app, /mediaSource\.addSourceBuffer\(mime\)/);
  assert.match(app, /sourceBuffer\.mode = "sequence"/);
  assert.match(app, /item\.blob\.arrayBuffer\(\)/);
  assert.match(app, /sourceBuffer\.appendBuffer\(buffer\)/);
  assert.match(app, /function pumpHistoryMediaAppend\(/);
  assert.match(app, /function pruneHistoryMediaBuffer\(/);
  assert.match(app, /video\.currentTime\) - 45/);
  assert.match(app, /function fallbackHistoryPlayback\(/);
});

test("History MediaSource appending is serialized and unsupported formats use a safe fallback", () => {
  assert.match(app, /historyAppendInFlight/);
  assert.match(app, /sourceBuffer\.updating \|\| S\.historyAppendInFlight/);
  assert.match(app, /sourceBuffer\.addEventListener\("updateend"/);
  assert.match(app, /MediaSource\.isTypeSupported\(mime\)/);
  assert.match(app, /QuotaExceededError/);
  assert.match(app, /連続再生できないため、区間別再生へ切り替えました/);
});

test("History labels identify full calendar date and time for start, end and selected playback position", () => {
  assert.match(app, /function historyDateTime\(ms\)/);
  assert.match(app, /year: "numeric", month: "2-digit", day: "2-digit"/);
  assert.match(app, /historyDateTime\(first\.startMs\)/);
  assert.match(app, /historyDateTime\(last\.endMs\)/);
  assert.match(app, /historyCurrentLabel/);
  assert.match(html, /開始日時/);
  assert.match(html, /最新日時/);
  assert.match(html, /選択中:/);
});

test("FPS auto-stabilization can be independently enabled or disabled and persists per Android device", () => {
  assert.match(html, /id="fpsAutoStabilize" type="checkbox" checked/);
  assert.match(app, /fpsAutoStabilize/);
  assert.match(app, /rc_fps_stabilize_/);
  assert.match(app, /S\.adaptive\.enabled = \$\("fpsAutoStabilize"\)\.checked/);
  assert.match(app, /if \(!S\.adaptive\.enabled\) return/);
  assert.match(app, /resetAdaptive: true/);
  assert.match(monitor, /settings\.optBoolean\("resetAdaptive", false\)/);
  assert.match(monitor, /remove\("adaptiveQuality"\)/);
  assert.match(monitor, /remove\("adaptiveFps"\)/);
});


test("Android standby decision uses active PeerConnections rather than delayed viewer-name metadata", () => {
  assert.match(monitor, /val engine = rtc\s*if \(engine != null\) engine\.closeSession\(sessionId\)/);
  assert.match(monitor, /val viewersRemain = engine\?\.hasPeers\(\) == true/);
  assert.match(monitor, /prefs\.edit\(\)\.putBoolean\("viewerConnected", viewersRemain\)/);
  assert.match(monitor, /if \(noViewersRemain\) notifyState\("Web端末なし・監視待機中"\)/);
});


test("v4 buffers early ICE candidates until the matching Android RTC peer is created", () => {
  assert.match(monitor, /data class PendingAblyIce/);
  assert.match(monitor, /private fun queueOrApplyAblyIce\(/);
  assert.match(monitor, /pendingAblyIce\.getOrPut\(sessionId\)/);
  assert.match(monitor, /sessionReplyChannels\[sessionId\] = replyChannel/);
  assert.match(monitor, /engine\.hasSession\(sessionId\)/);
  assert.match(monitor, /queued\.filter/);
  assert.match(monitor, /engine\.addRemoteIceCandidate\(sessionId, item\.candidate\)/);
});

test("v4 expires incomplete Android RTC handshakes before a DataChannel opens", () => {
  assert.match(rtc, /handshakeTimeoutJobs/);
  assert.match(rtc, /delay\(45_000L\)/);
  assert.match(rtc, /controlChannels\[sessionId\]\?\.state\(\) != DataChannel\.State\.OPEN/);
  assert.match(rtc, /failSession\(sessionId, peer, "RTC接続開始から45秒以内にDataChannelが開きませんでした。"/);
  assert.match(rtc, /handshakeTimeoutJobs\.remove\(sessionId\)\?\.cancel\(\)/);
});

test("v4 releases the Android audio capture module and factory when the last viewer exits", () => {
  assert.match(rtc, /private fun releaseIdleResources\(\)/);
  assert.match(rtc, /audioTrack\?\.setEnabled\(false\)/);
  assert.match(rtc, /factory\?\.dispose\(\)/);
  assert.match(rtc, /audioDeviceModule\?\.release\(\)/);
  assert.match(rtc, /if \(peers\.isEmpty\(\)\) releaseIdleResources\(\)/);
  assert.match(rtc, /remoteDescriptionReady\.clear\(\)/);
  assert.match(rtc, /pendingRemoteIce\.clear\(\)/);
});

test("v4 keeps the Web handshake watchdog until both ICE/DTLS and DataChannel are ready", () => {
  assert.match(app, /if \(control\.readyState === "open"\) \{[\s\S]*?S\.handshakeTimer = null;/);
  assert.match(app, /pc\.connectionState !== "connected" \|\| control\.readyState !== "open"/);
  assert.match(app, /\}, 45000\);/);
});

test("v4 prevents pending Offer work from recreating RTC after monitor stop", () => {
  assert.match(monitor, /@Volatile private var stopping = false/);
  assert.match(monitor, /stopping = true/);
  assert.match(monitor, /if \(stopping\) return/);
  assert.match(monitor, /private fun disposeAllRtcSessions\(\)/);
  assert.match(monitor, /synchronized\(rtcEngineLock\)/);
});
