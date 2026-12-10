(function (root) {
  "use strict";

  const DB_NAME = "remote-camera-web3-history-v1";
  const STORE_NAME = "segments";
  const DB_VERSION = 1;
  const WINDOW_MS = 60 * 60 * 1000;
  // Longer standalone clips mean far fewer decoder reloads; the Web viewer preloads the next clip.
  const SEGMENT_MS = 60000;
  const MAX_BYTES = 300 * 1024 * 1024;
  const MIN_BUDGET_BYTES = 12 * 1024 * 1024;
  let databasePromise = null;

  function openDatabase() {
    if (!root.indexedDB) return Promise.reject(new Error("このブラウザーではローカル履歴保存を利用できません。"));
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
      const request = root.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
          store.createIndex("deviceId", "deviceId", { unique: false });
          store.createIndex("startMs", "startMs", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("履歴データベースを開けませんでした。"));
      request.onblocked = () => reject(new Error("履歴データベースが別のタブで更新中です。ほかのタブを閉じてください。"));
    }).catch(error => {
      databasePromise = null;
      throw error;
    });
    return databasePromise;
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("履歴データベースへの保存に失敗しました。"));
      transaction.onabort = () => reject(transaction.error || new Error("履歴データベースへの保存が中断されました。"));
    });
  }

  async function list(deviceId) {
    if (!deviceId) return [];
    const db = await openDatabase();
    const tx = db.transaction(STORE_NAME, "readonly");
    const done = transactionDone(tx);
    const request = tx.objectStore(STORE_NAME).index("deviceId").getAll(root.IDBKeyRange.only(String(deviceId)));
    const rows = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error("録画履歴を読み込めませんでした。"));
    });
    await done;
    const cutoff = Date.now() - WINDOW_MS;
    const fresh = rows.filter(row => row && row.blob instanceof Blob && Number(row.endMs) >= cutoff);
    const staleIds = rows.filter(row => !row || !(row.blob instanceof Blob) || Number(row.endMs) < cutoff)
      .map(row => row && row.id).filter(Boolean);
    if (staleIds.length) {
      const cleanup = db.transaction(STORE_NAME, "readwrite");
      const cleanupDone = transactionDone(cleanup);
      const store = cleanup.objectStore(STORE_NAME);
      for (const id of staleIds) store.delete(id);
      await cleanupDone;
    }
    return fresh.sort((a, b) => Number(a.startMs) - Number(b.startMs));
  }

  async function clear(deviceId) {
    if (!deviceId) return;
    const db = await openDatabase();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.index("deviceId").openCursor(root.IDBKeyRange.only(String(deviceId)));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      cursor.delete();
      cursor.continue();
    };
    await transactionDone(tx);
  }

  async function estimateBudget() {
    try {
      const estimate = await root.navigator?.storage?.estimate?.();
      const quota = Number(estimate && estimate.quota);
      const usage = Number(estimate && estimate.usage);
      if (Number.isFinite(quota) && quota > 0 && Number.isFinite(usage)) {
        const available = Math.max(0, quota - usage);
        const budget = Math.min(MAX_BYTES, Math.floor(available * 0.65));
        if (budget < MIN_BUDGET_BYTES) {
          throw new Error("ブラウザーの空き保存容量が少ないため、1時間バッファを開始できません。");
        }
        return budget;
      }
    } catch (error) {
      if (error && /空き保存容量/.test(error.message || "")) throw error;
    }
    return MAX_BYTES;
  }

  async function storeSegment(record, maxBytes) {
    if (!record.blob || record.blob.size <= 0) return list(record.deviceId);
    if (record.blob.size > maxBytes) {
      throw new Error("録画1区間のサイズがブラウザーの保存上限を超えました。画質を下げてください。");
    }

    const rows = await list(record.deviceId);
    const cutoff = Date.now() - WINDOW_MS;
    const keep = rows.filter(row => Number(row.endMs) >= cutoff);
    const removeIds = new Set(rows.filter(row => Number(row.endMs) < cutoff).map(row => row.id));
    let totalBytes = keep.reduce((sum, row) => sum + (Number(row.sizeBytes) || row.blob.size || 0), 0);

    while (totalBytes + record.blob.size > maxBytes && keep.length) {
      const oldest = keep.shift();
      totalBytes -= Number(oldest.sizeBytes) || oldest.blob.size || 0;
      removeIds.add(oldest.id);
    }
    if (totalBytes + record.blob.size > maxBytes) {
      throw new Error("録画履歴の保存容量が上限に達しました。古い履歴を削除してください。");
    }

    const db = await openDatabase();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    for (const id of removeIds) store.delete(id);
    store.put(record);
    await transactionDone(tx);
    return list(record.deviceId);
  }

  function chooseMimeType() {
    if (!root.MediaRecorder || typeof root.MediaRecorder.isTypeSupported !== "function") return "";
    const candidates = [
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4",
      "video/webm;codecs=vp8,opus",
      "video/webm"
    ];
    return candidates.find(type => root.MediaRecorder.isTypeSupported(type)) || "";
  }

  class RollingHistoryBuffer {
    constructor(options) {
      const opts = options || {};
      this.deviceId = String(opts.deviceId || "");
      this.onUpdate = typeof opts.onUpdate === "function" ? opts.onUpdate : function () {};
      this.onError = typeof opts.onError === "function" ? opts.onError : function () {};
      this.active = false;
      this.paused = false;
      this.stream = null;
      this.recorder = null;
      this.stopTimer = null;
      this.mimeType = "";
      this.segmentStartMs = 0;
      this.chunks = [];
      this.maxBytes = MAX_BYTES;
      this.pendingSaves = new Set();
    }

    async start(stream) {
      if (this.active) return list(this.deviceId);
      if (!this.deviceId) throw new Error("履歴の保存先端末が選択されていません。");
      if (!root.MediaRecorder || !root.MediaStream) {
        throw new Error("このブラウザーは映像履歴の録画に対応していません。");
      }
      if (!stream || !stream.getVideoTracks || !stream.getVideoTracks().some(track => track.readyState === "live" && !track.muted)) {
        throw new Error("録画できる映像がありません。AndroidカメラをONにしてください。");
      }

      await openDatabase();
      this.maxBytes = await estimateBudget();
      try {
        if (root.navigator?.storage?.persist) await root.navigator.storage.persist();
      } catch (_) {}

      const tracks = stream.getTracks().filter(track => track.readyState === "live");
      this.stream = new root.MediaStream(tracks);
      this.mimeType = chooseMimeType();
      this.active = true;
      this.paused = false;
      this.beginSegment();
      return list(this.deviceId);
    }

    beginSegment() {
      if (!this.active || this.paused || !this.stream) return;
      this.segmentStartMs = Date.now();
      this.chunks = [];
      let recorder;
      try {
        const options = {
          videoBitsPerSecond: 500000,
          audioBitsPerSecond: 48000
        };
        if (this.mimeType) options.mimeType = this.mimeType;
        recorder = new root.MediaRecorder(this.stream, options);
      } catch (error) {
        this.active = false;
        this.onError(error);
        return;
      }
      this.recorder = recorder;
      const startMs = this.segmentStartMs;
      const chunks = this.chunks;

      recorder.ondataavailable = event => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = event => {
        const error = event && event.error ? event.error : new Error("履歴録画中にエラーが発生しました。");
        this.active = false;
        this.onError(error);
      };
      recorder.onstop = () => {
        if (this.stopTimer) clearTimeout(this.stopTimer);
        this.stopTimer = null;
        if (this.recorder === recorder) this.recorder = null;
        const endMs = Math.max(startMs + 1, Date.now());
        const mime = recorder.mimeType || this.mimeType || (chunks[0] && chunks[0].type) || "video/webm";
        const blob = new Blob(chunks, { type: mime });
        if (this.active && !this.paused) this.beginSegment();
        if (!blob.size) return;
        const record = {
          id: this.deviceId + ":" + String(startMs),
          deviceId: this.deviceId,
          startMs: startMs,
          endMs: endMs,
          mimeType: mime,
          sizeBytes: blob.size,
          blob: blob
        };
        const task = storeSegment(record, this.maxBytes)
          .then(rows => this.onUpdate(rows))
          .catch(error => {
            this.active = false;
            if (this.recorder && this.recorder.state !== "inactive") {
              try { this.recorder.stop(); } catch (_) {}
            }
            this.onError(error);
          })
          .finally(() => this.pendingSaves.delete(task));
        this.pendingSaves.add(task);
      };

      try {
        recorder.start(1000);
        this.stopTimer = setTimeout(() => {
          if (recorder.state === "recording") {
            try { recorder.stop(); } catch (error) { this.onError(error); }
          }
        }, SEGMENT_MS);
      } catch (error) {
        this.active = false;
        this.onError(error);
      }
    }

    async pause() {
      if (!this.active || this.paused) return list(this.deviceId);
      this.paused = true;
      if (this.stopTimer) clearTimeout(this.stopTimer);
      this.stopTimer = null;
      const recorder = this.recorder;
      if (recorder && recorder.state !== "inactive") {
        await new Promise(resolve => {
          recorder.addEventListener("stop", resolve, { once: true });
          try { recorder.stop(); } catch (_) { resolve(); }
        });
      }
      await Promise.allSettled([...this.pendingSaves]);
      return list(this.deviceId);
    }

    resume() {
      if (!this.active || !this.paused) return false;
      const videoTracks = this.stream && this.stream.getVideoTracks ? this.stream.getVideoTracks() : [];
      if (!videoTracks.some(track => track.readyState === "live" && !track.muted)) return false;
      this.paused = false;
      this.beginSegment();
      return true;
    }

    async stop() {
      this.active = false;
      this.paused = false;
      if (this.stopTimer) clearTimeout(this.stopTimer);
      this.stopTimer = null;
      const recorder = this.recorder;
      if (recorder && recorder.state !== "inactive") {
        await new Promise(resolve => {
          recorder.addEventListener("stop", resolve, { once: true });
          try { recorder.stop(); } catch (_) { resolve(); }
        });
      }
      await Promise.allSettled([...this.pendingSaves]);
      this.recorder = null;
      this.stream = null;
      const rows = await list(this.deviceId);
      this.onUpdate(rows);
      return rows;
    }

    async list() {
      return list(this.deviceId);
    }
  }

  root.RemoteCameraHistoryBuffer = {
    create: options => new RollingHistoryBuffer(options),
    list: list,
    clear: clear,
    windowMs: WINDOW_MS,
    segmentMs: SEGMENT_MS
  };
})(window);
