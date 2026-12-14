import { Client, handle_file } from "https://cdn.jsdelivr.net/npm/@gradio/client/dist/index.min.js";

const SPACE_ID = "Qwen/Qwen3-TTS";
const SPACE_ORIGIN = "https://qwen-qwen3-tts.hf.space";
const DB_NAME = "voice-clone-studio";
const DB_VERSION = 1;

const $ = (id) => document.getElementById(id);
const ui = {
  name: $("voiceName"), record: $("recordBtn"), stop: $("stopBtn"),
  import: $("importBtn"), file: $("audioFile"), pending: $("pendingInfo"),
  preview: $("samplePreview"), transcript: $("referenceText"),
  consentSave: $("consentSave"), save: $("saveVoiceBtn"), voices: $("voiceList"),
  selected: $("selectedVoice"), text: $("targetText"), count: $("charCount"),
  rate: $("playRate"), rateLabel: $("rateLabel"), consentUpload: $("consentUpload"),
  generate: $("generateBtn"), output: $("outputAudio"), empty: $("outputEmpty"),
  download: $("downloadBtn"), openOfficial: $("openOfficialBtn"), status: $("status")
};

let database;
let voiceProfiles = [];
let selectedProfile = null;
let pendingAudio = null;
let recorder = null;
let recorderStream = null;
let recordingTimer = null;
let outputBlob = null;
let outputUrl = null;

function setStatus(message, kind = "") {
  ui.status.textContent = message;
  ui.status.className = "status" + (kind ? " " + kind : "");
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("voices")) db.createObjectStore("voices", { keyPath: "id" });
      if (!db.objectStoreNames.contains("outputs")) db.createObjectStore("outputs", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("端末内ストレージを開けません。"));
  });
}

function storeRequest(storeName, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const request = action(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("端末内保存に失敗しました。"));
    tx.onabort = () => reject(tx.error || new Error("保存処理が中断されました。"));
  });
}

async function refreshVoices() {
  voiceProfiles = await storeRequest("voices", "readonly", store => store.getAll());
  voiceProfiles.sort((a, b) => b.createdAt - a.createdAt);
  ui.voices.replaceChildren();
  if (!voiceProfiles.length) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = "保存したボイスはまだありません。";
    ui.voices.append(empty);
  }
  for (const profile of voiceProfiles) {
    const row = document.createElement("div");
    row.className = "voice-item";
    const name = document.createElement("span");
    name.className = "voice-name";
    name.textContent = profile.name;
    const choose = document.createElement("button");
    choose.className = "soft";
    choose.textContent = selectedProfile?.id === profile.id ? "選択中" : "使う";
    choose.addEventListener("click", () => selectVoice(profile));
    const remove = document.createElement("button");
    remove.className = "danger";
    remove.textContent = "削除";
    remove.addEventListener("click", async () => {
      if (!confirm("「" + profile.name + "」を端末から削除しますか？")) return;
      await storeRequest("voices", "readwrite", store => store.delete(profile.id));
      if (selectedProfile?.id === profile.id) {
        selectedProfile = null;
        ui.selected.textContent = "使用するボイスを選択してください。";
        updateGenerateState();
      }
      await refreshVoices();
      setStatus("ボイスを削除しました。", "ok");
    });
    row.append(name, choose, remove);
    ui.voices.append(row);
  }
}

function selectVoice(profile) {
  selectedProfile = profile;
  ui.selected.textContent = "選択中：" + profile.name + "（文字起こし " + profile.transcript.length + "文字）";
  refreshVoices();
  updateGenerateState();
}

function updateGenerateState() {
  ui.generate.disabled = !(selectedProfile && ui.text.value.trim() && ui.consentUpload.checked);
}

function showPendingAudio(blob, filename) {
  pendingAudio = blob;
  const url = URL.createObjectURL(blob);
  if (ui.preview.dataset.url) URL.revokeObjectURL(ui.preview.dataset.url);
  ui.preview.dataset.url = url;
  ui.preview.src = url;
  ui.preview.classList.remove("hidden");
  ui.pending.textContent = filename + " を読み込みました。再生して音声を確認してください。";
  ui.save.disabled = false;
}

async function validateAudioDuration(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const duration = await new Promise((resolve, reject) => {
      const audio = new Audio();
      audio.preload = "metadata";
      audio.onloadedmetadata = () => resolve(audio.duration);
      audio.onerror = () => reject(new Error("音声ファイルを読み取れません。WAV・MP3・M4Aなどの形式を確認してください。"));
      audio.src = url;
    });
    if (!Number.isFinite(duration) || duration < 3 || duration > 30) {
      throw new Error("声サンプルは3〜30秒にしてください。現在：" + (Number.isFinite(duration) ? duration.toFixed(1) + "秒" : "時間を取得できません"));
    }
    return duration;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function importAudio(file) {
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) throw new Error("音声ファイルは25MB以下にしてください。");
  const duration = await validateAudioDuration(file);
  showPendingAudio(file, file.name + "（" + duration.toFixed(1) + "秒）");
  setStatus("音声を読み込みました。内容を文字起こしして保存してください。", "ok");
}

async function startRecording() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    throw new Error("このブラウザでは録音できません。SafariまたはChromeの最新版を使用してください。");
  }
  recorderStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  });
  const candidates = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  const mimeType = candidates.find(type => MediaRecorder.isTypeSupported(type));
  const chunks = [];
  recorder = new MediaRecorder(recorderStream, mimeType ? { mimeType } : undefined);
  recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
  recorder.onerror = event => setStatus("録音エラー：" + (event.error?.message || "不明なエラー"), "error");
  recorder.onstop = async () => {
    clearTimeout(recordingTimer);
    recorderStream?.getTracks().forEach(track => track.stop());
    recorderStream = null;
    const blob = new Blob(chunks, { type: recorder?.mimeType || "audio/webm" });
    try {
      await validateAudioDuration(blob);
      showPendingAudio(blob, "録音音声");
      ui.pending.textContent = "録音が完了しました。再生して確認し、声の名前と文字起こしを入力してください。";
      setStatus("録音が完了しました。", "ok");
    } catch (error) {
      pendingAudio = null;
      ui.save.disabled = true;
      setStatus(error.message, "error");
    }
    ui.record.disabled = false;
    ui.stop.disabled = true;
    ui.record.textContent = "🎙️ 録音開始";
  };
  recorder.start(250);
  ui.record.disabled = true;
  ui.stop.disabled = false;
  ui.record.textContent = "録音中…";
  setStatus("録音中です。静かな場所で自然に話してください（最大30秒）。");
  recordingTimer = setTimeout(() => {
    if (recorder?.state === "recording") recorder.stop();
  }, 30000);
}

async function saveVoice() {
  if (!pendingAudio) throw new Error("先に音声を録音または選択してください。");
  const name = ui.name.value.trim();
  const transcript = ui.transcript.value.trim();
  if (!name || !transcript) throw new Error("声の名前と録音内容の文字起こしを入力してください。");
  if (!ui.consentSave.checked) throw new Error("本人の許可確認にチェックしてください。");
  await validateAudioDuration(pendingAudio);
  const profile = {
    id: crypto.randomUUID(),
    name,
    transcript,
    audio: pendingAudio,
    createdAt: Date.now()
  };
  await storeRequest("voices", "readwrite", store => store.put(profile));
  selectedProfile = profile;
  ui.name.value = "";
  ui.transcript.value = "";
  ui.consentSave.checked = false;
  pendingAudio = null;
  ui.preview.pause();
  ui.preview.removeAttribute("src");
  ui.preview.classList.add("hidden");
  ui.pending.textContent = "録音または音声ファイルを選択してください。目安は8〜12秒、対応範囲は3〜30秒です。";
  ui.save.disabled = true;
  await refreshVoices();
  ui.selected.textContent = "選択中：" + profile.name + "（この端末に保存済み）";
  updateGenerateState();
  setStatus("「" + profile.name + "」をこの端末に保存しました。", "ok");
}

function wavFromFloat(samples, sampleRate) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, Number(samples[i]) || 0));
    pcm[i] = v < 0 ? v * 32768 : v * 32767;
  }
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const write = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  write(0, "RIFF"); view.setUint32(4, 36 + pcm.length * 2, true); write(8, "WAVE");
  write(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, "data"); view.setUint32(40, pcm.length * 2, true);
  new Uint8Array(buffer, 44).set(new Uint8Array(pcm.buffer));
  return new Blob([buffer], { type: "audio/wav" });
}

async function resultToBlob(value) {
  if (value instanceof Blob) return value;
  if (value && typeof value === "object" && typeof value.url === "string") {
    const response = await fetch(new URL(value.url, SPACE_ORIGIN));
    if (!response.ok) throw new Error("生成音声をダウンロードできません（HTTP " + response.status + "）。");
    return await response.blob();
  }
  if (value && typeof value === "object" && typeof value.path === "string") {
    const url = SPACE_ORIGIN + "/gradio_api/file=" + encodeURIComponent(value.path);
    const response = await fetch(url);
    if (!response.ok) throw new Error("生成音声ファイルを取得できません（HTTP " + response.status + "）。");
    return await response.blob();
  }
  if (Array.isArray(value) && value.length === 2 && Number.isFinite(Number(value[0]))) {
    const samples = value[1]?.data || value[1];
    if (ArrayBuffer.isView(samples) || Array.isArray(samples)) return wavFromFloat(samples, Number(value[0]));
  }
  if (value?.data && (ArrayBuffer.isView(value.data) || Array.isArray(value.data))) {
    return wavFromFloat(value.data, Number(value.sample_rate || value.sampling_rate || 24000));
  }
  throw new Error("生成結果の音声形式を認識できませんでした。公式デモから再試行してください。");
}

async function generateSpeech() {
  if (!selectedProfile) throw new Error("使用するボイスを選んでください。");
  const target = ui.text.value.trim();
  if (!target) throw new Error("読み上げる文章を入力してください。");
  if (target.length > 500) throw new Error("文章は500文字以内にしてください。");
  if (!ui.consentUpload.checked) throw new Error("音声送信への同意を確認してください。");
  const approved = confirm("声サンプルと読み上げ文章をQwen公式の公開デモへ送信します。公開デモ側の一時保存・処理条件は提供元の管理下です。本人の許可がある声だけを送信します。続けますか？");
  if (!approved) return;

  ui.generate.disabled = true;
  ui.generate.innerHTML = '<span class="loader"></span>生成中…';
  setStatus("公式デモへ接続しています。共有GPUの順番待ちが発生する場合があります。");
  try {
    const client = await Client.connect(SPACE_ID);
    setStatus("声サンプルを送信して、日本語音声を生成しています。文章が長い場合は時間がかかります。");
    const referenceFile = new File(
      [selectedProfile.audio],
      "voice-reference." + (selectedProfile.audio.type.includes("mp4") ? "m4a" : selectedProfile.audio.type.includes("webm") ? "webm" : "wav"),
      { type: selectedProfile.audio.type || "audio/wav" }
    );
    const uploadedReference = await handle_file(referenceFile);
    const result = await client.predict("/generate_voice_clone", [
      uploadedReference,
      selectedProfile.transcript,
      target,
      "Japanese",
      false,
      "1.7B"
    ]);
    const blob = await resultToBlob(result.data?.[0]);
    if (!blob || blob.size < 44) throw new Error("生成された音声データが空です。");
    outputBlob = blob.type === "audio/wav" ? blob : new Blob([blob], { type: blob.type || "audio/wav" });
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = URL.createObjectURL(outputBlob);
    ui.output.src = outputUrl;
    ui.output.playbackRate = Number(ui.rate.value);
    ui.output.classList.remove("hidden");
    ui.empty.classList.add("hidden");
    ui.download.disabled = false;

    const item = {
      id: crypto.randomUUID(),
      name: selectedProfile.name + " - " + new Date().toLocaleString("ja-JP"),
      text: target,
      audio: outputBlob,
      createdAt: Date.now()
    };
    await storeRequest("outputs", "readwrite", store => store.put(item));
    setStatus("生成が完了しました。再生して確認し、「WAVを保存」から端末へ保存できます。", "ok");
  } finally {
    ui.generate.innerHTML = "✨ AI音声を生成";
    updateGenerateState();
  }
}

async function downloadOutput() {
  if (!outputBlob) return;
  const url = URL.createObjectURL(outputBlob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "voice-clone-" + new Date().toISOString().replace(/[:.]/g, "-") + ".wav";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

ui.record.addEventListener("click", () => startRecording().catch(error => setStatus(error.message || String(error), "error")));
ui.stop.addEventListener("click", () => { if (recorder?.state === "recording") recorder.stop(); });
ui.import.addEventListener("click", () => ui.file.click());
ui.file.addEventListener("change", () => importAudio(ui.file.files?.[0]).catch(error => setStatus(error.message || String(error), "error")));
ui.save.addEventListener("click", () => saveVoice().catch(error => setStatus(error.message || String(error), "error")));
ui.generate.addEventListener("click", () => generateSpeech().catch(error => setStatus(error.message || String(error), "error")));
ui.download.addEventListener("click", () => downloadOutput().catch(error => setStatus(error.message || String(error), "error")));
ui.text.addEventListener("input", () => {
  ui.count.textContent = ui.text.value.length + " / 500";
  updateGenerateState();
});
ui.consentUpload.addEventListener("change", updateGenerateState);
ui.rate.addEventListener("input", () => {
  ui.rateLabel.textContent = Number(ui.rate.value).toFixed(2) + "x";
  ui.output.playbackRate = Number(ui.rate.value);
});
ui.openOfficial.addEventListener("click", () => window.open("https://huggingface.co/spaces/Qwen/Qwen3-TTS", "_blank", "noopener"));

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

(async function boot() {
  try {
    database = await openDatabase();
    await refreshVoices();
    setStatus("準備完了。声を保存して、好きな日本語の文章を生成できます。", "ok");
  } catch (error) {
    setStatus("端末内保存を初期化できません：" + (error.message || String(error)), "error");
  }
})();
