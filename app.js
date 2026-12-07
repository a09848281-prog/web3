import { createClient } from "https://cdn.jsdelivr.net/npm/@ably/pubsub-device@3.3.0/+esm";

const $ = (id) => document.getElementById(id);
const CONFIG_URL = new URL("./config.json", import.meta.url);
const PROTOCOL_VERSION = 3;
const SIGNAL_TTL_MS = 30_000;
const STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" }
];

class RemoteCameraApp {
  constructor() {
    this.config = null;
    this.ably = null;
    this.channel = null;
    this.pc = null;
    this.dc = null;
    this.device = null;
    this.controllerToken = "";
    this.sessionId = "";
    this.sessionStartedAt = 0;
    this.statsTimer = 0;
    this.elapsedTimer = 0;
    this.localMicStream = null;
    this.audioSender = null;
    this.signalQueue = [];
    this.seenMessages = new Set();
    this.scanStream = null;
    this.scanTimer = 0;
    this.scanBusy = false;
    this.barcodeDetector = null;
    this.pttTimer = 0;
    this.pttWasMuted = false;
    this.logEl = $("eventLog");
    this.remoteVideo = $("remoteVideo");
    this.remoteAudio = $("remoteAudio");
    this.bind();
    this.loadConfig();
  }

  bind() {
    $("openPairButton").addEventListener("click", () => this.openPairDialog());
    $("pairButton").addEventListener("click", () => this.openPairDialog());
    $("manualButton").addEventListener("click", () => this.openPairDialog(true));
    $("disconnectButton").addEventListener("click", () => this.disconnect());
    $("scanStartButton").addEventListener("click", () => this.startScanner());
    $("scanStopButton").addEventListener("click", () => this.stopScanner());
    $("submitCodeButton").addEventListener("click", () => this.pairByCode());
    $("clearLogButton").addEventListener("click", () => { this.logEl.replaceChildren(); });
    $("fullscreenButton").addEventListener("click", () => this.toggleFullscreen());
    $("fitButton").addEventListener("click", () => this.applyAspect());
    $("closeImageButton").addEventListener("click", () => $("imageDialog").close());
    $("muteButton").addEventListener("click", () => this.toggleMute());
    $("pttButton").addEventListener("pointerdown", (event) => this.startPtt(event));
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      $("pttButton").addEventListener(type, () => this.stopPtt());
    }
    $("pttButton").addEventListener("keydown", (event) => {
      if (event.code === "Space" || event.code === "Enter") { event.preventDefault(); this.startPtt(event); }
    });
    $("pttButton").addEventListener("keyup", (event) => {
      if (event.code === "Space" || event.code === "Enter") this.stopPtt();
    });
    $("volumeRange").addEventListener("input", () => this.setVolume());
    $("zoomRange").addEventListener("input", () => this.sendCommand("zoom", { value: Number($("zoomRange").value) }));
    $("qualitySelect").addEventListener("change", () => this.sendCommand("quality", { quality: $("qualitySelect").value }));
    $("fpsSelect").addEventListener("change", () => this.sendCommand("fps", { fps: Number($("fpsSelect").value) }));
    $("aspectSelect").addEventListener("change", () => this.applyAspect());
    document.querySelectorAll("[data-command]").forEach((button) => button.addEventListener("click", () => {
      const command = button.dataset.command;
      if (command === "snapshot") this.snapshot();
      else this.sendCommand(command, button.dataset.value ? { value: button.dataset.value } : {});
    }));
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && window.parent !== window) {
        window.parent.postMessage({ type: "rc-web3-escape" }, "*");
      }
    }, true);
    window.addEventListener("pagehide", () => this.stopScanner());
    window.addEventListener("pageshow", () => { if (this.remoteVideo.srcObject) this.remoteVideo.play().catch(() => {}); });
    this.remoteVideo.addEventListener("loadeddata", () => {
      $("videoPlaceholder").classList.add("hidden");
      $("liveBadge").classList.remove("hidden");
    });
    this.remoteVideo.addEventListener("emptied", () => {
      $("videoPlaceholder").classList.remove("hidden");
      $("liveBadge").classList.add("hidden");
    });
  }

  async loadConfig() {
    try {
      const response = await fetch(CONFIG_URL, { cache: "no-store" });
      if (!response.ok) throw new Error("config.jsonを読み込めません");
      this.config = await response.json();
      if (!this.config.gasUrl || this.config.gasUrl.includes("GAS_EXEC_URL_HERE")) {
        this.log("初期設定が必要です。docs/SETUP.md のGAS URL設定を行ってください。", "warning");
      }
      this.consumePairFragment();
    } catch (error) {
      this.log(error.message, "error");
    }
  }

  log(message, level = "info") {
    const item = document.createElement("li");
    item.textContent = `${new Date().toLocaleTimeString()} · ${message}`;
    item.dataset.level = level;
    this.logEl.prepend(item);
    while (this.logEl.children.length > 40) this.logEl.lastElementChild.remove();
    $("detailStatus").textContent = message;
  }

  setStatus(text, state = "neutral") {
    $("connectionText").textContent = text;
    $("connectionPill").className = `pill ${state}`;
  }

  openPairDialog(manual = false) {
    $("pairDialog").showModal();
    if (manual) $("pairCodeInput").focus();
  }

  async gas(action, payload = {}) {
    const gasUrl = this.config?.gasUrl;
    if (!gasUrl || !gasUrl.startsWith("https://script.google.com/macros/s/") || !gasUrl.endsWith("/exec")) {
      throw new Error("config.json にGASの /exec URLを設定してください。");
    }
    const requestId = `rc3_${crypto.randomUUID()}`;
    const frame = document.createElement("iframe");
    frame.name = requestId;
    frame.title = "GAS API response";
    frame.style.cssText = "position:fixed;width:1px;height:1px;left:-10000px;top:-10000px;border:0";
    const form = document.createElement("form");
    form.method = "POST";
    form.action = gasUrl;
    form.target = requestId;
    form.enctype = "application/x-www-form-urlencoded";
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "payload";
    input.value = JSON.stringify({ action, ...payload, requestId });
    form.append(input);
    document.body.append(frame, form);
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        window.removeEventListener("message", onMessage);
        window.clearTimeout(timeout);
        form.remove();
        frame.remove();
      };
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error); else resolve(value);
      };
      const onMessage = (event) => {
        if (event.source !== frame.contentWindow) return;
        if (event.origin !== "https://script.google.com" &&
            !event.origin.endsWith(".googleusercontent.com")) return;
        const data = event.data;
        if (!data || data.channel !== "remote-camera-gas" || data.requestId !== requestId) return;
        const result = data.result;
        if (!result?.ok) finish(new Error(result?.error || "GAS API error"));
        else finish(null, result);
      };
      const timeout = window.setTimeout(() => finish(new Error("GAS応答タイムアウト：URLとデプロイ権限を確認してください。")), 25_000);
      window.addEventListener("message", onMessage);
      try { form.submit(); }
      catch (error) { finish(error); }
    });
  }

  consumePairFragment() {
    const hash = location.hash.slice(1);
    const query = new URLSearchParams(location.search);
    const code = query.get("code");
    if (code && /^\d{8}$/.test(code)) {
      history.replaceState(null, "", location.pathname);
      $("pairCodeInput").value = code;
      this.pairByCode().catch((error) => this.log(error.message, "error"));
      return;
    }
    if (!hash.startsWith("pair=")) return;
    history.replaceState(null, "", location.pathname + location.search);
    try {
      const encoded = hash.slice(5).replace(/-/g, "+").replace(/_/g, "/");
      const raw = atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="));
      const pair = JSON.parse(raw);
      this.claimPair(pair).catch((error) => this.log(error.message, "error"));
    } catch {
      this.log("QRコードの形式が正しくありません。", "error");
    }
  }

  async pairByCode() {
    const code = $("pairCodeInput").value.trim();
    if (!/^\d{8}$/.test(code)) {
      this.log("ペアリングコードは8桁の数字で入力してください。", "warning");
      return;
    }
    try {
      this.setStatus("確認中");
      const result = await this.gas("pair_claim_code", { code, controllerName: navigator.userAgent.slice(0, 80) });
      await this.finishPair(result);
      $("pairDialog").close();
    } catch (error) {
      this.setStatus("ペアリング失敗", "error");
      this.log(error.message, "error");
    }
  }

  async claimPair(pair) {
    if (!pair || typeof pair !== "object" || pair.protocolVersion !== PROTOCOL_VERSION || !pair.pairId || !pair.token || !pair.deviceId) {
      throw new Error("QRコードに必要な項目がありません。");
    }
    const now = Date.now();
    if (!Number.isFinite(Number(pair.issuedAt)) || !Number.isFinite(Number(pair.expiresAt)) ||
        Number(pair.expiresAt) <= now || Number(pair.expiresAt) - Number(pair.issuedAt) > 120_000 ||
        Number(pair.issuedAt) > now + 30_000) {
      throw new Error("QRコードの有効期限が切れているか、発行時刻が不正です。Androidで再発行してください。");
    }
    this.setStatus("ペアリング確認中");
    const result = await this.gas("pair_claim", {
      pairId: String(pair.pairId), token: String(pair.token), deviceId: String(pair.deviceId),
      issuedAt: Number(pair.issuedAt || 0), controllerName: navigator.userAgent.slice(0, 80)
    });
    await this.finishPair(result);
  }

  async finishPair(result) {
    if (!result.deviceId || !result.controllerId || !result.controllerToken ||
        !result.sendChannel || !result.receiveChannel) {
      throw new Error("ペアリング応答が不完全です。AndroidとGASの両方をWeb3用に更新してください。");
    }
    this.device = {
      deviceId: result.deviceId,
      controllerId: result.controllerId,
      name: result.deviceName || "Androidカメラ",
      sendChannel: result.sendChannel,
      receiveChannel: result.receiveChannel
    };
    this.controllerToken = result.controllerToken;
    sessionStorage.setItem("rc3.controllerToken", this.controllerToken);
    sessionStorage.setItem("rc3.deviceId", this.device.deviceId);
    $("deviceInfo").textContent = `${this.device.name} · ${this.device.deviceId}`;
    $("peerCount").textContent = "1 / 3";
    this.log("ペアリングに成功しました。Ablyへ接続します。");
    await this.connectAbly();
    await this.beginCall();
  }

  async connectAbly() {
    const app = this;
    this.ably = createClient({
      authCallback: async (_params, callback) => {
        try {
          const data = await app.gas("ably_token", {
            role: "controller", deviceId: app.device.deviceId, controllerToken: app.controllerToken
          });
          callback(null, data.token);
        } catch (error) {
          callback(error, null);
        }
      }
    });
    this.ably.connection.on((state) => {
      $("ablyValue").textContent = state.current;
      if (state.current === "connected") this.log("Ably接続完了");
      if (state.current === "failed") this.log("Ably接続に失敗しました", "error");
    });
    this.receiveChannel = this.ably.channels.get(this.device.receiveChannel);
    this.sendChannel = this.ably.channels.get(this.device.sendChannel);
    await this.receiveChannel.subscribe("signal", (message) =>
      this.onSignal(message.data).catch((error) => this.log(error.message, "error"))
    );
    this.setStatus("ペアリング済み");
  }

  envelope(messageType, payload) {
    return {
      protocolVersion: PROTOCOL_VERSION, messageId: crypto.randomUUID(), messageType,
      deviceId: this.device.deviceId, sessionId: this.sessionId,
      senderId: "controller-" + this.device.controllerId,
      replyChannel: this.device.receiveChannel,
      timestamp: Date.now(), expiresAt: Date.now() + SIGNAL_TTL_MS,
      payload
    };
  }

  async publishSignal(messageType, payload) {
    if (!this.sendChannel) throw new Error("Ably送信用チャンネルがありません。");
    await this.sendChannel.publish("signal", this.envelope(messageType, payload));
  }

  async beginCall() {
    this.sessionId = crypto.randomUUID();
    this.pc = new RTCPeerConnection({ iceServers: STUN_SERVERS, iceTransportPolicy: "all", bundlePolicy: "max-bundle" });
    this.pc.addTransceiver("video", { direction: "recvonly" });
    const audio = this.pc.addTransceiver("audio", { direction: "sendrecv" });
    this.audioSender = audio.sender;
    this.dc = this.pc.createDataChannel("control", { ordered: true });
    this.dc.onopen = () => {
      $("dcValue").textContent = "OPEN";
      $("pttButton").disabled = false;
      $("disconnectButton").disabled = false;
      this.setStatus("映像接続中", "online");
      this.log("DataChannelが接続しました。");
    };
    this.dc.onclose = () => { $("dcValue").textContent = "CLOSED"; $("pttButton").disabled = true; };
    this.dc.onmessage = (event) => this.onControlMessage(event.data);
    this.pc.ontrack = (event) => {
      if (event.track.kind === "video") {
        this.remoteVideo.srcObject = event.streams[0] || new MediaStream([event.track]);
        this.remoteVideo.play().catch(() => this.log("映像再生には画面上の操作が必要です。", "warning"));
      } else if (event.track.kind === "audio") {
        const stream = event.streams[0] || new MediaStream([event.track]);
        this.remoteAudio.srcObject = stream;
        this.remoteAudio.volume = Number($("volumeRange").value) / 100;
        this.remoteAudio.play().catch(() => this.log("音声再生を開始できません。", "warning"));
      }
    };
    this.pc.onicecandidate = (event) => {
      if (event.candidate) this.publishSignal("ice", { candidate: event.candidate.toJSON() }).catch((e) => this.log(e.message, "error"));
    };
    this.pc.onconnectionstatechange = () => {
      const state = this.pc?.connectionState || "closed";
      this.log(`WebRTC: ${state}`);
      if (state === "connected") {
        this.sessionStartedAt = Date.now();
        this.elapsedTimer = window.setInterval(() => this.updateElapsed(), 1000);
        this.statsTimer = window.setInterval(() => this.collectStats(), 3000);
      }
      if (state === "failed") this.setStatus("直接接続に失敗", "error");
      if (state === "disconnected") this.setStatus("再接続中", "neutral");
    };
    this.pc.oniceconnectionstatechange = () => {
      if (this.pc?.iceConnectionState === "failed") this.log("ICE失敗：このネットワークではTURNなしの直接接続が成立しませんでした。", "error");
    };
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await this.publishSignal("offer", { description: this.pc.localDescription, polite: false });
    this.setStatus("接続要求送信済み");
    this.log("WebRTC Offerを送信しました。Android側の応答を待っています。");
    window.setTimeout(() => {
      if (this.pc?.connectionState !== "connected") this.log("接続待機が長引いています。Android待機状態とネットワークを確認してください。", "warning");
    }, 18_000);
  }

  async onSignal(message) {
    if (typeof message === "string") {
      try { message = JSON.parse(message); } catch { return; }
    }
    if (!message || message.protocolVersion !== PROTOCOL_VERSION || message.deviceId !== this.device?.deviceId) return;
    if (!Number.isFinite(Number(message.expiresAt)) || Number(message.expiresAt) <= Date.now()) return;
    if (!message.messageId || this.seenMessages.has(message.messageId)) return;
    this.seenMessages.add(message.messageId);
    if (this.seenMessages.size > 500) this.seenMessages.clear();
    if (message.sessionId !== this.sessionId) return;
    const payload = message.payload || {};
    if (message.messageType === "answer" && payload.description && this.pc) {
      await this.pc.setRemoteDescription(payload.description);
      for (const candidate of this.signalQueue.splice(0)) await this.pc.addIceCandidate(candidate);
      this.log("SDP Answerを受信しました。");
    } else if (message.messageType === "ice" && payload.candidate && this.pc) {
      const candidate = new RTCIceCandidate(payload.candidate);
      if (this.pc.remoteDescription) await this.pc.addIceCandidate(candidate);
      else this.signalQueue.push(candidate);
    } else if (message.messageType === "hangup") {
      this.log("Androidから切断通知を受信しました。", "warning");
      this.disconnect(false);
    } else if (message.messageType === "error") {
      this.log("Android RTCエラー: " + (payload.reason || "詳細不明"), "error");
    }
  }

  onControlMessage(raw) {
    let data;
    try { data = JSON.parse(raw); } catch { return; }
    if (data.type === "ack") this.log(`操作結果: ${data.command} / ${data.ok ? "成功" : "失敗"}`);
    if (data.type === "telemetry") {
      if (data.batteryPercent !== undefined) $("videoCaption").textContent = `Androidバッテリー ${data.batteryPercent}%`;
    }
  }

  sendCommand(command, payload = {}) {
    if (!this.dc || this.dc.readyState !== "open") {
      this.log("DataChannelが未接続のため操作できません。", "warning");
      return;
    }
    const commandId = crypto.randomUUID();
    this.dc.send(JSON.stringify({ type: "command", command, commandId, timestamp: Date.now(), payload }));
  }

  async startPtt(event) {
    if (!this.dc || this.dc.readyState !== "open" || $("pttButton").dataset.active === "1") return;
    if (event?.pointerId != null && event.currentTarget?.setPointerCapture) {
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    }
    $("pttButton").dataset.active = "1";
    $("pttButton").classList.add("active");
    $("pttButton").textContent = "送話中 · 離して終了";
    this.pttWasMuted = this.remoteAudio.muted;
    this.remoteAudio.muted = true;
    window.clearTimeout(this.pttTimer);
    this.pttTimer = window.setTimeout(() => this.stopPtt(), 180_000);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      if ($("pttButton").dataset.active !== "1") {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.localMicStream = stream;
      const track = stream.getAudioTracks()[0];
      await this.audioSender.replaceTrack(track);
      this.log("PTT送話を開始しました。180秒で自動解除されます。");
    } catch (error) {
      await this.stopPtt();
      this.log(`マイクを開始できません: ${error.message}`, "error");
    }
  }

  async stopPtt() {
    if ($("pttButton").dataset.active !== "1") return;
    $("pttButton").dataset.active = "0";
    window.clearTimeout(this.pttTimer);
    this.pttTimer = 0;
    $("pttButton").classList.remove("active");
    $("pttButton").textContent = "押して送話";
    try { await this.audioSender?.replaceTrack(null); } catch {}
    this.localMicStream?.getTracks().forEach((track) => track.stop());
    this.localMicStream = null;
    this.remoteAudio.muted = this.pttWasMuted;
  }

  setVolume() {
    const volume = Number($("volumeRange").value);
    this.remoteAudio.volume = Math.min(1, volume / 100);
    $("volumeValue").textContent = `${volume}%`;
  }

  toggleMute() {
    this.remoteAudio.muted = !this.remoteAudio.muted;
    $("muteButton").textContent = this.remoteAudio.muted ? "ミュート解除" : "音声ミュート";
  }

  applyAspect() {
    const value = $("aspectSelect").value.replace(":", "-");
    $("videoFrame").className = `video-frame ratio-${value}`;
  }

  async toggleFullscreen() {
    const frame = $("videoFrame");
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await frame.requestFullscreen();
    } catch { this.log("全画面表示はこのブラウザーで利用できません。", "warning"); }
  }

  snapshot() {
    if (!this.remoteVideo.videoWidth) return this.log("映像をまだ受信していません。", "warning");
    const canvas = document.createElement("canvas");
    canvas.width = this.remoteVideo.videoWidth;
    canvas.height = this.remoteVideo.videoHeight;
    canvas.getContext("2d").drawImage(this.remoteVideo, 0, 0);
    $("snapshotImage").src = canvas.toDataURL("image/jpeg", .82);
    $("imageDialog").showModal();
  }

  async collectStats() {
    if (!this.pc) return;
    try {
      const stats = await this.pc.getStats();
      for (const report of stats.values()) {
        if (report.type === "candidate-pair" && report.state === "succeeded" && report.currentRoundTripTime != null) $("rttValue").textContent = `${Math.round(report.currentRoundTripTime * 1000)} ms`;
        if (report.type === "inbound-rtp" && report.kind === "video") {
          if (report.framesPerSecond != null) $("fpsValue").textContent = report.framesPerSecond.toFixed(0);
          if (report.packetsLost != null) $("lossValue").textContent = report.packetsLost;
        }
      }
    } catch { /* diagnostics must not interrupt media */ }
  }

  updateElapsed() {
    if (!this.sessionStartedAt) return;
    const seconds = Math.floor((Date.now() - this.sessionStartedAt) / 1000);
    $("elapsedValue").textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }

  async startScanner() {
    if (!("BarcodeDetector" in window)) {
      $("scanMessage").textContent = "このブラウザーは内蔵QR検出に未対応です。標準カメラアプリでQRを読み取るか、8桁コードを入力してください。";
      return;
    }
    try {
      this.scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      $("scanVideo").srcObject = this.scanStream;
      await $("scanVideo").play();
      this.barcodeDetector = new BarcodeDetector({ formats: ["qr_code"] });
      $("scanMessage").textContent = "QRコードをカメラに映してください。";
      this.scanTimer = window.setInterval(() => this.scanFrame(), 250);
    } catch (error) {
      $("scanMessage").textContent = `カメラを起動できません: ${error.message}`;
    }
  }

  async scanFrame() {
    if (!this.barcodeDetector || $("scanVideo").readyState < 2) return;
    try {
      const codes = await this.barcodeDetector.detect($("scanVideo"));
      if (codes.length) {
        const value = codes[0].rawValue;
        this.stopScanner();
        $("pairDialog").close();
        const url = new URL(value);
        if (url.origin !== location.origin || !url.hash.startsWith("#pair=")) throw new Error("対応していないQRコードです。");
        location.hash = url.hash;
        this.consumePairFragment();
      }
    } catch (error) { this.log(error.message, "error"); }
  }

  stopScanner() {
    window.clearInterval(this.scanTimer);
    this.scanTimer = 0;
    this.scanStream?.getTracks().forEach((track) => track.stop());
    this.scanStream = null;
    $("scanVideo").srcObject = null;
  }

  async disconnect(notify = true) {
    await this.stopPtt();
    if (notify && this.sendChannel && this.sessionId) this.publishSignal("hangup", {}).catch(() => {});
    window.clearInterval(this.statsTimer);
    window.clearInterval(this.elapsedTimer);
    this.pc?.close();
    this.pc = null;
    this.dc = null;
    this.remoteVideo.srcObject = null;
    this.remoteAudio.srcObject = null;
    this.ably?.close();
    this.ably = null;
    this.channel = null;
    this.sendChannel = null;
    this.receiveChannel = null;
    this.controllerToken = "";
    this.device = null;
    this.sessionId = "";
    sessionStorage.removeItem("rc3.controllerToken");
    sessionStorage.removeItem("rc3.deviceId");
    $("peerCount").textContent = "0 / 3";
    $("deviceInfo").textContent = "ペアリングされていません。";
    $("disconnectButton").disabled = true;
    $("pttButton").disabled = true;
    $("elapsedValue").textContent = "--:--";
    $("dcValue").textContent = "未接続";
    $("ablyValue").textContent = "未接続";
    this.setStatus("未接続");
    this.log("接続を終了しました。");
  }
}

const app = new RemoteCameraApp();
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  $("installButton").classList.remove("hidden");
  $("installButton").onclick = async () => { await event.prompt(); $("installButton").classList.add("hidden"); };
});