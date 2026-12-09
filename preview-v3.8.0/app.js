"use strict";

const $ = id => document.getElementById(id);
const STORAGE_KEY = "rc_paired_devices_web3_v3";
const SELECTED_KEY = "rc_selected_device_web3_v3";
const S = {
  cfg: null,
  apiVersion: "",
  ably: null, ablyDeviceId: "", ablySendChannel: null, ablyReceiveChannel: null, ablySubscribed: false,
  ablyReady: null, ablySeenMessages: new Set(), dcPendingCommands: new Map(), pendingRemoteIce: [], pairQrStream: null, pairQrTimer: null, pairBarcodeDetector: null, pairQrBusy: false,
  lastGasTimingMs: null,
  devices: [],
  device: null,
  pc: null,
  connecting: false,
  mic: null,
  remoteAudioTracks: [],
  pttActive: false,
  session: "",
  seq: 0,
  map: null,
  marker: null,
  route: null,
  history: [],
  lastLocation: null,
  followMap: true,
  locationRefreshTimer: null,
  deviceTelemetry: null,
  deviceDiagnostics: null, control: null, statsTimer: null, reconnectTimer: null, reconnectDueAt: 0, reconnectAttempts: 0, autoReconnectEnabled: false, everConnected: false, torchEnabled: false, reservationTimer: null, fullscreenFallback: false, handshakeTimer: null,
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  motion: { enabled: false, sensitivity: 3, timer: null, previous: null, streak: 0, lastEventAt: 0, sendingDevices: new Set(), retryTimer: null },
  adaptive: { tier: 2, bad: 0, good: 0, lastChange: 0 },
  audioContext: null, remoteGain: null, remoteAudioSource: null, remoteAnalyser: null,
  flashAvailable: false,
  rewind: { segments: [], recorder: null, track: null, active: false, timer: null, bytes: 0, selectedAt: 0, followLatest: true, objectUrl: "", sessionId: "", currentSegmentId: "", nextId: 1, segmentStarting: false, seeking: false, error: "" },
  youtube: { player: null, playerPromise: null, apiPromise: null, ready: false, playerState: -1, selection: null, status: "YouTubeの共有URLを読み込んでください。" },
  youtubeAudio: { sending: false, stream: null, sender: null, originalTrack: null },
  audioMeterFrame: null, receiveVolume: 70, remoteAudioMuted: false,
  pttLocked: false, pttStartedAt: 0, pttTimeout: null, pttKeyActive: false,
  wakeLock: null, keepAwakeWanted: false,
  videoWatchdogTimer: null, videoFrameCallbackId: null, videoUsesFrameCallback: false,
  zoomPanX: 0, zoomPanY: 0, zoomDrag: null,
  hasReceivedVideoFrame: false, lastVideoFrameAt: 0, connectedAt: 0, sessionTimer: null,
  manualDisconnect: false, reconnectResetTimer: null,
  settingsSaveQueue: Promise.resolve()
};


function prepareAudioOutput() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return false;
  try {
    if (!S.audioContext) {
      S.audioContext = new AudioContextClass();
      S.remoteGain = S.audioContext.createGain();
      S.remoteGain.gain.value = AudioUtils.receiveGain(S.receiveVolume);
      S.remoteGain.connect(S.audioContext.destination);
    }
    if (S.audioContext.state === "suspended") {
      S.audioContext.resume().catch(error => console.debug("AudioContext resume failed", error));
    }
    return true;
  } catch (error) {
    console.warn("Web Audio output setup failed; use media element audio", error);
    return false;
  }
}

function attachRemoteAudio() {
  const tracks = S.remoteAudioTracks.filter(track => track.readyState === "live");
  if (!tracks.length) {
    $("audioState").textContent = "Androidマイク待機中";
    stopAudioMeter();
    return;
  }
  if (!prepareAudioOutput()) {
    $("remoteVideo").muted = S.remoteAudioMuted;
    $("remoteVideo").volume = Math.min(1, AudioUtils.receiveGain(S.receiveVolume));
    $("audioState").textContent = "Androidマイク受信中（標準音声）";
    return;
  }
  try {
    if (S.remoteAudioSource) {
      try { S.remoteAudioSource.disconnect(); } catch (_) {}
      S.remoteAudioSource = null;
    }
    if (S.remoteAnalyser) {
      try { S.remoteAnalyser.disconnect(); } catch (_) {}
      S.remoteAnalyser = null;
    }
    const audioStream = new MediaStream(tracks);
    S.remoteAudioSource = S.audioContext.createMediaStreamSource(audioStream);
    S.remoteAnalyser = S.audioContext.createAnalyser();
    S.remoteAnalyser.fftSize = 512;
    S.remoteAudioSource.connect(S.remoteAnalyser);
    S.remoteAnalyser.connect(S.remoteGain);
    $("remoteVideo").muted = true;
    S.remoteGain.gain.setTargetAtTime(
      S.remoteAudioMuted ? 0 : AudioUtils.receiveGain(S.receiveVolume),
      S.audioContext.currentTime,
      0.04
    );
    startAudioMeter();
    $("audioState").textContent = "Androidマイク受信中";
    if (S.audioContext.state === "suspended") {
      S.audioContext.resume().catch(error => console.debug("Remote audio resume failed", error));
    }
  } catch (error) {
    console.warn("Remote audio routing failed; using video element fallback", error);
    S.remoteAudioSource = null;
    S.remoteAnalyser = null;
    $("remoteVideo").muted = S.remoteAudioMuted;
    $("remoteVideo").volume = Math.min(1, AudioUtils.receiveGain(S.receiveVolume));
    $("audioState").textContent = "Androidマイク受信中（標準音声へ切替）";
  }
}

function parseYouTubeSelection(raw) {
  const input = String(raw || "").trim();
  if (!input) throw Error("YouTubeの動画URLを入力してください。");
  const url = new URL(/^https:\/\//i.test(input) ? input : "https://" + input);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (url.protocol !== "https:" || !["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].includes(host)) {
    throw Error("HTTPS形式のYouTube公式URLだけを指定してください。");
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const videoId = host === "youtu.be" ? (segments[0] || "") :
    (url.searchParams.get("v") || (["shorts", "live", "embed"].includes(segments[0]) ? (segments[1] || "") : ""));
  const playlistId = url.searchParams.get("list") || "";
  if (videoId && !/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw Error("動画IDの形式が正しくありません。");
  if (playlistId && !/^[A-Za-z0-9_-]{10,128}$/.test(playlistId)) throw Error("再生リストIDの形式が正しくありません。");
  if (!videoId && !playlistId) throw Error("動画または再生リストの共有URLを指定してください。");
  return { videoId, playlistId };
}

function updateYouTubeUi(message) {
  if (message) S.youtube.status = message;
  $("youtubeStatus").textContent = S.youtube.status;
  $("youtubePlay").disabled = !S.youtube.ready;
  $("youtubeStop").disabled = !S.youtube.ready;
  $("youtubePlay").textContent = S.youtube.playerState === 1 ? "⏸ 一時停止" : "▶ PWAで再生";
  $("youtubeSendAudio").disabled = !S.pc || S.pc.connectionState !== "connected" || S.control?.readyState !== "open";
  $("youtubeSendAudio").textContent = S.youtubeAudio.sending ? "🔇 Androidへの音声送信 OFF" : "🎙 Androidへ音声送信 ON";
  $("youtubeSendAudio").classList.toggle("active", S.youtubeAudio.sending);
}

function loadYouTubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (S.youtube.apiPromise) return S.youtube.apiPromise;
  S.youtube.apiPromise = new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      S.youtube.apiPromise = null;
      reject(Error("YouTubeプレイヤーAPIの読み込みがタイムアウトしました。通信状態を確認してください。"));
    }, 20000);
    window.onYouTubeIframeAPIReady = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(window.YT);
    };
    let script = document.querySelector('script[data-rc-youtube-api="1"]');
    if (!script) {
      script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.dataset.rcYoutubeApi = "1";
      script.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        S.youtube.apiPromise = null;
        reject(Error("YouTubeプレイヤーAPIを読み込めませんでした。"));
      };
      document.head.appendChild(script);
    }
  });
  return S.youtube.apiPromise;
}

async function ensureYouTubePlayer() {
  await loadYouTubeApi();
  if (S.youtube.ready && S.youtube.player) return S.youtube.player;
  if (S.youtube.playerPromise) return S.youtube.playerPromise;
  S.youtube.playerPromise = new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      S.youtube.player = null;
      S.youtube.playerPromise = null;
      reject(Error("YouTubeプレイヤーの準備がタイムアウトしました。"));
    }, 20000);
    try {
      S.youtube.player = new YT.Player("youtubePlayer", {
        width: "100%",
        height: "270",
        playerVars: { playsinline: 1, controls: 1, enablejsapi: 1, origin: location.origin, rel: 0 },
        events: {
          onReady: event => {
            if (settled) {
              try { event.target.destroy(); } catch (_) {}
              return;
            }
            settled = true;
            clearTimeout(timeout);
            S.youtube.player = event.target;
            S.youtube.ready = true;
            updateYouTubeUi("YouTubeプレイヤー準備完了。動画を選択してPWA内で再生してください。");
            resolve(event.target);
          },
          onStateChange: event => {
            S.youtube.playerState = event.data;
            if ([0, 2, 5].includes(event.data) && S.youtubeAudio.sending) {
              stopYouTubeAudioSend().catch(error => console.warn("Audio send stop after YouTube playback paused", error));
            } else if (event.data === 3 && S.youtubeAudio.sending && S.youtubeAudio.originalTrack) {
              S.youtubeAudio.originalTrack.enabled = false;
              updateYouTubeUi("YouTube読み込み中のためAndroidへの音声送信を一時停止しています。");
            } else if (event.data === 1 && S.youtubeAudio.sending && S.youtubeAudio.originalTrack) {
              S.youtubeAudio.originalTrack.enabled = true;
              updateYouTubeUi("YouTube音声をAndroidへ送信中です。");
            }
            if (event.data === 1) updateYouTubeUi("YouTubeをPWA内で再生中です。");
            else if (event.data === 2) updateYouTubeUi("YouTubeを一時停止しました。");
            else if (event.data === 0) updateYouTubeUi("動画が終了しました。");
            else if (event.data === 5) updateYouTubeUi("動画を読み込みました。再生ボタンで再生できます。");
          },
          onAutoplayBlocked: () => updateYouTubeUi("自動再生が制限されました。PWA内の再生ボタンを押してください。"),
          onError: event => {
            const messages = {
              2: "動画IDまたはパラメーターが不正です。",
              5: "この動画はHTML5プレイヤーで再生できません。",
              100: "動画が削除済み、非公開、または見つかりません。",
              101: "この動画は埋め込み再生を許可していません。",
              150: "この動画は埋め込み再生を許可していません。",
              153: "YouTubeがページの識別情報を受け取れませんでした。Safariのサイト設定を確認してください。"
            };
            updateYouTubeUi(messages[event.data] || ("YouTube再生エラー（" + event.data + "）"));
          }
        }
      });
    } catch (error) {
      clearTimeout(timeout);
      S.youtube.player = null;
      S.youtube.playerPromise = null;
      reject(error);
    }
  });
  return S.youtube.playerPromise;
}

async function loadYouTubeSelection() {
  const selection = parseYouTubeSelection($("youtubeUrl").value);
  const player = await ensureYouTubePlayer();
  S.youtube.selection = selection;
  if (selection.videoId) player.cueVideoById({ videoId: selection.videoId });
  else player.cuePlaylist({ listType: "playlist", list: selection.playlistId, index: 0 });
  updateYouTubeUi("動画を読み込みました。PWA内の再生ボタンを押してください。");
}

async function setYouTubeAudioSend(enabled) {
  const audio = S.youtubeAudio;
  if (!enabled) return stopYouTubeAudioSend();
  if (audio.sending) return true;
  if (!S.youtube.ready || S.youtube.playerState !== 1) throw Error("先にPWA内のYouTube動画を再生してください。");
  if (!S.pc || S.pc.connectionState !== "connected" || S.control?.readyState !== "open") throw Error("先にAndroidとP2P接続してください。");
  if (S.pttActive) ptt(false);
  const sender = audio.sender || S.pc.getSenders().find(item => item.track && item.track.kind === "audio");
  const track = audio.originalTrack || S.mic?.getAudioTracks().find(item => item.readyState === "live");
  if (!sender || !track || track.readyState !== "live") throw Error("iPadの送信用マイクトラックがありません。P2P接続し直してください。");

  let processingWarning = false;
  if (typeof track.applyConstraints === "function") {
    try {
      await track.applyConstraints({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
    } catch (error) {
      processingWarning = true;
      console.warn("Could not disable microphone audio processing; continuing with current track constraints", error);
    }
  } else {
    processingWarning = true;
  }

  if (!S.pc || S.pc.connectionState !== "connected" || track.readyState !== "live") {
    try { await track.applyConstraints({ echoCancellation: true, noiseSuppression: true, autoGainControl: true }); } catch (_) {}
    throw Error("音声送信の準備中にRTC接続またはマイクが終了しました。");
  }
  audio.sender = sender;
  audio.originalTrack = track;
  audio.sending = true;
  track.enabled = true;
  S.remoteAudioTracks.forEach(remoteTrack => { remoteTrack.enabled = false; });
  updateYouTubeUi(processingWarning
    ? "音声送信中（iPadマイク集音）。Safariが音声処理設定を変更できず、音質が変わる場合があります。"
    : "音声送信中（iPad本体スピーカーをマイクで集音）。周囲の音も混ざる場合があります。");
  return true;
}

async function stopYouTubeAudioSend() {
  const audio = S.youtubeAudio;
  if (audio.originalTrack) {
    audio.originalTrack.enabled = false;
    if (typeof audio.originalTrack.applyConstraints === "function") {
      try {
        await audio.originalTrack.applyConstraints({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
      } catch (error) {
        console.debug("Could not restore microphone audio processing constraints", error);
      }
    }
  }
  audio.stream = null;
  audio.sending = false;
  audio.sender = null;
  audio.originalTrack = null;
  S.remoteAudioTracks.forEach(track => { track.enabled = !S.pttActive && !S.remoteAudioMuted; });
  updateYouTubeUi("Androidへの音声送信を停止しました。");
  return true;
}

const REWIND_MAX_AGE_MS = 180000;
const REWIND_MAX_BYTES = 36 * 1024 * 1024;
const REWIND_SEGMENT_MS = 10000;
const REWIND_VIDEO_BITRATE = 700000;

function releaseRewindObjectUrl() {
  if (!S.rewind.objectUrl) return;
  URL.revokeObjectURL(S.rewind.objectUrl);
  S.rewind.objectUrl = "";
}

function pruneRewindSegments(now = Date.now()) {
  const segments = S.rewind.segments;
  while (segments.length && (now - segments[0].startedAt > REWIND_MAX_AGE_MS || S.rewind.bytes > REWIND_MAX_BYTES)) {
    const removed = segments.shift();
    S.rewind.bytes = Math.max(0, S.rewind.bytes - removed.blob.size);
    if (removed.id === S.rewind.currentSegmentId) {
      releaseRewindObjectUrl();
      S.rewind.currentSegmentId = "";
      const video = $("rewindVideo");
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
  }
  if (segments.length) {
    const oldest = segments[0].startedAt;
    const latest = segments[segments.length - 1].endedAt;
    S.rewind.selectedAt = Math.max(oldest, Math.min(latest, S.rewind.selectedAt || latest));
  } else {
    S.rewind.selectedAt = 0;
    S.rewind.followLatest = true;
  }
}

function rewindTimelineBounds() {
  const segments = S.rewind.segments;
  return segments.length ? { oldest: segments[0].startedAt, latest: segments[segments.length - 1].endedAt } : null;
}

function updateRewindUi() {
  pruneRewindSegments();
  const bounds = rewindTimelineBounds();
  const video = $("rewindVideo");
  const seek = $("rewindSeek");
  const buttons = ["rewind10", "rewind30", "rewind60", "rewindLatest"];
  if (!bounds) {
    seek.min = "0"; seek.max = "0"; seek.value = "0"; seek.disabled = true;
    buttons.forEach(id => { $(id).disabled = true; });
    $("rewindStatus").textContent = S.rewind.error || (typeof MediaRecorder === "undefined"
      ? "このブラウザーは動画巻き戻し録画に対応していません。"
      : (S.pc ? "動画履歴を記録中です。最初の10秒区間が完成すると再生できます。" : "動画履歴はありません。"));
    $("rewindTime").textContent = "録画待機中";
    video.classList.add("hidden");
    return;
  }
  const spanSeconds = Math.max(1, Math.floor((bounds.latest - bounds.oldest) / 1000));
  const selected = S.rewind.followLatest ? bounds.latest : Math.max(bounds.oldest, Math.min(bounds.latest, S.rewind.selectedAt));
  S.rewind.selectedAt = selected;
  seek.min = "0"; seek.max = String(spanSeconds); seek.step = "1";
  if (!S.rewind.seeking) seek.value = String(Math.max(0, Math.min(spanSeconds, Math.round((selected - bounds.oldest) / 1000))));
  seek.disabled = false;
  buttons.forEach(id => { $(id).disabled = false; });
  const held = Math.max(0, Math.round((bounds.latest - bounds.oldest) / 1000));
  const ago = Math.max(0, Math.round((Date.now() - bounds.latest) / 1000));
  $("rewindStatus").textContent = "実動画 " + held + "秒保持 / " + (S.rewind.bytes / 1048576).toFixed(1) + "MiB / 最新区間から約" + ago + "秒" + (S.rewind.error ? " / " + S.rewind.error : "");
  $("rewindTime").textContent = new Date(selected).toLocaleTimeString() + " / ライブから約" + Math.max(0, Math.round((Date.now() - selected) / 1000)) + "秒前";
  video.classList.remove("hidden");
}

function findRewindSegment(targetAt) {
  const segments = S.rewind.segments;
  const containing = segments.find(segment => targetAt >= segment.startedAt && targetAt <= segment.endedAt);
  if (containing) return containing;
  return segments.reduce((best, segment) => {
    const distance = Math.min(Math.abs(targetAt - segment.startedAt), Math.abs(targetAt - segment.endedAt));
    return !best || distance < best.distance ? { segment, distance } : best;
  }, null)?.segment || null;
}

function showRewindAt(targetAt, autoplay = false) {
  pruneRewindSegments();
  const segment = findRewindSegment(targetAt);
  if (!segment) return false;
  const video = $("rewindVideo");
  const applyPosition = () => {
    if (S.rewind.currentSegmentId !== segment.id) return;
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (segment.endedAt - segment.startedAt) / 1000;
    const offset = Math.max(0, Math.min(Math.max(0, duration - 0.08), (targetAt - segment.startedAt) / 1000));
    try { video.currentTime = offset; } catch (error) { console.debug("Could not seek rewind clip", error); }
    if (autoplay) video.play().catch(error => toast("巻き戻し動画を再生できません: " + error.message));
  };
  S.rewind.selectedAt = targetAt;
  S.rewind.followLatest = false;
  if (S.rewind.currentSegmentId === segment.id && video.readyState >= HTMLMediaElement.HAVE_METADATA) {
    applyPosition();
  } else {
    releaseRewindObjectUrl();
    S.rewind.objectUrl = URL.createObjectURL(segment.blob);
    S.rewind.currentSegmentId = segment.id;
    video.pause();
    video.src = S.rewind.objectUrl;
    video.onloadedmetadata = applyPosition;
    video.load();
  }
  updateRewindUi();
  return true;
}

function selectRewindOffset(seconds) {
  const bounds = rewindTimelineBounds();
  if (!bounds) return;
  showRewindAt(Math.max(bounds.oldest, bounds.latest - Math.max(0, seconds) * 1000), false);
}

function startRewindSegment() {
  const state = S.rewind;
  if (!state.active || !state.track || state.track.readyState !== "live" || !S.pc || state.segmentStarting) return;
  if (state.recorder && state.recorder.state === "recording") return;
  if (typeof MediaRecorder === "undefined") {
    state.active = false;
    state.error = "このブラウザーは動画録画に対応していません。";
    $("rewindStatus").textContent = state.error;
    return;
  }
  state.segmentStarting = true;
  const sessionId = state.sessionId;
  const segment = { id: String(state.nextId++), startedAt: Date.now(), endedAt: 0, blob: null };
  const chunks = [];
  const stream = new MediaStream([state.track]);
  let recorder;
  try {
    const candidates = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp8", "video/webm"];
    const mimeType = candidates.find(type => MediaRecorder.isTypeSupported?.(type));
    const options = { videoBitsPerSecond: REWIND_VIDEO_BITRATE };
    if (mimeType) options.mimeType = mimeType;
    recorder = new MediaRecorder(stream, options);
    state.recorder = recorder;
    recorder.ondataavailable = event => { if (event.data?.size > 0) chunks.push(event.data); };
    recorder.onerror = event => {
      console.warn("Rewind MediaRecorder error", event.error || event);
      state.error = "動画録画エラーが発生しました。";
      state.active = false;
      if (state.timer) clearTimeout(state.timer);
      state.timer = null;
      $("rewindStatus").textContent = state.error + " 再接続後に再試行してください。";
    };
    recorder.onstop = () => {
      if (state.recorder === recorder) {
        state.recorder = null;
        if (state.timer) clearTimeout(state.timer);
        state.timer = null;
      }
      if (sessionId === state.sessionId && chunks.length) {
        const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0].type || "video/mp4" });
        if (blob.size > 0 && blob.size <= REWIND_MAX_BYTES) {
          segment.endedAt = Math.max(segment.startedAt + 1, Date.now());
          segment.blob = blob;
          state.segments.push(segment);
          state.bytes += blob.size;
          state.error = "";
          pruneRewindSegments();
          if (state.followLatest) {
            showRewindAt(segment.endedAt, false);
            state.followLatest = true;
          }
          updateRewindUi();
        } else if (blob.size > REWIND_MAX_BYTES) {
          state.error = "動画区間が容量上限を超えたため破棄しました。";
          updateRewindUi();
        }
      }
      if (state.active && sessionId === state.sessionId && state.track?.readyState === "live" && S.pc) startRewindSegment();
    };
    recorder.start();
    state.segmentStarting = false;
    state.timer = setTimeout(() => {
      state.timer = null;
      if (state.recorder === recorder && recorder.state === "recording") {
        try { recorder.stop(); } catch (error) { console.debug("Rewind segment rotation failed", error); }
      }
    }, REWIND_SEGMENT_MS);
  } catch (error) {
    state.segmentStarting = false;
    state.active = false;
    state.recorder = null;
    state.error = "動画履歴を開始できません: " + (error.message || "MediaRecorder error");
    $("rewindStatus").textContent = state.error;
    console.warn("Could not start rewind recorder", error);
  }
}

function startRewindCapture(track) {
  if (document.hidden) return;
  const state = S.rewind;
  const sessionId = S.session || String(S.connectedAt || Date.now());
  if (!track || track.kind !== "video" || track.readyState !== "live") return;
  if (state.sessionId && state.sessionId !== sessionId) {
    stopRewindCapture(false);
    state.segments = [];
    state.bytes = 0;
    state.selectedAt = 0;
    state.error = "";
    state.currentSegmentId = "";
    releaseRewindObjectUrl();
  }
  state.sessionId = sessionId;
  if (state.track !== track) {
    state.track = track;
    track.addEventListener("ended", () => {
      if (state.track === track) {
        state.track = null;
        stopRewindCapture();
      }
    }, { once: true });
    track.addEventListener("mute", () => {
      if (state.track === track) {
        stopRewindCapture();
        $("rewindStatus").textContent = "受信映像が一時停止しています。映像復帰後に記録を再開します。";
      }
    });
    track.addEventListener("unmute", () => {
      if (state.track === track && S.pc && track.readyState === "live") {
        state.active = true;
        startRewindSegment();
      }
    });
  }
  state.active = true;
  startRewindSegment();
  updateRewindUi();
}

function stopRewindCapture() {
  const state = S.rewind;
  state.active = false;
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
  const recorder = state.recorder;
  if (recorder && recorder.state === "recording") {
    try { recorder.stop(); } catch (error) { console.debug("Rewind recorder stop failed", error); }
  }
  updateRewindUi();
}

function updateRewindPlaybackPosition() {
  const video = $("rewindVideo");
  const segment = S.rewind.segments.find(item => item.id === S.rewind.currentSegmentId);
  if (!segment || !Number.isFinite(video.currentTime)) return;
  S.rewind.selectedAt = segment.startedAt + video.currentTime * 1000;
  const bounds = rewindTimelineBounds();
  if (!bounds) return;
  const span = Math.max(1, Math.floor((bounds.latest - bounds.oldest) / 1000));
  if (!S.rewind.seeking) $("rewindSeek").value = String(Math.max(0, Math.min(span, Math.round((S.rewind.selectedAt - bounds.oldest) / 1000))));
  $("rewindTime").textContent = new Date(S.rewind.selectedAt).toLocaleTimeString() + " / 再生位置";
}

function startAudioMeter() {
  if (!S.remoteAnalyser || S.audioMeterFrame !== null) return;
  const data = new Uint8Array(S.remoteAnalyser.fftSize);
  const tick = () => {
    if (!S.remoteAnalyser || S.remoteAudioMuted || S.pttActive) {
      S.audioMeterFrame = null;
      $("audioLevel").value = "0";
      $("audioLevelText").textContent = S.remoteAudioMuted ? "ミュート中" : "待機中";
      return;
    }
    S.remoteAnalyser.getByteTimeDomainData(data);
    const rms = AudioUtils.rmsFromTimeDomain(data);
    $("audioLevel").value = String(AudioUtils.meterLevel(rms));
    $("audioLevelText").textContent = AudioUtils.meterLabel(rms);
    S.audioMeterFrame = requestAnimationFrame(tick);
  };
  S.audioMeterFrame = requestAnimationFrame(tick);
}

function stopAudioMeter() {
  if (S.audioMeterFrame !== null) cancelAnimationFrame(S.audioMeterFrame);
  S.audioMeterFrame = null;
  $("audioLevel").value = "0";
  $("audioLevelText").textContent = "待機中";
}

function setReceiveVolume(value, persist = true) {
  S.receiveVolume = AudioUtils.clampReceivePercent(value);
  $("receiveVolume").value = String(S.receiveVolume);
  $("receiveVolumeValue").value = S.receiveVolume + "%";
  if (S.remoteGain && S.audioContext) {
    const target = S.remoteAudioMuted ? 0 : AudioUtils.receiveGain(S.receiveVolume);
    S.remoteGain.gain.setTargetAtTime(target, S.audioContext.currentTime, 0.035);
  } else {
    $("remoteVideo").volume = Math.min(1, AudioUtils.receiveGain(S.receiveVolume));
  }
  if (persist) {
    try { storageSet("rc_receive_volume_v1", String(S.receiveVolume)); }
    catch (error) { console.warn("Could not persist received volume", error); }
  }
}

function setRemoteAudioMuted(muted) {
  S.remoteAudioMuted = muted === true;
  S.remoteAudioTracks.forEach(track => { track.enabled = !S.remoteAudioMuted && !S.pttActive; });
  if (S.remoteGain && S.audioContext) {
    S.remoteGain.gain.setTargetAtTime(
      S.remoteAudioMuted ? 0 : AudioUtils.receiveGain(S.receiveVolume),
      S.audioContext.currentTime,
      0.035
    );
  } else {
    $("remoteVideo").muted = S.remoteAudioMuted;
  }
  $("remoteMute").textContent = S.remoteAudioMuted ? "🔇 Android音声 OFF" : "🔊 Android音声 ON";
  $("remoteMute").classList.toggle("active", S.remoteAudioMuted);
  if (S.remoteAudioMuted) {
    stopAudioMeter();
    $("audioLevelText").textContent = "ミュート中";
  } else if (S.remoteAudioTracks.some(track => track.readyState === "live")) {
    attachRemoteAudio();
  }
}

function stopPttSafetyTimer() {
  if (S.pttTimeout) clearTimeout(S.pttTimeout);
  S.pttTimeout = null;
}

function ptt(enabled) {
  const track = S.mic && S.mic.getAudioTracks()[0];
  if (!track) return false;
  const next = enabled === true;
  if (next && S.youtubeAudio.sending) {
    toast("YouTube音声送信中はPTTを同時使用できません。先にAndroidへの音声送信をOFFにしてください。");
    return false;
  }
  if (next) {
    S.pttStartedAt = Date.now();
    stopPttSafetyTimer();
    S.pttTimeout = setTimeout(() => {
      S.pttLocked = false;
      S.pttKeyActive = false;
      $("pttLock").textContent = "送話ロック OFF";
      $("pttLock").classList.remove("active");
      ptt(false);
      toast("安全タイマーにより送話を3分で自動停止しました。");
    }, 180000);
  } else {
    stopPttSafetyTimer();
    S.pttStartedAt = 0;
  }
  S.pttActive = next;
  track.enabled = next;
  S.remoteAudioTracks.forEach(remoteTrack => { remoteTrack.enabled = !next && !S.remoteAudioMuted; });
  if (next) {
    stopAudioMeter();
    $("audioLevelText").textContent = "送話中";
  } else if (S.remoteAudioTracks.some(remoteTrack => remoteTrack.readyState === "live") && !S.remoteAudioMuted) {
    startAudioMeter();
  }
  $("ptt").classList.toggle("active", next);
  $("ptt").textContent = next ? "🎙 送話中…" : "🎙 押している間だけ話す";
  return true;
}

function togglePttLock() {
  if (!S.mic || !S.mic.getAudioTracks().some(track => track.readyState === "live")) {
    toast("先にAndroidへ接続してください。");
    return;
  }
  if (S.youtubeAudio.sending) {
    toast("YouTube音声送信中はPTTロックを使用できません。先に音声送信をOFFにしてください。");
    return;
  }
  const nextLocked = !S.pttLocked;
  if (!ptt(nextLocked)) return;
  S.pttLocked = nextLocked;
  $("pttLock").textContent = S.pttLocked ? "🔒 送話ロック ON" : "送話ロック OFF";
  $("pttLock").classList.toggle("active", S.pttLocked);
}

async function enableScreenWakeLock() {
  if (!navigator.wakeLock || typeof navigator.wakeLock.request !== "function") {
    toast("このブラウザーは画面スリープ防止に対応していません。");
    return false;
  }
  try {
    S.wakeLock = await navigator.wakeLock.request("screen");
    S.wakeLock.addEventListener("release", () => {
      S.wakeLock = null;
      $("keepAwake").classList.remove("active");
      $("keepAwake").textContent = "画面スリープ防止 OFF";
    }, { once: true });
    $("keepAwake").classList.add("active");
    $("keepAwake").textContent = "画面スリープ防止 ON";
    return true;
  } catch (error) {
    S.wakeLock = null;
    toast("画面スリープ防止を開始できません: " + (error.message || "ブラウザー制限"));
    return false;
  }
}

async function toggleScreenWakeLock() {
  S.keepAwakeWanted = !S.keepAwakeWanted;
  if (!S.keepAwakeWanted) {
    if (S.wakeLock) {
      try { await S.wakeLock.release(); } catch (_) {}
      S.wakeLock = null;
    }
    $("keepAwake").classList.remove("active");
    $("keepAwake").textContent = "画面スリープ防止 OFF";
    return;
  }
  if (!S.pc || S.pc.connectionState !== "connected") {
    S.keepAwakeWanted = false;
    toast("画面スリープ防止は接続中に有効にできます。");
    return;
  }
  if (!await enableScreenWakeLock()) S.keepAwakeWanted = false;
}

function formatDuration(milliseconds) {
  const seconds = Math.max(0, Math.floor(Number(milliseconds) / 1000) || 0);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h ? h + "時間 " + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0")
    : String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}

function startSessionClock() {
  if (S.sessionTimer) clearInterval(S.sessionTimer);
  S.connectedAt = Date.now();
  const update = () => {
    if (!S.connectedAt) return;
    $("sessionDuration").textContent = "接続 " + formatDuration(Date.now() - S.connectedAt);
  };
  update();
  S.sessionTimer = setInterval(update, 1000);
}
function stopSessionClock() {
  if (S.sessionTimer) clearInterval(S.sessionTimer);
  S.sessionTimer = null;
  S.connectedAt = 0;
  $("sessionDuration").textContent = "未接続";
}

function stopVideoWatchdog() {
  if (S.videoWatchdogTimer) clearInterval(S.videoWatchdogTimer);
  S.videoWatchdogTimer = null;
  const video = $("remoteVideo");
  if (S.videoFrameCallbackId !== null && video && typeof video.cancelVideoFrameCallback === "function") {
    try { video.cancelVideoFrameCallback(S.videoFrameCallbackId); } catch (_) {}
  }
  S.videoFrameCallbackId = null;
  S.videoUsesFrameCallback = false;
  S.hasReceivedVideoFrame = false;
  S.lastVideoFrameAt = 0;
}

function restoreRemotePlayback() {
  const video = $("remoteVideo");
  const peer = S.pc;
  if (!peer || peer.connectionState === "closed") return;
  try {
    if (S.remoteVideoStream && video.srcObject !== S.remoteVideoStream) video.srcObject = S.remoteVideoStream;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    if (S.audioContext && S.audioContext.state === "suspended") {
      S.audioContext.resume().catch(error => console.debug("AudioContext resume failed", error));
    }
    const playback = video.play();
    if (playback && typeof playback.catch === "function") {
      playback.catch(() => { $("videoState").textContent = "接続中です。画面をタップして映像を再生してください。"; });
    }
  } catch (error) { console.debug("Remote playback restore failed", error); }
}

function startVideoWatchdog(peer) {
  if (!peer || S.pc !== peer) return;
  stopVideoWatchdog();
  const video = $("remoteVideo");
  S.hasReceivedVideoFrame = false;
  S.lastVideoFrameAt = Date.now();
  let previousCurrentTime = -1;
  const markFrame = () => {
    if (S.pc !== peer) return;
    S.hasReceivedVideoFrame = true;
    S.lastVideoFrameAt = Date.now();
    $("videoState").textContent = "映像受信中";
    if (typeof video.requestVideoFrameCallback === "function") {
      S.videoUsesFrameCallback = true;
      S.videoFrameCallbackId = video.requestVideoFrameCallback(markFrame);
    }
  };
  if (typeof video.requestVideoFrameCallback === "function") {
    S.videoUsesFrameCallback = true;
    S.videoFrameCallbackId = video.requestVideoFrameCallback(markFrame);
  }
  S.videoWatchdogTimer = setInterval(() => {
    if (S.pc !== peer || peer.connectionState !== "connected" || document.hidden) return;
    if (!S.videoUsesFrameCallback && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
      if (video.currentTime > previousCurrentTime + 0.015) {
        previousCurrentTime = video.currentTime;
        S.hasReceivedVideoFrame = true;
        S.lastVideoFrameAt = Date.now();
      }
    }
    const now = Date.now();
    if (!S.hasReceivedVideoFrame && now - S.connectedAt > 15000) {
      $("videoState").textContent = "映像未着信・再接続中";
      scheduleReconnect(peer, true, 1200);
    } else if (S.hasReceivedVideoFrame && now - S.lastVideoFrameAt > 8000) {
      $("videoState").textContent = "映像フリーズ・再接続中";
      scheduleReconnect(peer, true, 1200);
    }
  }, 2000);
}

function rid() {
  return (crypto.randomUUID && crypto.randomUUID()) ||
    (Date.now().toString(36) + Math.random().toString(36).slice(2));
}
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("toast").classList.remove("show"), 3200);
}

async function openBookmarkletDialog() {
  const field = $("bookmarkletCode");
  $("bookmarkMessage").textContent = "最新版のブックマークレットを読み込んでいます…";
  try {
    const response = await fetch("./bookmarklet/bookmarklet.txt", { cache: "no-store" });
    if (!response.ok) throw Error("ブックマークレットファイルを読み込めませんでした。");
    const code = (await response.text()).trim();
    if (!code.startsWith("javascript:")) throw Error("ブックマークレット形式が正しくありません。");
    field.value = code;
    $("bookmarkMessage").textContent = "コピーしてブックマークのURL欄へ登録してください。カメラ・マイクにはHTTPSとブラウザー権限が必要です。埋め込みを拒否するサイトでは別タブで開いてください。";
  } catch (error) {
    field.value = "";
    $("bookmarkMessage").textContent = error.message + " 通常のWeb画面から利用してください。";
  }
  $("bookmarkDialog").showModal();
}

async function copyBookmarkletCode() {
  const field = $("bookmarkletCode");
  const code = field.value;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(code);
    } else {
      field.focus();
      field.select();
      if (!document.execCommand("copy")) throw Error("自動コピーできませんでした。コード欄を長押ししてコピーしてください。");
    }
    $("bookmarkMessage").textContent = "コピーしました。ブックマークのURL欄へ貼り付けてください。";
  } catch (error) {
    field.focus();
    field.select();
    $("bookmarkMessage").textContent = error.message || "コード欄を選択したので、長押ししてコピーしてください。";
  }
}

function handleQuickLaunch() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("quick") !== "1") return;
  if (params.get("embedded") === "1") {
    toast(S.device
      ? "ブックマークレットで起動しました。iPad Safariで端末が見えない場合は「別タブで開く」を使ってください。"
      : "ブックマークレットで起動しました。未登録の場合はAndroidをペアリングしてください。保存領域が分かれる場合は「別タブで開く」を使ってください。");
    return;
  }
  if (S.device) toast("ブックマークレットから起動しました。接続ボタンを押すと監視を開始します。");
  else toast("Web3を開きました。先にAndroidをペアリングしてください。");
}

const MOTION_SETTINGS_KEY = "rc_motion_settings_v1";
function motionPendingKey(deviceId) {
  return "rc_motion_pending_v1_" + String(deviceId || "unpaired");
}
function loadMotionSettings() {
  try {
    const saved = JSON.parse(storageGet(MOTION_SETTINGS_KEY) || "{}");
    S.motion.enabled = saved.enabled === true;
    S.motion.sensitivity = Math.max(1, Math.min(5, Number(saved.sensitivity) || 3));
  } catch (_) { S.motion.enabled = false; S.motion.sensitivity = 3; }
  $("motionEnabled").checked = S.motion.enabled;
  $("motionSensitivity").value = String(S.motion.sensitivity);
  $("motionStatus").textContent = S.motion.enabled ? "動体検知ON・映像接続待ち（画像は保存しません）" : "動体検知OFF";
}
function saveMotionSettings() {
  S.motion.enabled = $("motionEnabled").checked;
  S.motion.sensitivity = Math.max(1, Math.min(5, Number($("motionSensitivity").value) || 3));
  storageSet(MOTION_SETTINGS_KEY, JSON.stringify({ enabled: S.motion.enabled, sensitivity: S.motion.sensitivity }));
  if (!S.motion.enabled) stopMotionDetection("動体検知OFF");
  else if (S.pc && $("remoteVideo").readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) startMotionDetection();
  else $("motionStatus").textContent = "動体検知ON・映像接続待ち";
}
function stopMotionDetection(message) {
  if (S.motion.timer) clearInterval(S.motion.timer);
  S.motion.timer = null; S.motion.previous = null; S.motion.streak = 0;
  if (message) $("motionStatus").textContent = message;
}
function startMotionDetection() {
  const video = $("remoteVideo");
  if (!S.motion.enabled || !S.pc || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      !video.videoWidth || !video.videoHeight || S.motion.timer) return;
  const canvas = document.createElement("canvas");
  canvas.width = 64; canvas.height = 36;
  let context;
  try { context = canvas.getContext("2d", { willReadFrequently: true }); }
  catch (_) { context = canvas.getContext("2d"); }
  if (!context || !window.MotionCore) { $("motionStatus").textContent = "動体検知を開始できません（Canvas機能を確認してください）"; return; }
  S.motion.previous = null; S.motion.streak = 0;
  $("motionStatus").textContent = "動体検知中・画像は保存していません";
  S.motion.timer = setInterval(() => {
    if (!S.motion.enabled || !S.pc || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !video.videoWidth || !video.videoHeight || document.hidden) return;
    try {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const pixels = MotionCore.toLumaPixels(context.getImageData(0, 0, canvas.width, canvas.height).data);
      if (S.motion.previous) {
        const result = MotionCore.measure(S.motion.previous, pixels, S.motion.sensitivity);
        if (result.valid && result.score >= MotionCore.minimumScore(S.motion.sensitivity)) S.motion.streak += 1;
        else S.motion.streak = 0;
        if (S.motion.streak >= 2 && Date.now() - S.motion.lastEventAt >= 10000) {
          S.motion.lastEventAt = Date.now(); S.motion.streak = 0;
          recordMotionEvent(result.score).catch(error => console.warn("Motion event save failed", error));
        }
      }
      S.motion.previous = pixels;
    } catch (error) {
      stopMotionDetection("動体検知を一時停止しました。映像表示を確認してください。");
      console.warn("Motion detection stopped", error);
    }
  }, 600);
}
function readPendingMotionEvents(deviceId) {
  try {
    const value = JSON.parse(storageGet(motionPendingKey(deviceId || (S.device && S.device.deviceId))) || "[]");
    return Array.isArray(value) ? value.filter(item =>
      item && typeof item.eventId === "string" && /^[A-Za-z0-9._:-]{8,100}$/.test(item.eventId) &&
      Number.isFinite(Number(item.detectedAt)) &&
      Number(item.detectedAt) >= Date.now() - 30 * 86400000 &&
      Number(item.detectedAt) <= Date.now() + 60000 &&
      Number.isFinite(Number(item.motionScore)) &&
      Number(item.motionScore) >= 0 && Number(item.motionScore) <= 100
    ) : [];
  } catch (_) { return []; }
}
async function syncMotionEvent(event, device = S.device) {
  if (!device) throw Error("Android端末が選択されていません。");
  return api("add_motion_event", {
    controllerToken: device.controllerToken, deviceId: device.deviceId,
    eventId: event.eventId, detectedAt: event.detectedAt, motionScore: event.motionScore,
    sensitivity: event.sensitivity, source: "browser-motion-v1"
  });
}
async function recordMotionEvent(score) {
  const targetDevice = S.device;
  if (!targetDevice) return;
  const event = {
    eventId: rid(), detectedAt: Date.now(),
    motionScore: Math.min(100, Math.max(0, Math.round(score * 10) / 10)),
    sensitivity: S.motion.sensitivity, source: "browser-motion-v1"
  };
  const pending = readPendingMotionEvents(targetDevice.deviceId); pending.push(event);
  storageSet(motionPendingKey(targetDevice.deviceId), JSON.stringify(pending.slice(-100)));
  $("motionStatus").textContent = "動きを検知しました：" + event.motionScore.toFixed(1) + "%";
  toast("動体を検知しました。");
  await flushMotionEvents(targetDevice);
}
async function flushMotionEvents(targetDevice = S.device) {
  if (!targetDevice || S.motion.sendingDevices.has(targetDevice.deviceId)) return;
  const targetDeviceId = targetDevice.deviceId;
  S.motion.sendingDevices.add(targetDeviceId);
  try {
    let pending = readPendingMotionEvents(targetDeviceId);
    while (pending.length) {
      const event = pending[0];
      await syncMotionEvent(event, targetDevice);
      pending = pending.filter(item => item.eventId !== event.eventId);
      storageSet(motionPendingKey(targetDeviceId), JSON.stringify(pending));
    }
  } catch (error) {
    if (S.device && S.device.deviceId === targetDeviceId) {
      $("motionStatus").textContent = "検知イベントを一時保存中。接続回復後に再送します。";
    }
    console.warn("Motion event retry queued", error);
  } finally { S.motion.sendingDevices.delete(targetDeviceId); }
}
function csvCell(value) {
  let text = String(value == null ? "" : value);
  if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
async function loadMotionHistory(showDialog = true, limit = 500) {
  const device = S.device;
  if (!device) throw Error("Android端末をペアリングしてください。");
  const result = await api("get_motion_events", {
    controllerToken: device.controllerToken, deviceId: device.deviceId,
    limit: Math.max(1, Math.min(2000, Number(limit) || 500))
  });
  if (!S.device || S.device.deviceId !== device.deviceId) throw Error("端末が切り替わりました。履歴を再読み込みしてください。");
  const all = [...(result.events || []), ...readPendingMotionEvents(device.deviceId).map(item => ({
    eventId: item.eventId, detectedAt: new Date(item.detectedAt).toISOString(),
    motionScore: item.motionScore, sensitivity: item.sensitivity, source: item.source, pending: true
  }))];
  const unique = new Map(); all.forEach(item => unique.set(item.eventId, item));
  const events = [...unique.values()].sort((a,b) => new Date(b.detectedAt)-new Date(a.detectedAt));
  $("motionRows").replaceChildren();
  events.forEach(event => {
    const row=document.createElement("div"); row.className="historyrow";
    const left=document.createElement("span"); const right=document.createElement("b");
    left.textContent=new Date(event.detectedAt).toLocaleString()+(event.pending?" · 送信待ち":"");
    right.textContent=Number(event.motionScore).toFixed(1)+"%";
    row.append(left,right); $("motionRows").append(row);
  });
  if (!events.length) {
    const empty=document.createElement("p"); empty.className="muted";
    empty.textContent="検知履歴はありません。"; $("motionRows").append(empty);
  }
  if (showDialog) $("motionDialog").showModal();
  return events;
}
async function exportMotionCsv() {
  const events=await loadMotionHistory(false, 2000);
  const rows=[["検知日時","動体スコア(%)","検知感度","記録元"]];
  events.forEach(event=>rows.push([new Date(event.detectedAt).toISOString(),Number(event.motionScore).toFixed(1),event.sensitivity,event.source||"browser-motion-v1"]));
  const csv="\uFEFF"+rows.map(row=>row.map(csvCell).join(",")).join("\r\n");
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const anchor=document.createElement("a"); anchor.href=url;
  anchor.download="remote-camera-motion-history-"+new Date().toISOString().slice(0,10)+".csv";
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function clearMotionHistory() {
  const device = S.device;
  if (!device || !confirm("このAndroid端末の動体検知履歴を削除しますか？")) return;
  const result=await api("delete_motion_events",{controllerToken:device.controllerToken,deviceId:device.deviceId});
  storageRemove(motionPendingKey(device.deviceId));
  if (!S.device || S.device.deviceId !== device.deviceId) return;
  $("motionRows").replaceChildren();
  $("motionRows").textContent="検知履歴を "+(result.deleted||0)+" 件削除しました。";
  toast("動体検知履歴を削除しました。");
}
function viewerPanLimits(scale) {
  const pane = $("videoPane"), video = $("remoteVideo");
  const paneWidth = Math.max(1, pane.clientWidth), paneHeight = Math.max(1, pane.clientHeight);
  const sourceWidth = Math.max(1, video.videoWidth || video.clientWidth || paneWidth);
  const sourceHeight = Math.max(1, video.videoHeight || video.clientHeight || paneHeight);
  const fitScale = Math.min(paneWidth / sourceWidth, paneHeight / sourceHeight);
  return { maxX: Math.max(0, (sourceWidth * fitScale * scale - paneWidth) / 2),
    maxY: Math.max(0, (sourceHeight * fitScale * scale - paneHeight) / 2) };
}
function applyViewerZoom() {
  const zoom = Math.max(100, Math.min(300, Number($("zoom").value) || 100)), scale = zoom / 100;
  const limits = viewerPanLimits(scale);
  if (zoom <= 100) {
    S.zoomPanX = 0; S.zoomPanY = 0; S.zoomDrag = null;
    $("videoPane").classList.remove("zoomDragging");
  } else {
    S.zoomPanX = Math.max(-limits.maxX, Math.min(limits.maxX, Number(S.zoomPanX) || 0));
    S.zoomPanY = Math.max(-limits.maxY, Math.min(limits.maxY, Number(S.zoomPanY) || 0));
  }
  $("zoomValue").value = zoom + "%";
  $("videoPane").classList.toggle("zoomActive", zoom > 100);
  $("remoteVideo").style.transform = "translate3d(" + S.zoomPanX + "px," + S.zoomPanY + "px,0) scale(" + scale + ")";
  $("remoteVideo").style.cursor = zoom > 100 ? "grab" : "default";
}
function beginViewerPan(event) {
  if (Number($("zoom").value) <= 100 || event.isPrimary === false) return;
  if (event.button !== undefined && event.button !== 0) return;
  if (event.target && event.target.closest && event.target.closest("button")) return;
  S.zoomDrag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
    panX: S.zoomPanX, panY: S.zoomPanY };
  $("videoPane").classList.add("zoomDragging");
  try { $("videoPane").setPointerCapture(event.pointerId); } catch (_) {}
  event.preventDefault();
}
function moveViewerPan(event) {
  const drag = S.zoomDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  S.zoomPanX = drag.panX + event.clientX - drag.startX;
  S.zoomPanY = drag.panY + event.clientY - drag.startY;
  applyViewerZoom(); event.preventDefault();
}
function endViewerPan(event) {
  if (!S.zoomDrag || (event.pointerId !== undefined && S.zoomDrag.pointerId !== event.pointerId)) return;
  S.zoomDrag = null; $("videoPane").classList.remove("zoomDragging");
}
function toggleFitMode() {
  // Always preserve the complete received frame. Never crop with object-fit: cover.
  $("remoteVideo").style.objectFit = "contain";
  $("fitMode").textContent = "全体表示";
  toast("受信した映像全体を表示しています。");
}
function nightViewStorageKey() {
  return "rc_night_view_v1_" + String(S.device ? S.device.deviceId : "default");
}
function applyNightViewFilter() {
  $("remoteVideo").style.filter = $("nightMode").checked
    ? "brightness(1.35) contrast(1.08) saturate(0.92)"
    : "";
}

function status(text, online = false) {
  $("status").textContent = text;
  $("status").className = "pill" + (online ? " online" : "");
}
function message(id, text, good = false) {
  $(id).textContent = text;
  $(id).style.color = good ? "#16714d" : "#b43e48";
}
let storageReadUnavailable = false;
let storageWriteUnavailable = false;
function storageGet(key) {
  try {
    const value = window.localStorage.getItem(key);
    storageReadUnavailable = false;
    return value;
  } catch (error) {
    storageReadUnavailable = true;
    console.warn("Local storage read unavailable", key, error);
    return null;
  }
}
function storageSet(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
    storageWriteUnavailable = false;
    return true;
  } catch (error) {
    storageWriteUnavailable = true;
    console.warn("Local storage write unavailable", key, error);
    return false;
  }
}
function storageRemove(key) {
  try { window.localStorage.removeItem(key); return true; }
  catch (error) {
    console.warn("Local storage removal unavailable", key, error);
    return false;
  }
}

function readDevices() {
  try {
    const parsed = JSON.parse(storageGet(STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter(x =>
      x && typeof x.deviceId === "string" &&
      typeof x.controllerToken === "string" && x.controllerToken.length > 20
    ) : [];
  } catch (_) {
    return [];
  }
}
function saveDevices() {
  // Short-lived Ably bootstrap JWTs stay in memory; never persist them in browser storage.
  const safeDevices = S.devices.map(device => {
    const { bootstrapToken, bootstrapTokenExpiresAt, ...persistable } = device;
    return persistable;
  });
  return storageSet(STORAGE_KEY, JSON.stringify(safeDevices));
}
async function loadConfig() {
  const response = await fetch("./config.json", { cache: "no-store" });
  if (!response.ok) throw Error("config.jsonを読み込めません。");
  S.cfg = await response.json();
  const configuredStun = Array.isArray(S.cfg.stunUrls) ? S.cfg.stunUrls : [];
  const safeStun = configuredStun
    .filter(url => typeof url === "string" && /^stun:/i.test(url.trim()))
    .map(url => url.trim());
  S.iceServers = (safeStun.length ? safeStun : [
    "stun:stun.l.google.com:19302",
    "stun:stun1.l.google.com:19302"
  ]).map(url => ({ urls: url }));
  if (typeof S.cfg.gasUrl !== "string" ||
      !S.cfg.gasUrl.startsWith("https://script.google.com/macros/s/") ||
      !S.cfg.gasUrl.endsWith("/exec") ||
      S.cfg.gasUrl.includes("GAS_EXEC_URL_HERE") ||
      S.cfg.gasUrl.includes("PASTE_YOUR_DEPLOYMENT_ID")) {
    throw Error("config.json の gasUrl にGASの /exec URLを設定してください。");
  }
}

/**
 * GAS HTML response is returned through a hidden iframe.
 * Match both the request ID and the exact iframe window before accepting it.
 */
function api(action, data = {}) {
  return new Promise((resolve, reject) => {
    const startedAt = performance.now();
    const id = rid();
    const frame = document.createElement("iframe");
    const form = document.createElement("form");
    frame.name = "gas_" + id;
    frame.title = "GAS response";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    // Keep the iframe renderable: iOS Safari can be unreliable with hidden form targets.
    frame.style.cssText = "position:fixed;width:1px;height:1px;left:-2px;top:-2px;opacity:0;pointer-events:none;border:0";
    form.hidden = true;
    form.method = "POST";
    form.action = S.cfg.gasUrl;
    form.target = frame.name;

    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "payload";
    input.value = JSON.stringify({ action, requestId: id, ...data });
    form.appendChild(input);
    document.body.append(frame, form);

    let finished = false;
    const timer = setTimeout(() => finish(
      Error("GASから30秒以内に応答が届きませんでした。GASの再デプロイ状態と通信設定を確認してください。")
    ), Number(S.cfg.requestTimeoutMs) || 30000);

    function finish(error, value) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      window.removeEventListener("message", listener);
      frame.remove();
      form.remove();
      const elapsed = Math.round(performance.now() - startedAt);
      const timing = $("gasTiming");
      if (timing) timing.textContent = "GAS " + elapsed + "ms";
      S.lastGasTimingMs = elapsed;
      if (error) reject(error);
      else resolve(value);
    }
    function listener(event) {
      // Apps Script HtmlService may nest its sandbox iframe. In that case the
      // message source is the nested Google frame, not frame.contentWindow.
      // The random requestId and trusted Google origin below bind the response.
      if (!event.data || event.data.channel !== "remote-camera-gas" ||
          event.data.requestId !== id) return;
      const origin = String(event.origin || "");
      const allowedOrigin = origin === "https://script.google.com" ||
        origin === "https://script.googleusercontent.com" ||
        origin.endsWith(".googleusercontent.com");
      if (!allowedOrigin) return;
      const result = event.data.result;
      if (!result || result.ok !== true) {
        finish(Error(result && result.error ? result.error : "GAS APIエラー"));
      } else {
        finish(null, result);
      }
    }
    window.addEventListener("message", listener);
    try {
      form.submit();
    } catch (error) {
      finish(error);
    }
  });
}

/* ---------------- Web3 Ably signalling ---------------- */
function makeSignalEnvelope(messageType, payload, sessionId = S.session) {
  const device = S.device;
  const messageSession = sessionId || rid();
  if (!device || !device.controllerId || !device.receiveChannel || !messageSession) {
    throw Error("ペアリングまたはシグナリングセッションがありません。");
  }
  const now = Date.now();
  return { protocolVersion: 3, messageId: rid(), messageType, deviceId: device.deviceId,
    sessionId: messageSession, senderId: "controller-" + device.controllerId,
    replyChannel: device.receiveChannel, timestamp: now, expiresAt: now + 30000, payload: payload || {} };
}

function ensureAbly(device) {
  // Serialize connection creation/subscription. Rapid controls must not create
  // two realtime clients for the same browser tab.
  const previous = S.ablyReady || Promise.resolve();
  const task = previous.catch(() => undefined).then(() => ensureAblyInternal(device));
  S.ablyReady = task;
  task.then(
    () => { if (S.ablyReady === task) S.ablyReady = null; },
    () => { if (S.ablyReady === task) S.ablyReady = null; }
  );
  return task;
}

async function ensureAblyInternal(device) {
  if (!device || !device.controllerId || !device.sendChannel || !device.receiveChannel) {
    throw Error("Web3形式のペアリング情報がありません。AndroidでQRコードを再発行してください。");
  }
  const oldAblyState = S.ably?.connection?.state;
  if (S.ably && S.ablyDeviceId === device.deviceId &&
      oldAblyState === "connected" && S.ablySubscribed) return S.ably;
  if (S.ably && (S.ablyDeviceId !== device.deviceId ||
      oldAblyState === "failed" || oldAblyState === "closed" || !S.ablySubscribed)) {
    try { S.ably.close(); } catch (_) {}
    S.ably = null; S.ablySendChannel = null; S.ablyReceiveChannel = null;
    S.ablyDeviceId = ""; S.ablySubscribed = false;
  }
  if (!S.ably) {
    const sdk=await import("https://cdn.jsdelivr.net/npm/@ably/pubsub-device@3.3.0/+esm");
    const createClient=sdk.createClient||sdk.default?.createClient;
    if (typeof createClient !== "function") throw Error("Ably Pub/Sub Device SDKを読み込めませんでした。");
    S.ably=createClient({
      authCallback: async (_params, callback) => {
        try {
          let tokenValue = "";
          if (device.bootstrapToken &&
              Number(device.bootstrapTokenExpiresAt) > Date.now() + 10000) {
            tokenValue = device.bootstrapToken;
            // Consume the bootstrap token in memory only. It is not stored in localStorage.
            device.bootstrapToken = "";
            device.bootstrapTokenExpiresAt = 0;
          } else {
            const token = await api("ably_token", {
              role:"controller",
              deviceId:device.deviceId,
              controllerToken:device.controllerToken
            });
            tokenValue = token.token;
          }
          callback(null, tokenValue);
        } catch (error) { callback(error, null); }
      }
    });
    S.ablyDeviceId = device.deviceId;
    S.ably.connection.on("connected", () => { if ($("networkSummary")) $("networkSummary").textContent = "Ablyシグナリング接続済み"; });
    S.ably.connection.on("failed", state => { console.error("Ably connection failed", state.reason || state); });
    S.ablySendChannel = S.ably.channels.get(device.sendChannel);
    S.ablyReceiveChannel = S.ably.channels.get(device.receiveChannel);
    if (!S.ablySendChannel || !S.ablyReceiveChannel) throw Error("Ablyチャンネルを作成できません。");
    try {
      await S.ablyReceiveChannel.subscribe("signal", message => {
        handleAblySignal(message.data).catch(error => {
          console.warn("Ably signal handler failed", error);
          toast("シグナリング処理に失敗しました: " + error.message);
        });
      });
      S.ablySubscribed = true;
    } catch (error) {
      try { S.ably.close(); } catch (_) {}
      S.ably = null; S.ablyDeviceId = ""; S.ablySendChannel = null;
      S.ablyReceiveChannel = null; S.ablySubscribed = false;
      throw error;
    }
  }
  const client = S.ably;
  if (!client?.connection) throw Error("Ablyクライアントが初期化されていません。");
  if (client.connection.state !== "connected") {
    await Promise.race([
      client.connection.whenState("connected"),
      new Promise((_, reject) => setTimeout(() => reject(Error("Ably接続タイムアウト")), 15000))
    ]);
  }
  return client;
}

async function publishAblySignal(messageType, payload) {
  if (!S.ablySendChannel) throw Error("Ably送信チャンネルがありません。");
  await S.ablySendChannel.publish("signal", makeSignalEnvelope(messageType, payload));
}

async function publishAblyDeviceEvent(messageType, payload = {}) {
  const device = S.device;
  if (!device) throw Error("Android端末をペアリングしてください。");
  await ensureAbly(device);
  const envelope = makeSignalEnvelope(messageType, payload, rid());
  await S.ablySendChannel.publish("signal", envelope);
}

async function announcePairingToAndroid(device) {
  if (!device || !S.device || S.device.deviceId !== device.deviceId) return;
  await publishAblyDeviceEvent("paired", { controllerId: device.controllerId });
}

async function handleAblySignal(data) {
  let message = data;
  if (typeof message === "string") { try { message = JSON.parse(message); } catch (_) { return; } }
  if (!message || message.protocolVersion !== 3 || !S.device ||
      message.deviceId !== S.device.deviceId ||
      message.senderId !== "camera-" + S.device.deviceId) return;
  const now = Date.now(), issued = Number(message.timestamp), expires = Number(message.expiresAt);
  if (!message.messageId || !Number.isFinite(issued) || !Number.isFinite(expires) ||
      issued > now + 30000 || expires <= now || expires - issued > 30000) return;
  if (S.ablySeenMessages.has(message.messageId)) return;
  S.ablySeenMessages.add(message.messageId);
  if (S.ablySeenMessages.size > 500) S.ablySeenMessages.delete(S.ablySeenMessages.values().next().value);
  const peer = S.pc, payload = message.payload || {};
  if (message.messageType === "network_changed" && S.pc && message.sessionId === S.session) {
    status("Androidの回線変更を検出・再接続中");
    scheduleReconnect(S.pc, true, 1200);
    return;
  }
  if (message.sessionId !== S.session) return;
  if (message.messageType === "answer" && peer && !peer.remoteDescription) {
    const description = payload.description;
    if (!description || description.type !== "answer" || !description.sdp) throw Error("Androidから不正なSDP Answerを受信しました。");
    if (!/^a=fingerprint:sha-(256|384|512)\s+/mi.test(description.sdp)) throw Error("暗号化用DTLS証明書がないSDP Answerを拒否しました。");
    await peer.setRemoteDescription(description);
    for (const candidate of S.pendingRemoteIce) await peer.addIceCandidate(candidate);
    S.pendingRemoteIce = [];
    $("streamState").textContent = "SDP応答受信・ICE接続中";
  } else if (message.messageType === "ice" && peer && payload.candidate) {
    const candidate = new RTCIceCandidate(payload.candidate);
    if (peer.remoteDescription) await peer.addIceCandidate(candidate);
    else if (S.pendingRemoteIce.length < 128) S.pendingRemoteIce.push(candidate);
  } else if (message.messageType === "error") toast("Android RTCエラー: " + (payload.reason || "詳細不明"));
  else if (message.messageType === "blocked") {
    S.autoReconnectEnabled = false;
    S.manualDisconnect = true;
    toast("このWeb端末はAndroid側でブロックされました。APKから解除できます。");
    await disconnect(false, false, false);
    if (S.device) {
      S.device.blocked = true;
      S.devices = S.devices.map(item => item.deviceId === S.device.deviceId ? S.device : item);
      saveDevices();
      renderDevices();
      $("deviceMeta").textContent = "Android側でブロック中です。APKから解除してください。";
      $("viewerCapacity").textContent = "このWeb端末はブロック中";
      $("viewerCapacity").classList.add("blocked");
    }
  }
  else if (message.messageType === "hangup") { toast("Androidから切断されました。"); await disconnect(false, false, false); }
}

function decodePairQrUrl(value) {
  const url = new URL(value, window.location.href);
  const encodedValue = url.searchParams.get("pair") ||
    (url.hash.startsWith("#pair=") ? url.hash.slice(6) : "");
  if (url.origin !== window.location.origin || !encodedValue) {
    throw Error("対応していないQRコードです。Remote Camera Web3用のQRを読み取ってください。");
  }
  const encoded = encodedValue.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="));
  const pair = JSON.parse(raw);
  const issuedAt = Number(pair.issuedAt);
  const expiresAt = Number(pair.expiresAt);
  const unlimited = pair.expiryMode === "unlimited" && expiresAt === 0;
  if (pair.protocolVersion !== 3 || !pair.deviceId || pair.pairId !== pair.deviceId ||
      !/^\d{8}$/.test(String(pair.token || "")) || !Number.isFinite(issuedAt) || issuedAt <= 0 ||
      !Number.isFinite(expiresAt) ||
      (!unlimited && (expiresAt <= Date.now() || expiresAt <= issuedAt || expiresAt - issuedAt > 86400000))) {
    throw Error("QRコードが期限切れか、形式が正しくありません。AndroidでQRコードを再発行してください。");
  }
  return pair;
}

function savePairedDevice(result, fallbackName) {
  if (!result.deviceId || !result.controllerId || !result.controllerToken || !result.sendChannel || !result.receiveChannel) {
    throw Error("GASのペアリング応答が不足しています。Web3版gas/Code.gsを再デプロイしてください。");
  }
  const device = { deviceId:result.deviceId, controllerId:result.controllerId,
    deviceName:result.deviceName || fallbackName || "Androidカメラ", controllerToken:result.controllerToken,
    sendChannel:result.sendChannel, receiveChannel:result.receiveChannel };
  if (typeof result.ablyBootstrapToken === "string" &&
      result.ablyBootstrapToken.length > 40 &&
      Number(result.ablyBootstrapExpiresAt) > Date.now() + 10000) {
    device.bootstrapToken = result.ablyBootstrapToken;
    device.bootstrapTokenExpiresAt = Number(result.ablyBootstrapExpiresAt);
  }
  const existing = S.devices.filter(x => x.deviceId !== device.deviceId);
  S.devices = [...existing, device];
  const persisted = saveDevices();
  // Keep the just-paired device usable in this tab even when browser storage is blocked.
  renderDevices();
  selectDevice(device);
  if (!persisted) {
    toast("ペアリングは完了しましたが、このブラウザーに保存できませんでした。ページを閉じる前に設定を確認してください。");
  }
  return device;
}

async function claimPairQr(pair, name) {
  const result = await api("pair_claim", { pairId:pair.pairId, token:pair.token, deviceId:pair.deviceId,
    issuedAt:Number(pair.issuedAt), expiresAt:Number(pair.expiresAt), expiryMode:pair.expiryMode || "", controllerName:name || "Web閲覧端末" });
  const device = savePairedDevice(result, name || "Androidカメラ");
  announcePairingToAndroid(device).catch(error => console.warn("Android pairing confirmation will fall back to GAS polling", error));
  return device;
}

function consumePairQrFragment() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("pair") && !url.hash.startsWith("#pair=")) return;
  try {
    const pair = decodePairQrUrl(url.href);
    const cleanParams = new URLSearchParams(url.searchParams);
    cleanParams.delete("pair");
    history.replaceState(null, "", url.pathname + (cleanParams.toString() ? "?" + cleanParams.toString() : ""));
    claimPairQr(pair, detectViewerDeviceName()).then(() => {
      $("pairDialog")?.close();
      toast("QRコードでAndroidをペアリングしました。");
    }).catch(error => toast("QRペアリング失敗: " + error.message));
  } catch (error) {
    const cleanParams = new URLSearchParams(url.searchParams);
    cleanParams.delete("pair");
    history.replaceState(null, "", url.pathname + (cleanParams.toString() ? "?" + cleanParams.toString() : ""));
    toast("QRペアリング失敗: " + error.message);
  }
}

function startPairQrScanner() {
  const hasNativeDetector = "BarcodeDetector" in window;
  const hasJsQr = typeof window.jsQR === "function";
  if (!navigator.mediaDevices?.getUserMedia || (!hasNativeDetector && !hasJsQr)) {
    $("pairScanMessage").textContent = "このブラウザーではカメラQR読み取りを起動できません。標準カメラアプリでQRを読み取るか、8桁コードを入力してください。";
    return;
  }
  stopPairQrScanner();
  navigator.mediaDevices.getUserMedia({ video:{ facingMode:{ ideal:"environment" } }, audio:false })
    .then(async stream => {
      S.pairQrStream = stream;
      const video = $("pairScanVideo");
      video.srcObject = stream;
      await video.play();
      if (hasNativeDetector) {
        S.pairBarcodeDetector = new BarcodeDetector({ formats:["qr_code"] });
      }
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently:true });
      if (!hasNativeDetector && !context) throw Error("QR読み取り用キャンバスを作成できません。");
      $("pairScanMessage").textContent = hasNativeDetector
        ? "AndroidアプリのQRコードをカメラに映してください。"
        : "iPad/ブラウザー互換QR読み取りを使用中です。QRコードをカメラに映してください。";
      S.pairQrTimer = setInterval(async () => {
        if (S.pairQrBusy || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
        S.pairQrBusy = true;
        try {
          let rawValue = "";
          if (S.pairBarcodeDetector) {
            const codes = await S.pairBarcodeDetector.detect(video);
            rawValue = codes[0]?.rawValue || "";
          } else if (context) {
            const width = Math.min(480, video.videoWidth);
            const height = Math.max(1, Math.round(video.videoHeight * width / video.videoWidth));
            canvas.width = width;
            canvas.height = height;
            context.drawImage(video, 0, 0, width, height);
            const pixels = context.getImageData(0, 0, width, height);
            const code = window.jsQR(pixels.data, width, height, { inversionAttempts:"dontInvert" });
            rawValue = code?.data || "";
          }
          if (rawValue) {
            stopPairQrScanner();
            $("pairDialog").close();
            const pair = decodePairQrUrl(rawValue);
            await claimPairQr(pair, "Androidカメラ");
            toast("QRコードでAndroidをペアリングしました。");
          }
        } catch (error) {
          $("pairScanMessage").textContent = error.message;
        } finally {
          S.pairQrBusy = false;
        }
      }, 250);
    }).catch(error => {
      $("pairScanMessage").textContent = "カメラを起動できません: " + error.message;
    });
}

function stopPairQrScanner() {
  if (S.pairQrTimer) clearInterval(S.pairQrTimer);
  S.pairQrTimer = null; S.pairBarcodeDetector = null;
  if (S.pairQrStream) S.pairQrStream.getTracks().forEach(track => track.stop());
  S.pairQrStream = null;
  if ($("pairScanVideo")) $("pairScanVideo").srcObject = null;
}

async function refreshViewerCapacity() {
  const target = S.device;
  const box = $("viewerCapacity");
  if (!box) return;
  if (!target) {
    box.textContent = "有効なWeb端末：0台（登録上限なし）／同時接続は最大3台";
    box.classList.remove("full", "blocked");
    return;
  }
  try {
    const result = await api("controller_capacity", {
      deviceId: target.deviceId,
      controllerToken: target.controllerToken
    });
    if (!S.device || S.device.deviceId !== target.deviceId) return;
    const active = Number(result.activeControllers || 0);
    const hasPairLimit = Object.prototype.hasOwnProperty.call(result, "maxPairedControllers");
    const pairLimit = hasPairLimit ? Number(result.maxPairedControllers) : Number(result.maxViewers || 3);
    target.blocked = false;
    saveDevices();
    if (hasPairLimit && pairLimit === 0) {
      box.textContent = "有効なWeb端末：" + active + "台（登録上限なし）／同時接続は最大3台";
      box.classList.remove("full", "blocked");
      box.title = "ペアリング登録数に上限はありません。登録済みWeb端末はAndroid側でブロックまたは解除するまで保持されます。同時映像接続はAndroid側の負荷保護のため最大3台です。";
    } else {
      // Compatibility with older GAS deployments: they still report maxViewers=3.
      box.textContent = "Web端末：" + active + " / " + pairLimit + " 台（旧GASの登録上限）";
      box.classList.toggle("full", active >= pairLimit);
      box.classList.remove("blocked");
      box.title = "GASが旧版です。新しいgas/Code.gsを再デプロイすると登録上限が解除されます。";
    }
  } catch (error) {
    if (!S.device || S.device.deviceId !== target.deviceId) return;
    const reason = String(error && error.message || error);
    const denied = /操作権限|ペアリングが必要|権限がありません/.test(reason);
    if (denied) {
      target.blocked = true;
      saveDevices();
      box.textContent = "このWeb端末はブロック中／権限なし";
      box.classList.add("blocked");
      box.classList.remove("full");
    } else {
      box.textContent = "Web端末の登録数を確認できません（通信エラー）";
      box.classList.remove("full", "blocked");
    }
  }
}
function renderDevices() {
  const box = $("devices");
  box.replaceChildren();
  if (!S.devices.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "登録済み端末はありません。Androidで監視待機を開始し、ペアリングしてください。";
    box.appendChild(p);
    return;
  }
  S.devices.forEach(device => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "deviceitem" + (S.device && S.device.deviceId === device.deviceId ? " selected" : "");
    const strong = document.createElement("b");
    const small = document.createElement("small");
    strong.textContent = device.deviceName || "Android端末";
    small.textContent = "端末ID: " + device.deviceId.slice(0, 12);
    button.append(strong, small);
    button.addEventListener("click", () => selectDevice(device));
    box.appendChild(button);
  });
}
function setControlsEnabled(enabled) {
  ["connect", "locate", "saveSettings", "history", "deleteHistory", "unpair", "reserveConnection", "motionHistory", "motionExport", "motionClear", "remoteMute", "deviceInfo"].forEach(id => {
    $(id).disabled = !enabled;
  });
  $("pttLock").disabled = !enabled || !S.pc;
  $("keepAwake").disabled = !enabled || !S.pc;
  $("connect").disabled = !enabled || !!S.pc || S.connecting;
  $("disconnect").disabled = !S.pc;
  $("torch").disabled = !S.pc || !S.control || S.control.readyState !== "open" || !S.flashAvailable;
  $("youtubePlay").disabled = !S.pc || !S.control || S.control.readyState !== "open";
  $("camera").disabled = !enabled || !S.pc;
  $("ptt").disabled = !S.pc || !S.mic;
  $("remoteMute").disabled = !enabled || !S.pc || !S.control || S.control.readyState !== "open";
  $("pttLock").disabled = !enabled || !S.pc || !S.mic;
  $("keepAwake").disabled = !enabled || !S.pc;
}
function selectDevice(device) {
  if ((S.pc || S.connecting) && S.device && S.device.deviceId !== device.deviceId) {
    toast("接続処理中または接続中は端末を切り替えられません。先に切断してください。");
    return;
  }
  const mapWasVisible = !$("mapPane").classList.contains("hidden");
  stopLocationRefresh();
  const previousId = S.device && S.device.deviceId;
  S.device = device;
  if (previousId !== device.deviceId) {
    S.history = [];
    S.lastLocation = null;
    S.followMap = true;
    S.deviceTelemetry = null;
    S.deviceDiagnostics = null;
    if (S.map) drawMap([]);
    $("deviceTx").textContent = "送信 --";
    $("deviceRx").textContent = "受信 --";
    $("deviceTxSpeed").textContent = "送信速度 --";
    $("deviceRxSpeed").textContent = "受信速度 --";
    $("deviceTotal").textContent = "合計 --";
    $("deviceHealth").textContent = "端末情報待機中";
    $("cameraFacing").textContent = "カメラ --";
    $("flashState").textContent = "ライト --";
    $("deviceInfoOutput").textContent = "端末接続後に表示します。";
  }
  storageSet(SELECTED_KEY, device.deviceId);
  $("deviceName").textContent = device.deviceName || "Android端末";
  $("deviceMeta").textContent = "端末ID: " + device.deviceId + " / このブラウザーにペアリング済み";
  refreshViewerCapacity();
  renderDevices();
  setControlsEnabled(true);
  refreshReservationUi();
  status("ペアリング済み");
  loadSettings().catch(error => toast(error.message));
  flushMotionEvents().catch(error => console.warn("Motion queue flush failed", error));
  if (mapWasVisible) startLocationRefresh();
}
function refreshDeviceList() {
  const savedDevices = readDevices();
  if (storageReadUnavailable || storageWriteUnavailable) {
    // Do not erase an in-memory pairing just because browser storage is blocked.
    const merged = new Map(savedDevices.map(device => [device.deviceId, device]));
    for (const device of S.devices) merged.set(device.deviceId, device);
    S.devices = [...merged.values()];
  } else {
    S.devices = savedDevices;
  }
  renderDevices();
  if (S.device) {
    const updated = S.devices.find(x => x.deviceId === S.device.deviceId);
    if (updated) S.device = updated;
  }
  if (!S.device && S.devices.length) {
    const id = storageGet(SELECTED_KEY);
    selectDevice(S.devices.find(x => x.deviceId === id) || S.devices[0]);
  } else if (!S.devices.length) {
    stopLocationRefresh();
    S.device = null;
    S.deviceTelemetry = null;
    S.deviceDiagnostics = null;
    S.history = [];
    S.lastLocation = null;
    $("deviceName").textContent = "Android端末をペアリングしてください";
    $("deviceMeta").textContent = "待機中";
    setControlsEnabled(false);
    status("未ペアリング");
  }
}
async function claimDevice() {
  const code = $("pairCode").value.trim();
  const deviceName = $("pairName").value.trim();
  if (!/^\d{8}$/.test(code)) {
    message("pairMessage", "8桁の登録コードを入力してください。");
    return;
  }
  $("claim").disabled = true;
  message("pairMessage", "Android端末を確認しています…", true);
  try {
    const result = await api("pair_claim_code", { code, controllerName: deviceName || "Web閲覧端末" });
    const pairedDevice = savePairedDevice(result, deviceName || "Androidカメラ");
    announcePairingToAndroid(pairedDevice).catch(error => console.warn("Android pairing confirmation will fall back to GAS polling", error));
    $("pairCode").value = "";
    $("pairName").value = "";
    $("pairDialog").close();
    toast("Androidをペアリングしました。");
  } catch (error) {
    message("pairMessage", error.message);
  } finally {
    $("claim").disabled = false;
  }
}

async function connect(automatic = false) {
  automatic = automatic === true;
  if (!S.device) return toast("先にAndroidをペアリングしてください。");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return toast("このブラウザではマイクを利用できません。SafariのHTTPS接続を確認してください。");
  }
  if (S.connecting) return false;
  if (automatic && (!S.autoReconnectEnabled || S.manualDisconnect)) return false;
  const device = S.device;

  if (!automatic) {
    S.manualDisconnect = false;
    S.autoReconnectEnabled = true;
    S.reconnectAttempts = 0;
  }
  if (S.reconnectTimer) {
    clearTimeout(S.reconnectTimer);
    S.reconnectTimer = null;
    S.reconnectDueAt = 0;
  }
  S.connecting = true;
  $("connect").disabled = true;
  prepareAudioOutput();

  try {
    // Do not wait for an Ably hangup publish while recovering a broken path.
    if (S.pc) await disconnect(false, automatic, !automatic);
    if (!S.device || S.device.deviceId !== device.deviceId) {
      throw Error("接続先端末が変更されました。もう一度選択してください。");
    }

    let stream = S.mic;
    let localAudioTrack = stream && stream.getAudioTracks().find(track => track.readyState === "live");
    if (!localAudioTrack) {
      if (stream) stream.getTracks().forEach(track => track.stop());
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      });
      S.mic = stream;
      localAudioTrack = stream.getAudioTracks()[0] || null;
    }
    if (!localAudioTrack) throw Error("マイク音声トラックを作成できませんでした。");
    if (!S.device || S.device.deviceId !== device.deviceId) throw Error("接続先端末が変更されました。");

    localAudioTrack.enabled = false;
    S.pttActive = false;
    S.session = rid();
    S.seq = 0;
    S.ablySeenMessages.clear();
    S.pendingRemoteIce = [];
    S.hasReceivedVideoFrame = false;
    await ensureAbly(device);

    if (!Array.isArray(S.iceServers) || !S.iceServers.length) {
      S.iceServers = [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" }
      ];
    }
    const pc = new RTCPeerConnection({
      iceServers: S.iceServers,
      iceCandidatePoolSize: 4,
      iceTransportPolicy: "all"
    });
    S.pc = pc;
    const control = pc.createDataChannel("remote-control", { ordered: true });
    S.control = control;

    control.onopen = () => {
      if (S.pc !== pc) return;
      $("diagnostics").disabled = false;
      $("torch").disabled = !S.flashAvailable;
      status("監視中・DataChannel直接接続", true);
      $("streamState").textContent = "映像・音声・DataChannel接続中";
      startRtcStats();
      startVideoWatchdog(pc);
      sendDataChannelCommand("viewer_info", { name: detectViewerDeviceName() })
        .catch(error => console.warn("Viewer name could not be sent to Android", error));
      sendDataChannelCommand("settings_update", readLiveSettings())
        .catch(error => console.warn("Initial Android settings could not be applied", error));
      $("remoteMute").disabled = false;
      $("youtubeSendAudio").disabled = false;
      updateYouTubeUi();
      $("pttLock").disabled = false;
      $("keepAwake").disabled = false;
      if (S.keepAwakeWanted && !S.wakeLock) enableScreenWakeLock().catch(() => {});
    };
    control.onclose = () => {
      if (S.pc !== pc) return;
      $("diagnostics").disabled = true;
      $("torch").disabled = true;
      $("remoteMute").disabled = true;
      $("youtubeSendAudio").disabled = true;
      stopYouTubeAudioSend(false).catch(error => console.warn("YouTube audio stop after DataChannel close failed", error));
      $("pttLock").disabled = true;
      if (S.pttActive) ptt(false);
      S.pttLocked = false;
      $("pttLock").textContent = "送話ロック OFF";
      $("pttLock").classList.remove("active");
      rejectPendingDataChannelCommands("RTC DataChannelが切断されました。");
      stopRtcStats();
      status("制御チャネル切断");
      if (S.autoReconnectEnabled && !S.manualDisconnect) scheduleReconnect(pc, true, 700);
    };
    control.onmessage = event => { if (S.pc === pc) handleControlMessage(event.data); };
    control.onerror = () => { if (S.pc === pc) toast("DataChannel通信エラー"); };

    $("camera").disabled = false;
    const remote = new MediaStream();
    S.remoteVideoStream = remote;
    $("remoteVideo").srcObject = remote;
    $("remoteVideo").muted = true;
    prepareAudioOutput();
    pc.addTransceiver("video", { direction: "recvonly" });
    S.youtubeAudio.originalTrack = localAudioTrack;
    S.youtubeAudio.sender = pc.addTrack(localAudioTrack, stream);

    pc.ontrack = event => {
      if (S.pc !== pc) return;
      const tracks = event.streams[0] ? event.streams[0].getTracks() : [event.track];
      tracks.forEach(track => {
        if (!remote.getTracks().some(existing => existing.id === track.id)) remote.addTrack(track);
        if (track.kind === "video") {
          track.addEventListener("ended", () => {
            $("videoState").textContent = "映像トラック終了";
            stopMotionDetection("映像が終了しました。");
            if (S.pc === pc && S.autoReconnectEnabled && !S.manualDisconnect) scheduleReconnect(pc, true, 700);
          });
          track.addEventListener("mute", () => { $("videoState").textContent = "映像一時停止"; });
          track.addEventListener("unmute", () => { $("videoState").textContent = "映像再開中"; startMotionDetection(); });
        }
        if (track.kind === "audio" && !S.remoteAudioTracks.some(existing => existing.id === track.id)) {
          track.enabled = !S.pttActive && !S.remoteAudioMuted;
          track.addEventListener("unmute", () => attachRemoteAudio());
          track.addEventListener("ended", () => { $("audioState").textContent = "Androidマイク切断"; });
          S.remoteAudioTracks.push(track);
          attachRemoteAudio();
        }
      });
      $("placeholder").classList.add("hidden");
      // Recording uses the received RTC track and must not depend on HTMLVideoElement autoplay.
      startRewindCapture(remote.getVideoTracks()[0]);
      $("remoteVideo").play().then(() => {
        restoreRemotePlayback();
        startVideoWatchdog(pc);
        startMotionDetection();
      }).catch(() => toast("映像・音声を再生するには画面をタップしてください。"));
    };

    pc.onconnectionstatechange = () => {
      if (S.pc !== pc) return;
      const state = pc.connectionState;
      $("iceState").textContent = "ICE: " + state;
      status(state === "connected" ? "監視中" : state, state === "connected");
      $("streamState").textContent = state === "connected" ? "映像・音声接続中" : "接続処理中";
      updateYouTubeUi();
      if (state !== "connected" && S.youtubeAudio.sending) {
        stopYouTubeAudioSend().catch(error => console.warn("Audio send cleanup after RTC connection loss failed", error));
      }

      if (state === "connected") {
        S.everConnected = true;
        if (S.handshakeTimer) clearTimeout(S.handshakeTimer);
        S.handshakeTimer = null;
        if (S.reconnectTimer) clearTimeout(S.reconnectTimer);
        S.reconnectTimer = null;
        S.reconnectDueAt = 0;
        if (S.reconnectResetTimer) clearTimeout(S.reconnectResetTimer);
        S.reconnectResetTimer = setTimeout(() => {
          if (S.pc === pc && pc.connectionState === "connected") S.reconnectAttempts = 0;
          S.reconnectResetTimer = null;
        }, 30000);
        startSessionClock();
        startRtcStats();
        startVideoWatchdog(pc);
      } else if (["failed", "disconnected", "closed"].includes(state) &&
                 S.autoReconnectEnabled && !S.manualDisconnect) {
        if (S.handshakeTimer) clearTimeout(S.handshakeTimer);
        S.handshakeTimer = null;
        if (S.pttActive) ptt(false);
        S.pttLocked = false;
        $("pttLock").textContent = "送話ロック OFF";
        $("pttLock").classList.remove("active");
        if (S.reconnectResetTimer) clearTimeout(S.reconnectResetTimer);
        S.reconnectResetTimer = null;
        stopSessionClock();
        scheduleReconnect(pc, false, state === "disconnected" ? 1800 : 500);
      }
    };

    const pendingLocalIce = [];
    let offerPublished = false;
    pc.onicecandidate = event => {
      if (!event.candidate || S.pc !== pc) return;
      const candidate = event.candidate.toJSON
        ? event.candidate.toJSON()
        : {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex
          };
      if (!offerPublished) {
        if (pendingLocalIce.length < 128) pendingLocalIce.push(candidate);
        return;
      }
      publishAblySignal("ice", { candidate }).catch(error => {
        console.warn("ICE candidate publish failed", error);
        toast("ICE候補の送信に失敗しました。");
      });
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (!/^a=fingerprint:sha-(256|384|512)\s+/mi.test(pc.localDescription?.sdp || "")) {
      throw Error("DTLS暗号化情報を含まないSDP Offerを拒否しました。");
    }
    await publishAblySignal("offer", { description: { type: "offer", sdp: pc.localDescription.sdp } });
    offerPublished = true;
    for (const candidate of pendingLocalIce.splice(0)) {
      await publishAblySignal("ice", { candidate });
    }

    $("connect").disabled = true;
    $("disconnect").disabled = false;
    $("ptt").disabled = false;
    if (pc.connectionState === "connected" || control.readyState === "open") {
      $("streamState").textContent = "P2P直接接続済み";
      status("監視中・P2P直接接続", true);
    } else {
      $("streamState").textContent = "Android応答待ち";
      status("接続要求中");
    }

    // Clear a connection attempt which never gets a valid Android answer.
    if (S.handshakeTimer) clearTimeout(S.handshakeTimer);
    S.handshakeTimer = setTimeout(() => {
      if (S.pc !== pc || S.manualDisconnect || !S.autoReconnectEnabled) return;
      if (pc.connectionState !== "connected") {
        $("videoState").textContent = "Android応答タイムアウト・自動復旧中";
        scheduleReconnect(pc, true, 500);
      }
    }, 30000);
    return true;
  } catch (error) {
    const fatalPermission = ["NotAllowedError", "PermissionDeniedError", "SecurityError",
      "NotFoundError", "NotSupportedError", "OverconstrainedError"].includes(error.name);
    if (fatalPermission) S.autoReconnectEnabled = false;
    await disconnect(false, automatic && !fatalPermission, false);
    toast("接続開始失敗: " + (error.message || "不明なエラー"));
    if (S.autoReconnectEnabled && !S.manualDisconnect) scheduleReconnect(null, false);
    return false;
  } finally {
    S.connecting = false;
    $("connect").disabled = !S.device || !!S.pc;
  }
}
function detectViewerDeviceName() {
  const ua = String(navigator.userAgent || "");
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/Android/i.test(ua)) return "Android端末";
  if (/Windows/i.test(ua)) return "Windows PC";
  if (/Macintosh|Mac OS/i.test(ua)) return "Mac";
  return "Webブラウザー";
}

function scheduleReconnect(expectedPc, forceReconnect = false, initialWait = null) {
  if (!S.autoReconnectEnabled || S.manualDisconnect || !S.device) return;
  if (expectedPc && S.pc !== expectedPc) return;

  const waits = [600, 1200, 2500, 5000, 10000, 20000, 30000, 45000];
  const attempt = S.reconnectAttempts + 1;
  const requestedWait = initialWait === null
    ? waits[Math.min(S.reconnectAttempts, waits.length - 1)]
    : Math.max(0, Math.min(45000, Number(initialWait) || 0));
  const dueAt = Date.now() + requestedWait;

  // Repeated freeze/network events must not keep pushing an existing recovery later.
  if (S.reconnectTimer) {
    if (!forceReconnect || (S.reconnectDueAt && S.reconnectDueAt <= dueAt)) return;
    clearTimeout(S.reconnectTimer);
    S.reconnectTimer = null;
  }

  status("再接続を準備中");
  $("streamState").textContent = "再接続 " + attempt + "回目（自動継続）";
  S.reconnectDueAt = dueAt;
  S.reconnectTimer = setTimeout(async () => {
    S.reconnectTimer = null;
    S.reconnectDueAt = 0;
    if (S.manualDisconnect || !S.autoReconnectEnabled || !S.device) return;
    if (expectedPc && S.pc !== expectedPc) return;
    if (expectedPc && expectedPc.connectionState === "connected" && !forceReconnect) return;
    if (navigator.onLine === false) {
      scheduleReconnect(null, false, 3000);
      return;
    }
    if (S.connecting) {
      scheduleReconnect(null, false, 700);
      return;
    }
    S.reconnectAttempts = attempt;
    await connect(true);
  }, requestedWait);
}
async function disconnect(sendCommand = true, preserveMic = false, notifyRemote = sendCommand) {
  if (S.reconnectTimer) clearTimeout(S.reconnectTimer);
  S.reconnectTimer = null;
  S.reconnectDueAt = 0;
  if (S.handshakeTimer) clearTimeout(S.handshakeTimer);
  S.handshakeTimer = null;
  if (S.reconnectResetTimer) clearTimeout(S.reconnectResetTimer);
  S.reconnectResetTimer = null;
  if (sendCommand) {
    S.manualDisconnect = true;
    S.autoReconnectEnabled = false;
    S.pttLocked = false;
    S.everConnected = false;
    S.reconnectAttempts = 0;
    if (S.reconnectTimer) clearTimeout(S.reconnectTimer);
    S.reconnectTimer = null;
    if (S.reconnectResetTimer) clearTimeout(S.reconnectResetTimer);
    S.reconnectResetTimer = null;
  }
  const device = S.device;
  const sessionId = S.session;
  const old = S.pc;
  if(notifyRemote&&old&&device&&sessionId){
    try{await publishAblySignal("hangup",{});}
    catch(error){console.warn("Ably hangup signal failed",error);}
  }

  rejectPendingDataChannelCommands();
  await stopYouTubeAudioSend(false).catch(error => console.warn("YouTube audio cleanup during disconnect failed", error));
  stopRewindCapture();
  stopRtcStats();
  stopVideoWatchdog();
  stopSessionClock();
  stopMotionDetection("動体検知：映像未接続");
  stopPttSafetyTimer();
  S.pttLocked = false;
  S.pttKeyActive = false;
  S.pttActive = false;
  $("pttLock").textContent = "送話ロック OFF";
  $("pttLock").classList.remove("active");
  try {
    const track = S.mic && S.mic.getAudioTracks()[0];
    if (track) track.enabled = false;
  } catch (_) {}
  stopAudioMeter();
  try { S.remoteAudioSource?.disconnect(); } catch (_) {}
  try { S.remoteAnalyser?.disconnect(); } catch (_) {}
  S.remoteAudioSource = null;
  S.remoteAnalyser = null;

  if (sendCommand && S.wakeLock) {
    try { await S.wakeLock.release(); } catch (_) {}
    S.wakeLock = null;
    S.keepAwakeWanted = false;
    $("keepAwake").classList.remove("active");
    $("keepAwake").textContent = "画面スリープ防止 OFF";
  }

  S.pc = null;
  try { S.control?.close(); } catch (_) {}
  S.control = null;
  S.session = "";
  S.pendingRemoteIce = [];
  try { old?.close(); } catch (_) {}

  if (!preserveMic && S.mic) {
    S.mic.getTracks().forEach(track => track.stop());
    S.mic = null;
  }
  S.remoteAudioTracks = [];
  S.remoteVideoStream = null;
  $("remoteVideo").srcObject = null;
  $("remoteVideo").muted = false;
  $("placeholder").classList.remove("hidden");
  $("connect").disabled = !S.device || S.connecting;
  $("disconnect").disabled = true;
  $("camera").disabled = true;
  $("torch").disabled = true;
  $("diagnostics").disabled = true;
  $("remoteMute").disabled = true;
  $("ptt").disabled = true;
  $("pttLock").disabled = true;
  $("keepAwake").disabled = true;
  $("ptt").classList.remove("active");
  $("ptt").textContent = "🎙 押している間だけ話す";
  $("audioState").textContent = "Androidマイク待機中";
  $("videoState").textContent = "映像待機中";
  $("audioLevel").value = "0";
  $("audioLevelText").textContent = "待機中";
  $("streamState").textContent = "切断済み";
  $("iceState").textContent = "ICE: --";
  if (!preserveMic) S.remoteAudioMuted = false;
  $("remoteMute").textContent = S.remoteAudioMuted ? "🔇 Android音声 OFF" : "🔊 Android音声 ON";
  $("remoteMute").classList.toggle("active", S.remoteAudioMuted);

  stopLocationRefresh();
  if (S.device) status("ペアリング済み");
  else status("未ペアリング");
  $("pttLock").disabled = !S.device;
  $("keepAwake").disabled = !S.device;
  updateYouTubeUi();
}
function resetAdaptiveQuality() {
  S.adaptive.tier = 2; S.adaptive.bad = 0; S.adaptive.good = 0; S.adaptive.lastChange = 0;
}
function updateDataModeHelp() {
  const hints = {
    auto: "通信状態に合わせて画質・FPSを自動調整。映像ビットレート上限は約1.2Mbps・20FPSです。",
    ultra: "最小通信量。映像は約350kbps・最大10FPSに制限します。",
    save: "節約。映像は約650kbps・最大15FPSに制限します。",
    standard: "標準。720pでは約1.7Mbpsを目安に送信します。",
    high: "高画質。選択した解像度の標準より最大25%高いビットレートを使います。"
  };
  const help = $("dataModeHelp");
  if (help) help.textContent = (hints[$("dataMode").value] || hints.standard) +
    " 音声・制御通信分は別途加算されます。";
}
async function loadSettings() {
  const device = S.device;
  if (!device) return;
  const result = await api("get_settings", {
    controllerToken: device.controllerToken,
    deviceId: device.deviceId
  });
  if (!S.device || S.device.deviceId !== device.deviceId) return;
  const settings = { ...(result.settings || {}) };
  try {
    const cached = storageGet("rc_live_settings_" + device.deviceId);
    if (cached) Object.assign(settings, JSON.parse(cached));
  } catch (error) { console.warn("Cached settings could not be restored", error); }
  $("quality").value = settings.quality || "720";
  $("dataMode").value = settings.dataMode || "standard";
  updateDataModeHelp();
  $("connectedLoc").checked = !!settings.connectedLocationEnabled;
  $("idleLoc").checked = !!settings.idleLocationEnabled;
  $("connectedInterval").value = String(settings.connectedInterval || 30);
  $("idleInterval").value = String(settings.idleInterval || 300);
  $("androidSpeakerVolume").value=String(settings.speakerVolume ?? 70);
  $("micMode").value=settings.micMode==="voice"?"voice":"ambient";
  const storedReceive = storageGet("rc_receive_volume_v1");
  setReceiveVolume(storedReceive === null ? 70 : Number(storedReceive), false);
  $("nightMode").checked=storageGet(nightViewStorageKey()) === "true";
  applyNightViewFilter();
  $("fps").value=String(settings.fps || 24);
  updateSliderLabels();
}
function queueDeviceSettingsSave(device,settings){
  const work=()=>api("save_settings",{
    controllerToken:device.controllerToken,
    deviceId:device.deviceId,
    settings:settings
  });
  const queued=(S.settingsSaveQueue||Promise.resolve()).catch(()=>{}).then(work);
  S.settingsSaveQueue=queued.catch(()=>{});
  return queued;
}
async function saveSettings(){
  const device=S.device;
  if(!device)return toast("Android端末をペアリングしてください。");
  const settings=readLiveSettings();
  try{storageSet("rc_live_settings_"+device.deviceId,JSON.stringify(settings));}
  catch(error){console.warn("Could not cache settings",error);}
  if(S.control?.readyState==="open"){
    // Apply live controls over RTC first. GAS persistence must not delay the control ACK.
    await sendDataChannelCommand("settings_update",settings);
    queueDeviceSettingsSave(device,settings).catch(error =>
      toast("Androidには反映済みですが、設定のサーバー保存に失敗しました: "+error.message)
    );
    toast("設定をRTC DataChannelでAndroidへ反映しました。");
    return;
  }
  try{
    await queueDeviceSettingsSave(device,settings);
    toast("設定を保存しました。RTC接続後にAndroidへ反映します。");
  }catch(error){
    toast("ブラウザー内には保存しましたが、サーバー保存に失敗しました: "+error.message);
  }
}
function sendControl(name,payload={},requestId=rid()){
  if(!S.control||S.control.readyState!=="open")return false;
  try{S.control.send(JSON.stringify({type:"command",command:name,requestId,payload}));return requestId;}
  catch(error){console.warn("DataChannel send failed",error);return false;}
}
function sendDataChannelCommand(name,payload={},timeoutMs=12000){
  if(!S.control||S.control.readyState!=="open")return Promise.reject(Error("RTC DataChannelが未接続です。接続後に操作してください。"));
  const requestId=rid();
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{S.dcPendingCommands.delete(requestId);reject(Error("Androidから応答がありません。通信状態を確認してください。"));},timeoutMs);
    S.dcPendingCommands.set(requestId,{timer,resolve,reject});
    if(!sendControl(name,payload,requestId)){
      clearTimeout(timer);S.dcPendingCommands.delete(requestId);reject(Error("RTC DataChannelへの送信に失敗しました。"));
    }
  });
}
function rejectPendingDataChannelCommands(reason="RTC DataChannelが切断されました。"){
  for(const [id,pending] of S.dcPendingCommands){clearTimeout(pending.timer);pending.reject(Error(reason));S.dcPendingCommands.delete(id);}
}
function readLiveSettings(){return {
  quality:$("quality").value,dataMode:$("dataMode").value,fps:Number($("fps").value),
connectedLocationEnabled:$("connectedLoc").checked,
  idleLocationEnabled:$("idleLoc").checked,connectedInterval:Number($("connectedInterval").value),
  idleInterval:Number($("idleInterval").value),speakerVolume:Number($("androidSpeakerVolume").value),
  micMode:$("micMode").value
};}
function bytesText(value){const b=Math.max(0,Number(value)||0);if(b<1024)return b.toFixed(0)+" B";if(b<1048576)return (b/1024).toFixed(1)+" KB";return (b/1048576).toFixed(2)+" MB";}
function renderDeviceInfo() {
  const telemetry = S.deviceTelemetry || {};
  const network = S.deviceDiagnostics || telemetry.network || {};
  const safe = {
    deviceName: S.device && S.device.deviceName ? S.device.deviceName : "Android端末",
    deviceId: S.device ? S.device.deviceId : "",
    androidVersion: telemetry.androidVersion || network.androidVersion || "取得不可",
    model: telemetry.deviceModel || network.deviceModel || "取得不可",
    batteryPercent: telemetry.batteryPercent ?? "取得不可",
    batteryCharging: telemetry.batteryCharging === true,
    batteryTemperatureC: telemetry.batteryTempC ?? "取得不可",
    thermalStatus: telemetry.thermalStatus ?? "取得不可",
    cameraFacing: telemetry.cameraFacing || "取得不可",
    cameraId: telemetry.cameraId || "取得不可",
    flashAvailable: telemetry.flashAvailable === true,
    flashEnabled: telemetry.flashEnabled === true,
    microphoneMode: telemetry.microphoneMode || "取得不可",
    networkTransport: network.transport || "取得不可",
    networkValidated: network.validated ?? "取得不可",
    metered: network.metered ?? "取得不可",
    localIpAddresses: network.localIpAddresses || [],
    dnsServers: network.dnsServers || [],
    interfaceName: network.networkInterface || "",
    rtcControlChannelOpen: network.rtcControlChannelOpen ?? "取得不可",
    recentError: network.recentError || "なし"
  };
  $("deviceInfoOutput").textContent = JSON.stringify(safe, null, 2);
}

function updateSliderLabels(){$("androidSpeakerVolumeValue").value=$("androidSpeakerVolume").value+"%";$("receiveVolumeValue").value=S.receiveVolume+"%";}
function handleControlMessage(raw){let d;try{d=JSON.parse(raw);}catch(_){return;}
 if(d.type==="ack"){
    $("networkSummary").textContent=d.message||(d.ok?"Android受信済み":"適用失敗");
    const requestId=String(d.requestId||""),pending=S.dcPendingCommands.get(requestId);
    if(pending){clearTimeout(pending.timer);S.dcPendingCommands.delete(requestId);if(d.ok===true)pending.resolve(d.message||true);else pending.reject(Error(d.message||"Android側で適用失敗"));}
    if(!d.ok)toast(d.message||"Android側で適用失敗");
  }
 else if(d.type==="camera_capabilities"){
  const select=$("camera");
  const cameras=Array.isArray(d.cameras)?d.cameras:[];
  if(cameras.length){
   const previous=select.value;
   select.replaceChildren();
   cameras.forEach(camera=>{
    if(!camera||typeof camera.id!=="string")return;
    const option=document.createElement("option");
    option.value=camera.id;
    option.textContent=String(camera.label||"カメラ");
    option.dataset.facing=String(camera.facing||"back");
    select.appendChild(option);
   });
   const target=String(d.selectedCameraId||previous||"");
   if([...select.options].some(option=>option.value===target))select.value=target;
   toast("端末が対応するカメラ・画角を読み込みました。");
  }
 }
 else if(d.type==="telemetry"){
  S.deviceTelemetry = d;
  const tx=Number(d.txBytesSinceConnect),rx=Number(d.rxBytesSinceConnect);
  $("deviceTx").textContent="送信 "+(tx<0?"取得不可":bytesText(tx));
  $("deviceRx").textContent="受信 "+(rx<0?"取得不可":bytesText(rx));
  $("deviceTxSpeed").textContent="送信速度 "+(Number(d.txBytesPerSecond)<0?"取得不可":bytesText(d.txBytesPerSecond)+"/s");
  $("deviceRxSpeed").textContent="受信速度 "+(Number(d.rxBytesPerSecond)<0?"取得不可":bytesText(d.rxBytesPerSecond)+"/s");
  $("deviceTotal").textContent="合計 "+(tx<0||rx<0?"取得不可":bytesText(tx+rx));
   const monthTotal=Number(d.monthlyTotalBytes);
   $("monthDataUsage").textContent="今月 "+(monthTotal<0||!Number.isFinite(monthTotal)?"取得不可":bytesText(monthTotal));
   $("monthDataUsage").title="送信 "+bytesText(Number(d.monthlyTxBytes)||0)+" / 受信 "+bytesText(Number(d.monthlyRxBytes)||0)+(d.monthId?" / "+d.monthId:"");
  const charging=d.batteryCharging===true?"・充電中":"";
  const thermal=d.thermalStatus>=4?"・高温注意":"";
  $("deviceHealth").textContent=(d.deviceModel||"Android")+" / 電池 "+(d.batteryPercent>=0?d.batteryPercent+"%":"--")+charging+" / 温度 "+(d.batteryTempC>=0?d.batteryTempC+"℃":"--")+thermal;
  $("cameraFacing").textContent="カメラ "+(d.cameraFacing||"不明");
  S.flashAvailable=d.flashAvailable===true;
  S.torchEnabled=d.flashEnabled===true;
  $("torch").disabled=!S.flashAvailable||!S.control||S.control.readyState!=="open";
  $("youtubePlay").disabled=!S.pc||!S.control||S.control.readyState!=="open";
  $("torch").textContent=!S.flashAvailable?"ライト非対応":(S.torchEnabled?"ライトをOFF":"ライトをON");
  $("flashState").textContent=d.flashError?("ライトエラー: "+d.flashError):(!S.flashAvailable?"ライト非対応":(S.torchEnabled?"ライト ON":"ライト OFF"));
  if(d.microphoneMode){
    const modes={ambient:"環境音重視",balanced:"バランス",voice:"声重視"};
    $("audioState").textContent="Androidマイク・"+(modes[d.microphoneMode]||d.microphoneMode);
  }
  if ($("deviceInfoDialog").open) renderDeviceInfo();
  if(d.network)$("networkSummary").textContent=(d.network.transport||"不明")+(d.network.validated?" / Internet OK":" / Internet未確認");
}
 else if(d.type==="network_diagnostic"){
  S.deviceDiagnostics = d.data || d;
  $("diagnosticOutput").textContent=JSON.stringify(S.deviceDiagnostics,null,2);
  if ($("deviceInfoDialog").open) renderDeviceInfo();
}
 else if(d.type==="error"){toast(d.message||"Androidエラー");$("diagnosticOutput").textContent=d.message||"Androidエラー";}
}
function stopRtcStats(){if(S.statsTimer)clearInterval(S.statsTimer);S.statsTimer=null;}
function maybeAdaptQuality(rttMs, lossPercent) {
  const selectedQuality = $("quality").value;
  const selectedMode = $("dataMode").value;
  if (selectedQuality !== "auto" && selectedMode !== "auto") return;
  const now = Date.now();
  const hasRtt = Number.isFinite(rttMs), hasLoss = Number.isFinite(lossPercent);
  const bad = (hasRtt && rttMs > 550) || (hasLoss && lossPercent > 8);
  const good = (hasRtt || hasLoss) && (!hasRtt || rttMs < 260) && (!hasLoss || lossPercent < 1.8);
  if (bad) { S.adaptive.bad += 1; S.adaptive.good = 0; }
  else if (good) { S.adaptive.good += 1; S.adaptive.bad = 0; }
  else { S.adaptive.bad = 0; S.adaptive.good = 0; }
  let nextTier = S.adaptive.tier;
  if (S.adaptive.bad >= 2) nextTier = Math.max(0, S.adaptive.tier - 1);
  else if (S.adaptive.good >= 5) nextTier = Math.min(2, S.adaptive.tier + 1);
  if (nextTier === S.adaptive.tier || now - S.adaptive.lastChange < 10000) return;
  S.adaptive.tier = nextTier;
  S.adaptive.bad = 0; S.adaptive.good = 0; S.adaptive.lastChange = now;
  const tiers = [
    { quality: "360", dataMode: "ultra", fps: 15, label: "低負荷 360p" },
    { quality: "480", dataMode: "save", fps: 15, label: "節約 480p" },
    { quality: "720", dataMode: "standard", fps: 24, label: "標準 720p" }
  ];
  const tier = tiers[nextTier];
  const userFps = Math.max(10, Math.min(60, Number($("fps").value) || 24));
  const payload = {
    quality: selectedQuality === "auto" ? tier.quality : selectedQuality,
    dataMode: selectedMode === "auto" ? tier.dataMode : selectedMode,
    fps: Math.min(userFps, tier.fps),
    adaptive: true
  };
  if (sendControl("adaptive_quality", payload)) {
    $("networkSummary").textContent = "自動画質：" + tier.label;
    toast("通信状態に合わせて画質を調整しました（" + tier.label + "）。");
  }
}
function startRtcStats() {
  stopRtcStats();
  S.statsLast = null;
  const update = async () => {
    const peer = S.pc;
    if (!peer) return;
    try {
      const stats = await peer.getStats();
      if (peer !== S.pc) return;
      let sent = 0, received = 0, rtt = null, lost = 0, packets = 0, fps = null;
      stats.forEach(item => {
        if (item.type === "outbound-rtp" && !item.isRemote && item.kind === "video") sent += Number(item.bytesSent || 0);
        if (item.type === "inbound-rtp" && !item.isRemote) {
          received += Number(item.bytesReceived || 0);
          if (item.kind === "video") {
            lost += Math.max(0, Number(item.packetsLost || 0));
            packets += Math.max(0, Number(item.packetsReceived || 0));
            if (Number.isFinite(Number(item.framesPerSecond))) fps = Number(item.framesPerSecond);
          }
        }
        if (item.type === "candidate-pair" && item.state === "succeeded" && item.nominated &&
            Number.isFinite(item.currentRoundTripTime)) rtt = item.currentRoundTripTime;
      });
      const now = performance.now();
      let bitrateKbps = null;
      if (S.statsLast && now > S.statsLast.at) {
        const seconds = (now - S.statsLast.at) / 1000;
        const delta = Math.max(0, sent + received - S.statsLast.totalBytes);
        bitrateKbps = Math.round(delta * 8 / seconds / 1000);
      }
      S.statsLast = { at: now, totalBytes: sent + received };
      const lossPercent = packets + lost ? lost / (packets + lost) * 100 : null;
      $("rtcStats").textContent = "RTP " + bytesText(sent + received) +
        " / RTT " + (rtt === null ? "--" : Math.round(rtt * 1000) + "ms") +
        " / 損失 " + (lossPercent === null ? "--" : lossPercent.toFixed(1) + "%");
      const metricParts = [];
      metricParts.push("受信FPS " + (fps === null ? "--" : fps.toFixed(0)));
      const targetFps = Number(S.deviceTelemetry && S.deviceTelemetry.videoTargetFps);
      const captureFps = Number(S.deviceTelemetry && S.deviceTelemetry.videoCaptureFps);
      const captureSize = String(S.deviceTelemetry && S.deviceTelemetry.videoCaptureSize || "");
      if (Number.isFinite(targetFps) && targetFps > 0) metricParts.push("Android目標 " + targetFps + "FPS");
      if (Number.isFinite(captureFps) && captureFps > 0) metricParts.push("カメラ設定 " + captureFps + "FPS" + (captureSize ? " " + captureSize : ""));
      metricParts.push("速度 " + (bitrateKbps === null ? "--" : bitrateKbps + "kbps"));
      metricParts.push("RTT " + (rtt === null ? "--" : Math.round(rtt * 1000) + "ms"));
      metricParts.push("損失 " + (lossPercent === null ? "--" : lossPercent.toFixed(1) + "%"));
      $("connectionMetrics").textContent = metricParts.join(" / ");
      maybeAdaptQuality(rtt === null ? null : rtt * 1000, lossPercent);
    } catch (_) {
      $("rtcStats").textContent = "統計取得不可";
      $("connectionMetrics").textContent = "通信統計取得不可";
    }
  };
  update();
  S.statsTimer = setInterval(update, 2000);
}
async function command(name,payload={}){
  if(!S.device)throw Error("Android端末をペアリングしてください。");
  if(S.control?.readyState!=="open")throw Error("RTC DataChannelが未接続です。接続してから操作してください。");
  return await sendDataChannelCommand(name,payload);
}

async function unpairSelectedDevice() {
  if (!S.device) return;
  if (!confirm("このAndroid端末とiPadのペアリングを解除します。Android側の監視映像・音声も次回通信時に停止します。よろしいですか？")) return;
  const selected = S.device;
  $("unpair").disabled = true;
  try {
    await disconnect(true);
    try { await publishAblyDeviceEvent("unpair", {}); }
    catch (signalError) { console.warn("Realtime unpair notification failed; GAS revocation remains authoritative", signalError); }
    await api("unpair_device", {
      controllerToken: selected.controllerToken,
      deviceId: selected.deviceId
    });
    S.devices = S.devices.filter(device => device.deviceId !== selected.deviceId);
    if (S.ably && S.ablyDeviceId === selected.deviceId) {
      try { S.ably.close(); } catch (_) {}
      S.ably = null; S.ablyDeviceId = ""; S.ablySendChannel = null; S.ablyReceiveChannel = null; S.ablySubscribed = false;
    }
    saveDevices();
    storageRemove(SELECTED_KEY);
    S.device = null;
    refreshDeviceList();
    status("ペアリング解除済み");
    toast("ペアリングを解除しました。");
  } catch (error) {
    toast("ペアリング解除失敗: " + error.message);
    $("unpair").disabled = false;
  }
}

async function loadHistory() {
  const device = S.device;
  if (!device) return toast("Android端末をペアリングしてください。");
  const result = await api("get_locations", {
    controllerToken: device.controllerToken,
    deviceId: device.deviceId,
    limit: 500
  });
  if (!S.device || S.device.deviceId !== device.deviceId) return;
  S.history = result.locations || [];
  $("historyRows").replaceChildren();
  for (const point of [...S.history].reverse()) {
    const row = document.createElement("div");
    const span = document.createElement("span");
    const button = document.createElement("button");
    row.className = "historyrow";
    span.textContent = new Date(point.timestamp).toLocaleString() + " · " +
      Number(point.lat).toFixed(5) + ", " + Number(point.lng).toFixed(5);
    button.textContent = "地図";
    button.type = "button";
    button.addEventListener("click", () => {
      showMap();
      drawMap([point]);
      $("historyDialog").close();
    });
    row.append(span, button);
    $("historyRows").append(row);
  }
  showMap();
  drawMap(S.history);
  $("historyDialog").showModal();
}
function initMap() {
  if (S.map || !window.L) return;
  S.map = L.map("map").setView([35.6812, 139.7671], 5);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(S.map);
  S.map.on("dragstart", () => {
    S.followMap = false;
    updateLocationActions();
  });
}
function updateFullscreenButton(){
  const nativeActive = !!$("remoteVideo")?.webkitDisplayingFullscreen;
  const active=!!(document.fullscreenElement||document.webkitFullscreenElement||nativeActive||S.fullscreenFallback);
  $("fullscreen").textContent=active?"全画面を終了":"全画面";
  const exit = $("fullscreenExit");
  if (exit) exit.classList.toggle("hidden", !S.fullscreenFallback && !document.fullscreenElement && !document.webkitFullscreenElement);
}
async function toggleFullscreen(){
  const pane=$("videoPane"),video=$("remoteVideo");
  try{
    if(S.fullscreenFallback){
      S.fullscreenFallback=false;pane.classList.remove("fullscreen-fallback");document.body.classList.remove("fullscreen-open");
      updateFullscreenButton();restoreRemotePlayback();return;
    }
    if(document.fullscreenElement||document.webkitFullscreenElement){
      if(document.exitFullscreen)await document.exitFullscreen();else if(document.webkitExitFullscreen)await document.webkitExitFullscreen();
      updateFullscreenButton();return;
    }
    if(pane.requestFullscreen)await pane.requestFullscreen();
    else if(pane.webkitRequestFullscreen)await pane.webkitRequestFullscreen();
    else if(video.webkitEnterFullscreen)await video.webkitEnterFullscreen();
    else throw Error("Fullscreen API unavailable");
    updateFullscreenButton();
  }catch(error){
    S.fullscreenFallback=true;pane.classList.add("fullscreen-fallback");document.body.classList.add("fullscreen-open");
    updateFullscreenButton();restoreRemotePlayback();
  }
}

async function refreshLatestLocation() {
  const device = S.device;
  if (!device) return;
  try {
    const result = await api("get_locations", {
      controllerToken: device.controllerToken, deviceId: device.deviceId, limit: 500
    });
    if (!S.device || S.device.deviceId !== device.deviceId) return;
    S.history = result.locations || [];
    drawMap(S.history);
  } catch (error) {
    console.warn("Latest location refresh failed", error);
  }
}
function stopLocationRefresh() {
  if (S.locationRefreshTimer) clearInterval(S.locationRefreshTimer);
  S.locationRefreshTimer = null;
}
function startLocationRefresh() {
  stopLocationRefresh();
  if (!S.device) return;
  refreshLatestLocation();
  S.locationRefreshTimer = setInterval(() => {
    if (!document.hidden && !$("mapPane").classList.contains("hidden") && S.device) {
      refreshLatestLocation();
    }
  }, 30000);
}
function showMap() {
  $("videoPane").classList.add("hidden");
  $("mapPane").classList.remove("hidden");
  $("mapTab").classList.add("active");
  $("videoTab").classList.remove("active");
  initMap();
  setTimeout(() => { if (S.map) S.map.invalidateSize(); }, 100);
  startLocationRefresh();
}
function showVideo() {
  stopLocationRefresh();
  $("mapPane").classList.add("hidden");
  $("videoPane").classList.remove("hidden");
  $("videoTab").classList.add("active");
  $("mapTab").classList.remove("active");
  restoreRemotePlayback();
  if (S.pc) startVideoWatchdog(S.pc);
}
function updateLocationActions() {
  $("copyCoordinates").disabled = !S.lastLocation;
  $("followLocation").classList.toggle("active", S.followMap);
  $("followLocation").textContent = S.followMap ? "最新位置を追尾 ON" : "最新位置を追尾 OFF";
}

function drawMap(points) {
  initMap();
  if (!S.map) return;
  if (S.marker) S.marker.remove();
  if (S.route) S.route.remove();
  const valid = (Array.isArray(points) ? points : []).filter(point =>
    Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))
  );
  if (!valid.length) {
    S.lastLocation = null;
    $("locationInfo").textContent = "位置情報はありません。";
    updateLocationActions();
    return;
  }
  const last = valid[valid.length - 1];
  S.lastLocation = last;
  S.marker = L.marker([Number(last.lat), Number(last.lng)]).addTo(S.map);
  if (valid.length > 1) {
    S.route = L.polyline(valid.map(point => [Number(point.lat), Number(point.lng)]), { color: "#2865d6" }).addTo(S.map);
  }
  const ageSeconds = Math.max(0, Math.round((Date.now() - new Date(last.timestamp).getTime()) / 1000));
  $("locationInfo").textContent = "最終取得: " + new Date(last.timestamp).toLocaleString() +
    " / 精度 ±" + (last.accuracy || "?") + "m / " + ageSeconds + "秒前 / " + (last.mode || "取得");
  if (S.followMap) S.map.setView([Number(last.lat), Number(last.lng)], Math.max(S.map.getZoom(), 15));
  updateLocationActions();
}

async function copyCoordinates() {
  if (!S.lastLocation) {
    toast("コピーできる位置情報がありません。");
    return;
  }
  const text = Number(S.lastLocation.lat).toFixed(6) + ", " + Number(S.lastLocation.lng).toFixed(6);
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      throw new Error("Clipboard API unavailable");
    }
    toast("座標をコピーしました: " + text);
  } catch (_) {
    const input = document.createElement("textarea");
    input.value = text;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch (_) {}
    input.remove();
    toast(copied ? "座標をコピーしました: " + text : "座標をコピーできませんでした。");
  }
}

function toggleLocationFollow() {
  S.followMap = !S.followMap;
  if (S.followMap && S.lastLocation && S.map) {
    S.map.setView([Number(S.lastLocation.lat), Number(S.lastLocation.lng)], Math.max(S.map.getZoom(), 15));
  }
  updateLocationActions();
}
async function deleteHistory() {
  const device = S.device;
  if (!device || !confirm("この端末の位置情報履歴をすべて削除します。よろしいですか？")) return;
  const result = await api("delete_locations", {
    controllerToken: device.controllerToken,
    deviceId: device.deviceId,
    all: true
  });
  if (!S.device || S.device.deviceId !== device.deviceId) return;
  S.history = [];
  drawMap([]);
  toast("履歴を " + (result.deleted || 0) + " 件削除しました。");
}


const RESERVATION_KEY="rc_connection_reservation_v1";
function readReservation(){try{return JSON.parse(storageGet(RESERVATION_KEY)||"null");}catch(_){return null;}}
function refreshReservationUi(){
 const r=readReservation();const valid=r&&Number.isFinite(Number(r.when));
 $("reservationStatus").textContent=valid?"予約中："+new Date(Number(r.when)).toLocaleString()+(S.device&&r.deviceId===S.device.deviceId?"":"（別端末の予約）"):"予約なし";
 $("cancelReservation").disabled=!valid;
}
async function reserveConnection(){
 if(!S.device)throw Error("先にAndroid端末をペアリングしてください。");
 const input=$("reserveAt").value;const when=new Date(input).getTime();
 if(!Number.isFinite(when)||when<Date.now()+15000)throw Error("15秒以上先の日時を指定してください。");
 // Request microphone permission during the user gesture; no track is kept while waiting.
 if(!navigator.mediaDevices?.getUserMedia)throw Error("このブラウザーではマイクを利用できません。");
 const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
 stream.getTracks().forEach(track=>track.stop());
 storageSet(RESERVATION_KEY,JSON.stringify({deviceId:S.device.deviceId,when}));
 refreshReservationUi();toast("接続予約を保存しました。予約時刻にこのWeb画面が動作している必要があります。");
}
function cancelConnectionReservation(){storageRemove(RESERVATION_KEY);refreshReservationUi();toast("接続予約を解除しました。");}
function checkConnectionReservation(){
 const r=readReservation();if(!r||!Number.isFinite(Number(r.when))||Date.now()<Number(r.when))return;
 storageRemove(RESERVATION_KEY);refreshReservationUi();
 if(!S.device||S.device.deviceId!==r.deviceId){toast("予約時刻になりましたが、対象Androidが選択されていません。");return;}
 if(S.pc){toast("予約時刻になりましたが、すでに接続中です。");return;}
 toast("予約した接続を開始します。");connect(true);
}

document.addEventListener("DOMContentLoaded", async () => {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(error => console.warn("PWA service worker unavailable", error));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && S.fullscreenFallback) {
      S.fullscreenFallback=false;
      $("videoPane").classList.remove("fullscreen-fallback");
      document.body.classList.remove("fullscreen-open");
      updateFullscreenButton();
      restoreRemotePlayback();
      return;
    }
    if (event.key === "Escape" && window.parent !== window) {
      window.parent.postMessage({ type: "rc-web3-escape" }, "*");
    }
  }, true);

  $("refresh").addEventListener("click", () => { refreshDeviceList(); refreshViewerCapacity(); });
  $("pair").addEventListener("click", () => $("pairDialog").showModal());
  document.querySelectorAll("[data-dialog-close]").forEach(button => {
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      const dialog = button.closest("dialog");
      if (dialog && dialog.open) dialog.close();
    });
  });
  $("unpair").addEventListener("click", () => unpairSelectedDevice());
  $("claim").addEventListener("click", claimDevice);
  $("pairScanStart").addEventListener("click", startPairQrScanner);
  $("pairScanStop").addEventListener("click", stopPairQrScanner);
  $("pairDialog").addEventListener("close", stopPairQrScanner);
  $("pairDialog").addEventListener("cancel",stopPairQrScanner);
  $("connect").addEventListener("click", () => connect(false));
  $("disconnect").addEventListener("click", () => disconnect(true));
  $("ptt").addEventListener("pointerdown", event => {
    if (!S.pc || !S.mic) return;
    event.preventDefault();
    try { $("ptt").setPointerCapture(event.pointerId); } catch (_) {}
    if (S.pttLocked) {
      S.pttLocked = false;
      $("pttLock").textContent = "送話ロック OFF";
      $("pttLock").classList.remove("active");
      ptt(false);
      return;
    }
    ptt(true);
  });
  ["pointerup", "pointerleave", "pointercancel", "lostpointercapture"].forEach(name => {
    $("ptt").addEventListener(name, () => { if (!S.pttLocked) ptt(false); });
  });
  $("pttLock").addEventListener("click", togglePttLock);
  $("remoteMute").addEventListener("click", () => setRemoteAudioMuted(!S.remoteAudioMuted));
  $("keepAwake").addEventListener("click", toggleScreenWakeLock);
  $("fitMode").addEventListener("click", toggleFitMode);
  $("fullscreenExit").addEventListener("click", toggleFullscreen);
  document.addEventListener("keydown", event => {
    if (event.code !== "Space" && event.code !== "Enter") return;
    const target = event.target;
    if (target && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName)) return;
    if (event.repeat || S.pttKeyActive || S.pttLocked) return;
    if (!S.pc || !S.mic) return;
    event.preventDefault();
    S.pttKeyActive = true;
    ptt(true);
  });
  document.addEventListener("keyup", event => {
    if ((event.code === "Space" || event.code === "Enter") && S.pttKeyActive) {
      event.preventDefault();
      S.pttKeyActive = false;
      if (!S.pttLocked) ptt(false);
    }
  });
  window.addEventListener("blur", () => {
    if (S.pttKeyActive) {
      S.pttKeyActive = false;
      if (!S.pttLocked) ptt(false);
    }
  });
    $("saveSettings").addEventListener("click", () => saveSettings().catch(error => toast(error.message)));
  $("locate").addEventListener("click", () => command("location_once")
    .then(() => setTimeout(() => refreshLatestLocation(), 4000))
    .catch(error => toast(error.message)));
  $("history").addEventListener("click", () => loadHistory().catch(error => toast(error.message)));
  $("followLocation").addEventListener("click", toggleLocationFollow);
  $("copyCoordinates").addEventListener("click", () => copyCoordinates().catch(error => toast(error.message)));
  $("deviceInfo").addEventListener("click", () => {
    renderDeviceInfo();
    $("deviceInfoDialog").showModal();
  });
  $("deleteHistory").addEventListener("click", () => deleteHistory().catch(error => toast(error.message)));
  $("videoTab").addEventListener("click", showVideo);
  $("mapTab").addEventListener("click", showMap);
  $("fullscreen").addEventListener("click", toggleFullscreen);
  $("motionEnabled").addEventListener("change", saveMotionSettings);
  $("motionSensitivity").addEventListener("change", saveMotionSettings);
  let networkRecoveryTimer = null;
  const requestNetworkRecovery = (reason) => {
    if (!S.device || !S.autoReconnectEnabled || S.manualDisconnect) return;
    if (networkRecoveryTimer) clearTimeout(networkRecoveryTimer);
    networkRecoveryTimer = setTimeout(() => {
      networkRecoveryTimer = null;
      if (!S.device || !S.autoReconnectEnabled || S.manualDisconnect) return;
      if (navigator.onLine === false) { status("ネットワーク復帰を待機中"); return; }
      status("ネットワーク変更を確認・再接続中");
      scheduleReconnect(S.pc || null, true, 1200);
    }, 1200);
  };
  window.addEventListener("online",()=>{
    if(S.device){
      flushMotionEvents(S.device).catch(error=>console.warn("Motion retry after network recovery failed",error));
      requestNetworkRecovery("online");
    }
  });
  window.addEventListener("offline",()=>{if(S.pc)status("ネットワーク復帰を待機中");});
  if (navigator.connection && typeof navigator.connection.addEventListener === "function") {
    navigator.connection.addEventListener("change", () => requestNetworkRecovery("connection-change"));
  }
  if (!S.motion.retryTimer) {
    S.motion.retryTimer = setInterval(() => {
      if (navigator.onLine && S.device) {
        flushMotionEvents(S.device).catch(error => console.warn("Scheduled motion retry failed", error));
      }
    }, 30000);
  }
  $("motionHistory").addEventListener("click", () => loadMotionHistory().catch(error => toast(error.message)));
  $("motionExport").addEventListener("click", () => exportMotionCsv().catch(error => toast(error.message)));
  $("motionClear").addEventListener("click", () => clearMotionHistory().catch(error => toast(error.message)));
  $("zoom").addEventListener("input", applyViewerZoom);
  $("zoomReset").addEventListener("click", () => { $("zoom").value = "100"; S.zoomPanX = 0; S.zoomPanY = 0; applyViewerZoom(); });
  $("videoPane").addEventListener("pointerdown", beginViewerPan);
  $("videoPane").addEventListener("pointermove", moveViewerPan);
  ["pointerup", "pointercancel", "lostpointercapture"].forEach(type => $("videoPane").addEventListener(type, endViewerPan));
  window.addEventListener("resize", applyViewerZoom);
  $("remoteVideo").addEventListener("playing", startMotionDetection);
  $("remoteVideo").addEventListener("pause", () => {
    if (S.pc && S.remoteVideoStream && $("remoteVideo").readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      // Full-screen transitions can briefly pause the element without ending RTP.
      setTimeout(() => restoreRemotePlayback(), 180);
    } else {
      stopMotionDetection("映像一時停止中");
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopMotionDetection("画面がバックグラウンドです。復帰後に再開します。");
      stopRewindCapture();
      if (S.youtube.player && S.youtube.playerState === 1) {
        try { S.youtube.player.pauseVideo(); } catch (_) {}
      }
      if (S.youtubeAudio.sending) stopYouTubeAudioSend(true).catch(error => console.warn("Background audio route cleanup failed", error));
      // Never leave the local microphone sending while the controller is hidden.
      if (S.pttActive) {
        S.pttLocked = false;
        $("pttLock").textContent = "送話ロック OFF";
        $("pttLock").classList.remove("active");
        ptt(false);
      }
    } else {
      if (S.motion.enabled) startMotionDetection();
      if (S.pc && S.pc.connectionState !== "connected") requestNetworkRecovery("visibility");
    }
  });
  $("bookmarkletOpen").addEventListener("click", openBookmarkletDialog);
  $("copyBookmarklet").addEventListener("click", copyBookmarkletCode);
  const restoreAfterViewportChange = () => {
    setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
      restoreRemotePlayback();
      const rewindTrack = S.remoteVideoStream?.getVideoTracks().find(track => track.readyState === "live");
      if (S.pc && rewindTrack) startRewindCapture(rewindTrack);
    }, 180);
  };
  document.addEventListener("fullscreenchange",()=>{updateFullscreenButton();restoreAfterViewportChange();});
  document.addEventListener("webkitfullscreenchange",()=>{updateFullscreenButton();restoreAfterViewportChange();});
  $("remoteVideo").addEventListener("webkitbeginfullscreen",()=>{updateFullscreenButton();restoreAfterViewportChange();});
  $("remoteVideo").addEventListener("webkitendfullscreen",()=>{updateFullscreenButton();restoreAfterViewportChange();});
  window.addEventListener("pageshow", restoreAfterViewportChange);
  window.addEventListener("resize", () => {
    if (S.pc) restoreAfterViewportChange();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopMotionDetection("画面がバックグラウンドです。復帰後に再開します。");
      if (S.wakeLock) {
        S.wakeLock.release().catch(() => {});
        S.wakeLock = null;
      }
    } else {
      restoreRemotePlayback();
      const rewindTrack = S.remoteVideoStream?.getVideoTracks().find(track => track.readyState === "live");
      if (S.pc && rewindTrack) startRewindCapture(rewindTrack);
      if (S.motion.enabled) startMotionDetection();
      if (S.keepAwakeWanted && S.pc && S.pc.connectionState === "connected") {
        enableScreenWakeLock().catch(() => {});
      }
      if (S.pc) startVideoWatchdog(S.pc);
    }
  });
  $("fps").addEventListener("change", () => { resetAdaptiveQuality(); saveSettings().catch(error => toast(error.message)); });
  let speakerVolumeSendTimer = null;
  $("androidSpeakerVolume").addEventListener("input", event => {
    updateSliderLabels();
    if (speakerVolumeSendTimer) clearTimeout(speakerVolumeSendTimer);
    const percent = Number(event.target.value);
    if (S.control?.readyState === "open") {
      speakerVolumeSendTimer = setTimeout(() => {
        speakerVolumeSendTimer = null;
        sendDataChannelCommand("volume", { percent }).catch(error => console.warn("Live Android speaker volume update failed", error));
      }, 90);
    }
  });
  $("androidSpeakerVolume").addEventListener("change", () => {
    if (speakerVolumeSendTimer) clearTimeout(speakerVolumeSendTimer);
    speakerVolumeSendTimer = null;
    saveSettings().catch(error => toast(error.message));
  });
  $("receiveVolume").addEventListener("input", event => setReceiveVolume(event.target.value, true));
  // Microphone mode is stored locally and sent by DataChannel when connected.
  $("diagnostics").addEventListener("click",()=>command("diagnostics").then(data=>{
    if(data && typeof data === "object"){
      S.deviceDiagnostics = data;
      $("diagnosticOutput").textContent = JSON.stringify(data,null,2);
      if ($("deviceInfoDialog").open) renderDeviceInfo();
    }
  }).catch(e=>toast(e.message)));
  $("torch").addEventListener("click",()=>{
    const wanted=!S.torchEnabled;$("torch").disabled=true;
    command("torch",{enabled:wanted}).then(()=>{S.torchEnabled=wanted;})
      .catch(error=>{toast("ライトを変更できません: "+error.message);$("flashState").textContent="ライトエラー: "+error.message;})
      .finally(()=>{$("torch").disabled=!S.flashAvailable||S.control?.readyState!=="open";});
  });
  $("youtubeSearch").addEventListener("click", () => {
    const query = $("youtubeQuery").value.trim();
    const url = query
      ? "https://www.youtube.com/results?search_query=" + encodeURIComponent(query)
      : "https://www.youtube.com/";
    window.open(url, "_blank", "noopener,noreferrer");
    updateYouTubeUi("YouTubeで動画を選び、共有リンクをコピーしてこのPWAへ戻ってください。");
  });
  $("youtubePaste").addEventListener("click", async () => {
    if (!navigator.clipboard?.readText) {
      toast("共有URL欄を長押しして「ペースト」を選んでください。");
      $("youtubeUrl").focus();
      return;
    }
    try {
      $("youtubeUrl").value = (await navigator.clipboard.readText()).trim();
      toast("共有URLを貼り付けました。読み込みボタンを押してください。");
    } catch (error) {
      toast("クリップボードを読めません。共有URL欄を長押ししてペーストしてください。");
      $("youtubeUrl").focus();
    }
  });
  $("youtubeLoad").addEventListener("click", async () => {
    $("youtubeLoad").disabled = true;
    try { await loadYouTubeSelection(); }
    catch (error) { updateYouTubeUi(error.message || "YouTube動画を読み込めませんでした。"); toast($("youtubeStatus").textContent); }
    finally { $("youtubeLoad").disabled = false; }
  });
  $("youtubePlay").addEventListener("click", () => {
    if (!S.youtube.ready || !S.youtube.player) return;
    try {
      if (S.youtube.playerState === 1) S.youtube.player.pauseVideo();
      else S.youtube.player.playVideo();
    } catch (error) { updateYouTubeUi("YouTube再生を操作できません: " + error.message); }
  });
  $("youtubeStop").addEventListener("click", () => {
    if (!S.youtube.ready || !S.youtube.player) return;
    try { S.youtube.player.pauseVideo(); S.youtube.player.seekTo(0, true); }
    catch (error) { updateYouTubeUi("YouTube停止に失敗しました: " + error.message); }
  });
  $("youtubeSendAudio").addEventListener("click", async () => {
    const button = $("youtubeSendAudio");
    button.disabled = true;
    try { await setYouTubeAudioSend(!S.youtubeAudio.sending); }
    catch (error) { updateYouTubeUi(error.message || "Androidへの音声送信に失敗しました。"); toast($("youtubeStatus").textContent); }
    finally { updateYouTubeUi(); }
  });
  $("rewind10").addEventListener("click", () => selectRewindOffset(10));
  $("rewind30").addEventListener("click", () => selectRewindOffset(30));
  $("rewind60").addEventListener("click", () => selectRewindOffset(60));
  $("rewindLatest").addEventListener("click", () => {
    const bounds = rewindTimelineBounds();
    if (!bounds) return;
    showRewindAt(bounds.latest, false);
    S.rewind.followLatest = true;
    updateRewindUi();
  });
  $("rewindSeek").addEventListener("input", event => {
    S.rewind.seeking = true;
    const bounds = rewindTimelineBounds();
    if (!bounds) return;
    S.rewind.followLatest = false;
    S.rewind.selectedAt = bounds.oldest + Number(event.target.value || 0) * 1000;
    $("rewindTime").textContent = new Date(S.rewind.selectedAt).toLocaleTimeString() + " / 選択中";
  });
  $("rewindSeek").addEventListener("change", () => {
    S.rewind.seeking = false;
    if (S.rewind.selectedAt) showRewindAt(S.rewind.selectedAt, false);
  });
  $("rewindVideo").addEventListener("timeupdate", updateRewindPlaybackPosition);
  $("rewindVideo").addEventListener("ended", () => {
    const index = S.rewind.segments.findIndex(item => item.id === S.rewind.currentSegmentId);
    const next = S.rewind.segments[index + 1];
    if (next) showRewindAt(next.startedAt, true);
  });
  $("reserveConnection").addEventListener("click",()=>reserveConnection().catch(e=>toast(e.message)));
  $("cancelReservation").addEventListener("click",cancelConnectionReservation);
  $("micMode").addEventListener("change",()=>saveSettings().catch(error=>toast(error.message)));
  $("nightMode").addEventListener("change",()=>{applyNightViewFilter();storageSet(nightViewStorageKey(),String($("nightMode").checked));});
  updateSliderLabels();
  applyViewerZoom();
  applyNightViewFilter();
  loadMotionSettings();
  updateSliderLabels();
  $("pttLock").disabled = true;
  $("remoteMute").disabled = true;
  $("keepAwake").disabled = true;
  $("sessionDuration").textContent = "未接続";
  updateFullscreenButton();
  const storedVolume = storageGet("rc_receive_volume_v1");
  setReceiveVolume(storedVolume === null ? 70 : Number(storedVolume), false);
  $("remoteVideo").style.objectFit = "contain";
  $("camera").addEventListener("change", event => {
    const option=event.target.selectedOptions && event.target.selectedOptions[0];
    command("camera", { cameraId: event.target.value, facing: option?.dataset.facing || event.target.value }).catch(error => toast(error.message));
  });
  $("quality").addEventListener("change", () => { resetAdaptiveQuality(); saveSettings().catch(error => toast(error.message)); });
  $("dataMode").addEventListener("change", () => {
    resetAdaptiveQuality(); updateDataModeHelp(); saveSettings().catch(error => toast(error.message));
  });
  try {
    await loadConfig();
    consumePairQrFragment();
    S.devices = readDevices();
    renderDevices();
    try {
      const health = await api("health");
      S.apiVersion = String(health.version || "unknown");
      if (S.cfg.apiVersion && S.apiVersion !== String(S.cfg.apiVersion)) {
        toast("GAS APIバージョン不一致：設定上のAPI v" + S.cfg.apiVersion + " / 実際のAPI v" + S.apiVersion + "。GASの対応版を確認してください。");
      }
      if (!health.databaseReady) {
        $("pair").disabled = true;
        setControlsEnabled(false);
        status("GAS接続済み・DB未設定");
        toast(health.message || "GASのsetupDatabase()を実行し、最新バージョンをデプロイしてください。");
      } else {
        $("pair").disabled = false;
        refreshDeviceList();
        if (S.device) refreshViewerCapacity().catch(() => {});
        window.setInterval(() => { if (S.device) refreshViewerCapacity().catch(() => {}); }, 30000);
        status(S.device ? "ペアリング済み" : "GAS接続済み・端末未登録", true);
        handleQuickLaunch();
      }
    } catch (healthError) {
      $("pair").disabled = true;
      setControlsEnabled(false);
      status("GAS応答なし");
      toast("GASへのPOST応答を確認できません: " + (healthError && healthError.message ? healthError.message : "不明な通信エラー") + "。Code.gsの更新・再デプロイも確認してください。");
      console.error("GAS health check failed", healthError);
    }
  } catch (error) {
    $("pair").disabled = true;
    setControlsEnabled(false);
    toast(error.message);
    status("設定エラー");
  }
});
