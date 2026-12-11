package jp.a09848281.remotecamera

import android.content.Context
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.AudioManager
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Surface
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.channels.Channel
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.*
import org.webrtc.audio.AudioDeviceModule
import org.webrtc.audio.JavaAudioDeviceModule
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.nio.ByteBuffer
import kotlin.math.atan
import kotlin.math.abs

class RtcEngine(
    private val context: Context,
    private val api: ApiClient,
    private val deviceId: String,
    private val secret: String,
    private val scope: CoroutineScope,
    private val onState: (String) -> Unit,
    private val onDataChannelMessage: (String, String) -> Unit,
    private val onConnectionState: (String, String) -> Unit,
    private val microphoneMode: String = "ambient",
    private val onSignal: (String, String, JSONObject) -> Unit = { _, _, _ -> }
) {
    companion object {
        private val initializationLock = Any()
        @Volatile private var webRtcInitialized = false

        private fun ensureWebRtcInitialized(context: Context) {
            if (webRtcInitialized) return
            synchronized(initializationLock) {
                if (webRtcInitialized) return
                PeerConnectionFactory.initialize(
                    PeerConnectionFactory.InitializationOptions.builder(context.applicationContext)
                        .createInitializationOptions()
                )
                webRtcInitialized = true
            }
        }
    }

    private val peers = ConcurrentHashMap<String, PeerConnection>()
    private val videoSenders = ConcurrentHashMap<String, RtpSender>()
    private val controlChannels = ConcurrentHashMap<String, DataChannel>()
    private val pendingRemoteIce = ConcurrentHashMap<String, MutableList<IceCandidate>>()
    private val outgoingIceQueues = ConcurrentHashMap<String, Channel<JSONObject>>()
    private val handshakeTimeoutJobs = ConcurrentHashMap<String, Job>()
    private val remoteDescriptionReady = ConcurrentHashMap.newKeySet<String>()
    private val disposed = AtomicBoolean(false)
    private val cameraRecoveryInProgress = AtomicBoolean(false)
    @Volatile private var noiseSuppressionLevel=70
    @Volatile private var micSensitivity=70
    @Volatile private var micGain=100
    @Volatile private var nightModeEnabled=false
    private var factory: PeerConnectionFactory? = null
    private var audioDeviceModule: AudioDeviceModule? = null
    private var egl: EglBase? = null
    private var capturer: CameraVideoCapturer? = null
    private var helper: SurfaceTextureHelper? = null
    private var videoSource: VideoSource? = null
    private var audioSource: AudioSource? = null
    private var videoTrack: VideoTrack? = null
    private var audioTrack: AudioTrack? = null
    private var frontCamera = false
    private var selectedCameraId = ""
    private var currentQuality = "720"
    private var currentDataMode = "auto"
    private var currentFps = 20
    private var captureWidth = 1280
    private var captureHeight = 720
    private var captureFps = 24
    @Volatile private var cameraEnabled = true
    @Volatile private var torchEnabled = false
    @Volatile private var microphoneEnabled = true
    @Volatile private var iceServerConfig = JSONArray()

    fun setIceServers(servers: JSONArray?) {
        iceServerConfig = servers ?: JSONArray()
    }

    private fun buildIceServers(): List<PeerConnection.IceServer> {
        val result = mutableListOf<PeerConnection.IceServer>()
        var hasStun = false
        for (index in 0 until iceServerConfig.length()) {
            val item = iceServerConfig.optJSONObject(index) ?: continue
            val rawUrls = item.opt("urls")
            val urls = when (rawUrls) {
                is JSONArray -> (0 until rawUrls.length()).mapNotNull { i ->
                    rawUrls.optString(i).takeIf { it.isNotBlank() }
                }
                is String -> listOf(rawUrls).filter { it.isNotBlank() }
                else -> emptyList()
            }
            // This application is TURN-free: credentials and relay URLs are ignored.
            urls.filter { it.startsWith("stun:", true) }.forEach { url ->
                try {
                    result.add(PeerConnection.IceServer.builder(url).createIceServer())
                    hasStun = true
                } catch (error: Exception) {
                    Log.w("RemoteCameraRTC", "Ignoring invalid STUN URL", error)
                }
            }
        }
        if (!hasStun) result.add(PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer())
        return result
    }

    private data class VideoProfile(
        val width: Int, val height: Int, val fps: Int, val bitrate: Int
    )

    private data class CameraOption(
        val id: String,
        val facing: String,
        val focalLength: Float?,
        val horizontalFovDegrees: Float?
    )

    private fun cameraOptions(): List<CameraOption> {
        val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val enumerator = Camera2Enumerator(context)
        return enumerator.deviceNames.mapNotNull { id ->
            try {
                val chars = manager.getCameraCharacteristics(id)
                val facing = when (chars.get(CameraCharacteristics.LENS_FACING)) {
                    CameraCharacteristics.LENS_FACING_BACK -> "back"
                    CameraCharacteristics.LENS_FACING_FRONT -> "front"
                    else -> return@mapNotNull null
                }
                val focal = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.minOrNull()
                val sensorWidth = chars.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)?.width
                val horizontalFov = if (sensorWidth != null && focal != null && sensorWidth > 0f && focal > 0f) {
                    Math.toDegrees(2.0 * atan(sensorWidth.toDouble() / (2.0 * focal.toDouble()))).toFloat()
                } else null
                CameraOption(id, facing, focal, horizontalFov)
            } catch (e: Exception) {
                Log.w("RemoteCameraRTC", "Could not inspect camera $id", e)
                null
            }
        }.sortedWith(
            compareBy<CameraOption> { if (it.facing == "back") 0 else 1 }
                .thenByDescending { it.horizontalFovDegrees ?: (it.focalLength?.let { focal -> 1f / focal } ?: 0f) }
        )
    }

    private fun cameraLabel(option: CameraOption, all: List<CameraOption>): String {
        if (option.facing == "front") return "前面カメラ"
        val rear = all.filter { it.facing == "back" }.sortedByDescending {
            it.horizontalFovDegrees ?: (it.focalLength?.let { focal -> 1f / focal } ?: 0f)
        }
        if (rear.size <= 1) return "背面カメラ"
        if (rear.first().id == option.id) return "背面・最広角"
        val widest = rear.first().horizontalFovDegrees
        val current = option.horizontalFovDegrees
        if (widest != null && current != null && current < widest * 0.72f) return "背面・望遠"
        return "背面・標準"
    }

    fun sendCameraCapabilities(sessionId: String) {
        val all = cameraOptions()
        val json = JSONArray()
        all.forEach { option ->
            json.put(JSONObject()
                .put("id", option.id)
                .put("facing", option.facing)
                .put("label", cameraLabel(option, all)))
        }
        sendControl(sessionId, JSONObject()
            .put("type", "camera_capabilities")
            .put("cameras", json)
            .put("selectedCameraId", selectedCameraId))
    }

    private fun supportedCaptureSizes(cameraId: String, maxEdge: Int): List<Pair<Int, Int>> {
        return try {
            val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
            val chars = manager.getCameraCharacteristics(cameraId)
            val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            val available = map?.getOutputSizes(SurfaceTexture::class.java)
                ?.map { it.width to it.height }
                ?.filter { it.first > 0 && it.second > 0 }
                .orEmpty()
            val withinTier = available.filter { maxOf(it.first, it.second) <= maxEdge }
            val candidates = if (withinTier.isNotEmpty()) withinTier else
                available.minByOrNull { it.first.toLong() * it.second.toLong() }?.let { listOf(it) }.orEmpty()
            candidates.distinct().sortedByDescending { it.first.toLong() * it.second.toLong() }
        } catch (error: Exception) {
            Log.w("RemoteCameraRTC", "Could not inspect supported camera output sizes for $cameraId", error)
            emptyList()
        }
    }

    private fun cameraMaxFps(cameraId: String, requestedFps: Int): Int {
        if (cameraId.isBlank()) return requestedFps.coerceIn(10, 60)
        return try {
            val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
            val ranges = manager.getCameraCharacteristics(cameraId).get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)
            val cameraMax = ranges?.map { it.upper }?.maxOrNull() ?: requestedFps
            minOf(requestedFps.coerceIn(10, 60), cameraMax.coerceAtLeast(10))
        } catch (error: Exception) {
            Log.w("RemoteCameraRTC", "Could not inspect supported FPS for $cameraId", error)
            requestedFps.coerceIn(10, 60)
        }
    }

    private fun profileFor(
        quality: String,
        dataMode: String,
        requestedFps: Int = currentFps,
        cameraId: String = selectedCameraId
    ): VideoProfile {
        val tier = when (quality) { "360" -> 360; "480" -> 480; "1080" -> 1080; else -> 720 }
        val maxEdge = when (tier) { 360 -> 640; 480 -> 854; 1080 -> 1920; else -> 1280 }
        val dimensions = if (cameraId.isNotBlank()) supportedCaptureSizes(cameraId, maxEdge).firstOrNull() else null
        // Use an output size advertised by the active camera, preserving its native ratio.
        val size = dimensions ?: when (tier) {
            360 -> 640 to 480
            480 -> 854 to 640
            1080 -> 1440 to 1080
            else -> 1280 to 960
        }
        val baseBitrate = when (tier) {
            360 -> 650000
            480 -> 1000000
            1080 -> 3200000
            else -> 1700000
        }
        val safeFps = cameraMaxFps(cameraId, requestedFps)
        val base = VideoProfile(size.first, size.second, safeFps, baseBitrate)
        return when (dataMode) {
            "ultra" -> base.copy(fps = minOf(base.fps, 10), bitrate = 350000)
            "save" -> base.copy(fps = minOf(base.fps, 15), bitrate = 650000)
            "high" -> base.copy(bitrate = minOf(3500000, (base.bitrate * 1.25).toInt()))
            "auto" -> base.copy(fps = minOf(base.fps, 20), bitrate = minOf(base.bitrate, 1200000))
            else -> base
        }
    }

    private data class StartedCapture(
        val capturer: CameraVideoCapturer,
        val width: Int,
        val height: Int,
        val fps: Int
    )

    private fun fallbackCaptureSizes(cameraId: String, requested: VideoProfile): List<Pair<Int, Int>> =
        supportedCaptureSizes(cameraId, maxOf(requested.width, requested.height))
            .filter { it != (requested.width to requested.height) }
            .sortedByDescending { it.first.toLong() * it.second.toLong() }

    private fun startCaptureWithFallback(
        enumerator: Camera2Enumerator,
        cameraId: String,
        surfaceHelper: SurfaceTextureHelper,
        source: VideoSource,
        requested: VideoProfile
    ): StartedCapture {
        val requestedSize = requested.width to requested.height
        val alternativeSizes = fallbackCaptureSizes(cameraId, requested)
        val sizes = listOf(requestedSize) + alternativeSizes
        val fpsOptions = listOf(requested.fps, 30, 24, 20, 15, 10)
            .distinct()
            .filter { it in 10..requested.fps }
            .sortedDescending()
        var lastError: Exception? = null
        for ((width, height) in sizes) {
            for (fps in fpsOptions) {
                var candidate: CameraVideoCapturer? = null
                try {
                    candidate = enumerator.createCapturer(cameraId, cameraEventsHandler(cameraId))
                        ?: throw IllegalStateException("カメラを開けません。")
                    candidate.initialize(surfaceHelper, context.applicationContext, source.capturerObserver)
                    candidate.startCapture(width, height, fps)
                    Log.i("RemoteCameraRTC", "Camera capture started: ${width}x${height}@${fps}")
                    return StartedCapture(candidate, width, height, fps)
                } catch (error: Exception) {
                    lastError = error
                    Log.w("RemoteCameraRTC", "Camera format failed: ${width}x${height}@${fps}", error)
                    try { candidate?.stopCapture() } catch (_: Exception) {}
                    try { candidate?.dispose() } catch (_: Exception) {}
                }
            }
        }
        throw lastError ?: IllegalStateException("対応する撮影形式がありません。")
    }

    private fun cameraEventsHandler(cameraId: String): CameraVideoCapturer.CameraEventsHandler =
        object : CameraVideoCapturer.CameraEventsHandler {
            override fun onCameraError(errorDescription: String) {
                Log.e("RemoteCameraRTC", "Camera error on $cameraId: $errorDescription")
                requestCameraRecovery("カメラエラー: $errorDescription")
            }
            override fun onCameraDisconnected() {
                Log.w("RemoteCameraRTC", "Camera disconnected: $cameraId")
                requestCameraRecovery("カメラが一時切断されました")
            }
            override fun onCameraFreezed(errorDescription: String) {
                Log.w("RemoteCameraRTC", "Camera preview frozen on $cameraId: $errorDescription")
                requestCameraRecovery("カメラ映像が一時停止しました")
            }
            override fun onCameraOpening(cameraName: String) {}
            override fun onFirstFrameAvailable() { onState("カメラ映像を再開しました") }
            override fun onCameraClosed() {}
        }

    private fun requestCameraRecovery(reason: String) {
        if (disposed.get() || !cameraEnabled || capturer == null || cameraRecoveryInProgress.getAndSet(true)) return
        scope.launch(Dispatchers.IO) {
            try {
                for (waitMs in listOf(350L, 900L, 1800L)) {
                    delay(waitMs)
                    val restored = synchronized(this@RtcEngine) {
                        if (disposed.get() || !cameraEnabled || peers.isEmpty() || videoSource == null || helper == null) {
                            false
                        } else {
                            if (torchEnabled) {
                                try { setTorchEnabled(false) } catch (torchError: Exception) {
                                    Log.w("RemoteCameraRTC", "Could not switch off torch before camera recovery", torchError)
                                }
                                torchEnabled = false
                            }
                            val previous = capturer
                            capturer = null
                            try { previous?.stopCapture() } catch (error: Exception) {
                                Log.w("RemoteCameraRTC", "Stopping interrupted camera failed", error)
                            }
                            try { previous?.dispose() } catch (error: Exception) {
                                Log.w("RemoteCameraRTC", "Disposing interrupted camera failed", error)
                            }
                            try {
                                val enumerator = Camera2Enumerator(context)
                                val profile = profileFor(currentQuality, currentDataMode, currentFps, selectedCameraId)
                                val restarted = startCaptureWithFallback(
                                    enumerator, selectedCameraId, helper!!, videoSource!!, profile
                                )
                                capturer = restarted.capturer
                                captureWidth = restarted.width
                                captureHeight = restarted.height
                                captureFps = restarted.fps
                                true
                            } catch (error: Exception) {
                                Log.w("RemoteCameraRTC", "Recreating camera capturer failed", error)
                                false
                            }
                        }
                    }
                    if (!cameraEnabled) return@launch
                    if (restored) {
                        onState("カメラを再初期化して自動復旧しました")
                        return@launch
                    }
                }
                onState(reason + "。カメラの再初期化に失敗しました。端末のロックを解除してから再接続してください。")
            } finally {
                cameraRecoveryInProgress.set(false)
            }
        }
    }

    @Synchronized
    private fun ensureMedia() {
        check(!disposed.get()) { "RTC engine is already disposed." }
        if (factory != null && videoTrack != null && audioTrack != null && capturer != null) return
        try {
            if (factory == null) {
                ensureWebRtcInitialized(context.applicationContext)
                egl = EglBase.create()
                try {
                    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
                    audio.mode = AudioManager.MODE_IN_COMMUNICATION
                    audio.isSpeakerphoneOn = true
                } catch (error: Exception) {
                    Log.w("RemoteCameraRTC", "Could not set normal audio mode", error)
                }
                val audioSourceType = when (microphoneMode) {
                    "voice" -> MediaRecorder.AudioSource.VOICE_COMMUNICATION
                    else -> MediaRecorder.AudioSource.MIC
                }
                val hardwareAec = microphoneMode == "voice"
                val hardwareNoiseSuppression = microphoneMode == "balanced" || microphoneMode == "voice"
                audioDeviceModule = JavaAudioDeviceModule.builder(context.applicationContext)
                    .setAudioSource(audioSourceType)
                    .setUseHardwareAcousticEchoCanceler(hardwareAec)
                    .setUseHardwareNoiseSuppressor(hardwareNoiseSuppression)
                    .createAudioDeviceModule()
                factory = PeerConnectionFactory.builder()
                    .setAudioDeviceModule(audioDeviceModule!!)
                    .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl!!.eglBaseContext, true, true))
                    .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl!!.eglBaseContext))
                    .createPeerConnectionFactory()
            }
            videoSource = factory!!.createVideoSource(false)
            val enumerator = Camera2Enumerator(context)
            val options = cameraOptions()
            val selected = options.firstOrNull { it.facing == "back" }?.id
                ?: options.firstOrNull()?.id
                ?: error("利用できるカメラがありません。")
            selectedCameraId = selected
            frontCamera = enumerator.isFrontFacing(selected)
            helper = SurfaceTextureHelper.create("RemoteCameraCapture", egl!!.eglBaseContext)
            val profile = profileFor(currentQuality, currentDataMode, currentFps)
            val started = startCaptureWithFallback(
                enumerator, selected, helper!!, videoSource!!, profile
            )
            capturer = started.capturer
            captureWidth = started.width
            captureHeight = started.height
            captureFps = started.fps
            videoTrack = factory!!.createVideoTrack("remote-camera-video", videoSource).apply { setEnabled(true) }
            val constraints = MediaConstraints()
            val ambientMode = microphoneMode == "ambient"
            constraints.mandatory.add(MediaConstraints.KeyValuePair(
                "googNoiseSuppression", (microphoneMode != "ambient" && noiseSuppressionLevel > 0).toString()
            ))
            constraints.mandatory.add(MediaConstraints.KeyValuePair(
                "googAutoGainControl", (microphoneMode != "ambient" && micSensitivity > 0).toString()
            ))
            constraints.mandatory.add(MediaConstraints.KeyValuePair(
                "googEchoCancellation", (!ambientMode).toString()
            ))
            audioSource = factory!!.createAudioSource(constraints)
            audioTrack = factory!!.createAudioTrack("remote-camera-audio", audioSource)
                .apply { setEnabled(true); setVolume(micGain / 100.0) }
            onState("カメラ・マイクを起動しました")
        } catch (error: Exception) {
            Log.e("RemoteCameraRTC", "Media startup failed; releasing partial resources", error)
            releaseIdleResources()
            throw error
        }
    }

    fun handleOffer(sessionId: String, sdp: String) {
        try {
            handshakeTimeoutJobs.remove(sessionId)?.cancel()
            outgoingIceQueues.remove(sessionId)?.close()
            peers.remove(sessionId)?.let { oldPeer ->
                try { controlChannels.remove(sessionId)?.dispose() } catch (_: Exception) {}
                try { oldPeer.close() } catch (_: Exception) {}
                try { oldPeer.dispose() } catch (_: Exception) {}
            }
            // A reconnect with the same session ID must not reuse stale ICE state.
            remoteDescriptionReady.remove(sessionId)
            pendingRemoteIce.remove(sessionId)
            videoSenders.remove(sessionId)
            check(peers.size < 3) { "同時に監視できるWeb端末は最大3台です。先に別の接続を切断してください。" }
            ensureMedia()
            val iceServers = buildIceServers()
            val config = PeerConnection.RTCConfiguration(iceServers).apply {
                sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
                bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
                // Keep IPv6 candidates enabled, including on Wi-Fi when the
                // device locks its screen. Continue gathering after route
                // changes so fresh candidates can be trickled to the viewer.
                disableIPv6OnWifi = false
                continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
            }
            val answerSent = AtomicBoolean(false)
            val outgoingIceQueue = Channel<JSONObject>(Channel.UNLIMITED)
            outgoingIceQueues[sessionId] = outgoingIceQueue
            lateinit var peer: PeerConnection
            val observer = object : PeerConnection.Observer {
                override fun onSignalingChange(state: PeerConnection.SignalingState) {}
                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
                    onState("WebRTC: " + state.name)
                    onConnectionState(sessionId,state.name)
                    if (state == PeerConnection.IceConnectionState.DISCONNECTED) {
                        scope.launch {
                            delay(8000L)
                            if (peers[sessionId] === peer &&
                                peer.iceConnectionState() == PeerConnection.IceConnectionState.DISCONNECTED) {
                                failSession(sessionId, peer, "ICE disconnected for 8 seconds")
                            }
                        }
                    } else if (state == PeerConnection.IceConnectionState.FAILED ||
                        state == PeerConnection.IceConnectionState.CLOSED) {
                        if (peers[sessionId] === peer) failSession(sessionId, peer, "ICE " + state.name)
                    }
                }
                override fun onIceConnectionReceivingChange(receiving: Boolean) {}
                override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {}
                override fun onIceCandidate(candidate: IceCandidate) {
                    if (peers[sessionId] !== peer) return
                    val value = JSONObject()
                        .put("candidate", candidate.sdp)
                        .put("sdpMid", candidate.sdpMid ?: JSONObject.NULL)
                        .put("sdpMLineIndex", candidate.sdpMLineIndex)
                    // PeerConnection callbacks arrive in candidate order. Feed one
                    // per-session FIFO so asynchronous Ably publishes cannot overtake.
                    if (outgoingIceQueue.trySend(value).isFailure) {
                        onState("ICE候補キューが閉じています。接続を作り直してください。")
                    }
                }
                override fun onIceCandidatesRemoved(candidates: Array<IceCandidate>) {}
                override fun onAddStream(stream: MediaStream) {}
                override fun onRemoveStream(stream: MediaStream) {}
                override fun onDataChannel(channel: DataChannel) {
                    try {
                        controlChannels.put(sessionId,channel)?.dispose()
                        channel.registerObserver(object:DataChannel.Observer {
                            override fun onBufferedAmountChange(previousAmount:Long) {}
                            override fun onStateChange() {
                                when (channel.state()) {
                                    DataChannel.State.OPEN -> {
                                        handshakeTimeoutJobs.remove(sessionId)?.cancel()
                                        onConnectionState(sessionId, "DATA_CHANNEL_OPEN")
                                    }
                                    DataChannel.State.CLOSED -> {
                                        // A page reload (including the bookmarklet's ↻ button)
                                        // closes the remote SCTP channel. The peer cannot reopen
                                        // this channel, so release only this stale viewer now
                                        // instead of waiting for the 8-second ICE watchdog.
                                        scope.launch(Dispatchers.IO) {
                                            if (!disposed.get() &&
                                                peers[sessionId] === peer &&
                                                controlChannels[sessionId] === channel &&
                                                channel.state() == DataChannel.State.CLOSED) {
                                                failSession(sessionId, peer, "Remote viewer DataChannel closed")
                                            }
                                        }
                                    }
                                    else -> Unit
                                }
                            }
                            override fun onMessage(buffer:DataChannel.Buffer) {
                                if(buffer.binary)return
                                try {
                                    val data=buffer.data.slice();val bytes=ByteArray(data.remaining());data.get(bytes)
                                    onDataChannelMessage(sessionId,String(bytes,Charsets.UTF_8))
                                } catch(e:Exception){Log.w("RemoteCameraRTC","Invalid DataChannel message",e)}
                            }
                        })
                        if(channel.state()==DataChannel.State.OPEN) {
                            handshakeTimeoutJobs.remove(sessionId)?.cancel()
                            onConnectionState(sessionId,"DATA_CHANNEL_OPEN")
                        }
                    } catch(e:Exception){Log.e("RemoteCameraRTC","DataChannel observer failed",e);onState("DataChannel初期化失敗："+(e.message?:"不明"))}
                }
                override fun onRenegotiationNeeded() {}
                override fun onAddTrack(receiver: RtpReceiver, streams: Array<MediaStream>) {}
            }
            peer = factory!!.createPeerConnection(config, observer)
                ?: error("PeerConnectionを作成できません。")
            peers[sessionId] = peer
            handshakeTimeoutJobs[sessionId] = scope.launch {
                delay(45_000L)
                if (peers[sessionId] === peer &&
                    controlChannels[sessionId]?.state() != DataChannel.State.OPEN) {
                    Log.w("RemoteCameraRTC", "RTC setup timed out before DataChannel opened: $sessionId")
                    failSession(sessionId, peer, "RTC接続開始から45秒以内にDataChannelが開きませんでした。")
                }
            }
            scope.launch(Dispatchers.IO) {
                for (candidate in outgoingIceQueue) {
                    if (peers[sessionId] !== peer) break
                    var publishError: Exception? = null
                    for (attempt in 0..2) {
                        try {
                            onSignal(sessionId, "ice", JSONObject().put("candidate", candidate))
                            publishError = null
                            break
                        } catch (error: Exception) {
                            publishError = error
                            if (attempt < 2) delay(250L * (attempt + 1))
                        }
                    }
                    if (publishError != null) {
                        onState("ICE候補送信に失敗したため、この接続を終了します。")
                        failSession(sessionId, peer, "ICE candidate publish failed: " + (publishError.message ?: "Ably error"))
                        break
                    }
                }
            }
            videoSenders[sessionId] = peer.addTrack(videoTrack, listOf("remote-camera"))
            peer.addTrack(audioTrack, listOf("remote-camera"))
            peer.setRemoteDescription(object : SdpObserver {
                override fun onSetSuccess() {
                    remoteDescriptionReady.add(sessionId)
                    pendingRemoteIce.remove(sessionId)?.forEach { candidate ->
                        try {
                            if (!peer.addIceCandidate(candidate)) {
                                Log.w("RemoteCameraRTC", "Queued ICE candidate was rejected")
                            }
                        } catch (error: Exception) {
                            Log.w("RemoteCameraRTC", "Queued ICE candidate rejected", error)
                        }
                    }
                    peer.createAnswer(object : SdpObserver {
                        override fun onCreateSuccess(answer: SessionDescription) {
                            peer.setLocalDescription(object : SdpObserver {
                                override fun onSetSuccess() {
                                    onState("接続応答を送信しました。ICE候補を交換中…")
                                    if (answerSent.compareAndSet(false, true)) {
                                        val local = peer.localDescription
                                        if (local == null) {
                                            failSession(sessionId, peer, "SDP answer local description is empty")
                                        } else {
                                            scope.launch(Dispatchers.IO) {
                                                try {
                                                    onSignal(
                                                        sessionId,
                                                        "answer",
                                                        JSONObject().put("description", JSONObject()
                                                            .put("type", "answer")
                                                            .put("sdp", local.description))
                                                    )
                                                } catch (error: Exception) {
                                                    onState("Ably応答送信失敗: " + (error.message ?: "通信エラー"))
                                                    failSession(sessionId, peer, "SDP answer publish failed: " + (error.message ?: "Ably error"))
                                                }
                                            }
                                        }
                                    }
                                }
                                override fun onSetFailure(error: String) { failSession(sessionId, peer, "SDP local description failed: " + error) }
                                override fun onCreateSuccess(desc: SessionDescription) {}
                                override fun onCreateFailure(error: String) { failSession(sessionId, peer, "SDP local description creation failed: " + error) }
                            }, answer)
                        }
                        override fun onCreateFailure(error: String) { failSession(sessionId, peer, "SDP answer creation failed: " + error) }
                        override fun onSetSuccess() {}
                        override fun onSetFailure(error: String) { failSession(sessionId, peer, "SDP remote description callback failed: " + error) }
                    }, MediaConstraints())
                }
                override fun onSetFailure(error: String) { failSession(sessionId, peer, "SDP offer apply failed: " + error) }
                override fun onCreateSuccess(desc: SessionDescription) {}
                override fun onCreateFailure(error: String) { failSession(sessionId, peer, "SDP callback failed: " + error) }
            }, SessionDescription(SessionDescription.Type.OFFER, sdp))
        } catch (e: Exception) {
            Log.e("RemoteCameraRTC", "Offer processing failed; cleaning partial RTC state", e)
            handshakeTimeoutJobs.remove(sessionId)?.cancel()
            outgoingIceQueues.remove(sessionId)?.close()
            try {
                peers.remove(sessionId)?.let { failedPeer ->
                    remoteDescriptionReady.remove(sessionId)
                    pendingRemoteIce.remove(sessionId)
                    try { failedPeer.close() } catch (_: Exception) {}
                    try { failedPeer.dispose() } catch (_: Exception) {}
                }
            } catch (_: Exception) {}
            try { controlChannels.remove(sessionId)?.dispose() } catch (_: Exception) {}
            try { videoSenders.remove(sessionId) } catch (_: Exception) {}
            if (peers.isEmpty()) {
                try { releaseIdleResources() } catch (cleanupError: Exception) {
                    Log.w("RemoteCameraRTC", "Could not release failed RTC resources", cleanupError)
                }
            }
            onState("WebRTC開始失敗：" + (e.message ?: "不明") + "。アプリの待機は継続します")
            try { onSignal(sessionId, "error", JSONObject().put("reason", (e.message ?: "RTC error").take(400))) } catch (_: Exception) {}
            onConnectionState(sessionId, "SESSION_FAILED")
        }
    }

    fun addRemoteIceCandidate(sessionId: String, value: JSONObject) {
        val candidateText = value.optString("candidate", "")
        if (sessionId.isBlank() || candidateText.isBlank()) return
        val ice = IceCandidate(
            value.optString("sdpMid").takeIf { it.isNotBlank() },
            value.optInt("sdpMLineIndex", 0),
            candidateText
        )
        val peer = peers[sessionId]
        if (peer != null && remoteDescriptionReady.contains(sessionId)) {
            try {
                if (!peer.addIceCandidate(ice)) Log.w("RemoteCameraRTC", "ICE candidate was not accepted")
            } catch (error: Exception) {
                Log.w("RemoteCameraRTC", "ICE candidate add failed", error)
            }
        } else {
            pendingRemoteIce.compute(sessionId) { _, existing ->
                val list = existing ?: mutableListOf()
                synchronized(list) {
                    if (list.size < 128) list.add(ice)
                    else Log.w("RemoteCameraRTC", "Pending ICE candidate limit reached for $sessionId")
                }
                list
            }
        }
    }

    @Synchronized
    private fun failSession(sessionId: String, peer: PeerConnection, reason: String) {
        if (peers[sessionId] !== peer) return
        peers.remove(sessionId, peer)
        handshakeTimeoutJobs.remove(sessionId)?.cancel()
        outgoingIceQueues.remove(sessionId)?.close()
        remoteDescriptionReady.remove(sessionId)
        pendingRemoteIce.remove(sessionId)
        videoSenders.remove(sessionId)
        try { controlChannels.remove(sessionId)?.dispose() } catch (_: Exception) {}
        try { peer.close() } catch (_: Exception) {}
        try { peer.dispose() } catch (_: Exception) {}
        onState("接続セッションを終了しました：" + reason)
        try { onSignal(sessionId, "error", JSONObject().put("reason", reason.take(400))) }
        catch (error: Exception) { Log.w("RemoteCameraRTC", "Could not publish failed-session message", error) }
        if (peers.isEmpty()) releaseIdleResources()
        // Tell MonitorService this individual peer has been removed so its
        // viewer-name, reply-channel and wake-lock bookkeeping can be released.
        onConnectionState(sessionId, "SESSION_FAILED")
    }

    @Synchronized
    fun closeSession(sessionId: String) {
        val peer=peers.remove(sessionId)
        handshakeTimeoutJobs.remove(sessionId)?.cancel()
        outgoingIceQueues.remove(sessionId)?.close()
        remoteDescriptionReady.remove(sessionId)
        pendingRemoteIce.remove(sessionId)
        videoSenders.remove(sessionId)
        try{controlChannels.remove(sessionId)?.dispose()}catch(_:Exception){}
        try{peer?.close()}catch(_:Exception){}
        try{peer?.dispose()}catch(_:Exception){}
        if (peers.isEmpty()) releaseIdleResources()
    }

    fun hasSession(sessionId: String): Boolean = peers.containsKey(sessionId)
    fun hasPeers():Boolean=peers.isNotEmpty()
    fun peerCount():Int=peers.size
    fun currentCameraFacing(): String = if (frontCamera) "前面" else "背面"
    fun currentCameraId(): String = selectedCameraId
    @Synchronized fun isCameraEnabled(): Boolean = cameraEnabled
    @Synchronized fun isMicrophoneEnabled(): Boolean = microphoneEnabled


    /**
     * Controls the LED through the currently running WebRTC Camera2 capture session.
     * A separate CameraManager.setTorchMode() call can fail with CAMERA_IN_USE while
     * WebRTC owns the camera; this updates the current repeating request instead.
     */
    @Synchronized
    fun setTorchEnabled(enabled: Boolean): String {
        if (torchEnabled == enabled) return if (enabled) "ライトはONです。" else "ライトはOFFです。"
        if (!enabled && capturer == null) {
            torchEnabled = false
            return "ライトはOFFです。"
        }
        check(cameraEnabled) { "カメラ映像をONにしてからライトを操作してください。" }
        check(!frontCamera) { "ライトは背面カメラでのみ使用できます。" }

        val activeCapturer = capturer ?: error("先にカメラ映像を開始してください。")
        check(activeCapturer is Camera2Capturer) {
            "このカメラ方式では撮影中のライト制御に対応していません。"
        }
        val cameraSession = readCameraField(activeCapturer, "currentSession")
            ?: if (!enabled) {
                torchEnabled = false
                return "ライトはOFFです。"
            } else {
                error("カメラの準備中です。映像が表示されてからライトを操作してください。")
            }

        val cameraDevice = readCameraField(cameraSession, "cameraDevice") as? CameraDevice
            ?: error("撮影中のカメラデバイスを取得できません。")
        val captureSession = readCameraField(cameraSession, "captureSession") as? CameraCaptureSession
            ?: error("撮影セッションが準備できていません。")
        val cameraSurface = readCameraField(cameraSession, "surface") as? Surface
            ?: error("カメラ映像の出力先を取得できません。")
        val cameraHandler = readCameraField(cameraSession, "cameraThreadHandler") as? Handler
            ?: error("カメラ制御スレッドを取得できません。")
        val characteristics = readCameraField(cameraSession, "cameraCharacteristics") as? CameraCharacteristics
            ?: (context.getSystemService(Context.CAMERA_SERVICE) as CameraManager)
                .getCameraCharacteristics(selectedCameraId)

        check(characteristics.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK) {
            "ライトは背面カメラでのみ使用できます。"
        }
        check(characteristics.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true) {
            "選択中の背面カメラにはライトがありません。"
        }

        val availableFpsRanges = characteristics.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)
        val fpsRange = availableFpsRanges
            ?.filter { captureFps in it.lower..it.upper }
            ?.minByOrNull { abs(it.upper - captureFps) + abs(it.lower - captureFps) }
            ?: availableFpsRanges?.minByOrNull { abs(it.upper - captureFps) }

        val completed = CountDownLatch(1)
        val failure = AtomicReference<Exception?>(null)
        val updateRequest = Runnable {
            try {
                val builder = cameraDevice.createCaptureRequest(CameraDevice.TEMPLATE_RECORD)
                builder.addTarget(cameraSurface)
                if (fpsRange != null) builder.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fpsRange)
                // Manual FLASH_MODE requires AE ON or OFF; ON preserves normal auto exposure.
                builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                builder.set(CaptureRequest.CONTROL_AE_LOCK, false)

                val focusModes = characteristics.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES) ?: intArrayOf()
                if (focusModes.contains(CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)) {
                    builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
                }
                val opticalModes =
                    characteristics.get(CameraCharacteristics.LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION) ?: intArrayOf()
                val videoModes =
                    characteristics.get(CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES) ?: intArrayOf()
                if (opticalModes.contains(CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE_ON)) {
                    builder.set(CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE, CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE_ON)
                    builder.set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE_OFF)
                } else if (videoModes.contains(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE_ON)) {
                    builder.set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE_ON)
                    builder.set(CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE, CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE_OFF)
                }

                builder.set(
                    CaptureRequest.FLASH_MODE,
                    if (enabled) CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF
                )
                captureSession.setRepeatingRequest(
                    builder.build(),
                    object : CameraCaptureSession.CaptureCallback() {},
                    cameraHandler
                )
            } catch (error: Exception) {
                failure.set(error)
            } finally {
                completed.countDown()
            }
        }

        if (Looper.myLooper() == cameraHandler.looper) {
            updateRequest.run()
        } else {
            check(cameraHandler.post(updateRequest)) { "カメラ制御スレッドが停止しています。" }
            check(completed.await(3, TimeUnit.SECONDS)) { "ライト制御がタイムアウトしました。" }
        }
        failure.get()?.let { error ->
            throw IllegalStateException(
                if (enabled) "カメラ撮影中のライトONに失敗しました: ${error.message}"
                else "ライトOFFに失敗しました: ${error.message}",
                error
            )
        }
        torchEnabled = enabled
        val message = if (enabled) "ライトをONにしました。" else "ライトをOFFにしました。"
        onState(message)
        return message
    }

    @Synchronized
    fun isTorchEnabled(): Boolean = torchEnabled

    private fun readCameraField(target: Any, name: String): Any? {
        var type: Class<*>? = target.javaClass
        while (type != null) {
            val field = try { type.getDeclaredField(name) } catch (_: NoSuchFieldException) { null }
            if (field != null) {
                field.isAccessible = true
                return field.get(target)
            }
            type = type.superclass
        }
        throw IllegalStateException("WebRTCカメラセッションの情報を取得できません: $name")
    }

    @Synchronized
    fun setCameraEnabled(enabled: Boolean): String {
        val camera = capturer ?: error("Androidカメラが起動していません。")
        val track = videoTrack ?: error("映像トラックがありません。")
        if (cameraEnabled == enabled) return if (enabled) "AndroidカメラはONです。" else "AndroidカメラはOFFです。"
        if (!enabled && torchEnabled) {
            try { setTorchEnabled(false) } catch (error: Exception) {
                Log.w("RemoteCameraRTC", "Torch will be released with the camera stream", error)
                torchEnabled = false
            }
        }
        if (enabled) {
            val profile = profileFor(currentQuality, currentDataMode, currentFps, selectedCameraId)
            camera.startCapture(profile.width, profile.height, profile.fps)
            captureWidth = profile.width
            captureHeight = profile.height
            captureFps = profile.fps
            track.setEnabled(true)
            cameraEnabled = true
            onState("AndroidカメラをONにしました。")
            return "AndroidカメラをONにしました。"
        }
        track.setEnabled(false)
        try {
            camera.stopCapture()
        } catch (error: Exception) {
            track.setEnabled(true)
            throw error
        }
        cameraEnabled = false
        onState("AndroidカメラをOFFにしました。")
        return "AndroidカメラをOFFにしました。"
    }

    @Synchronized
    fun setMicrophoneEnabled(enabled: Boolean): String {
        val track = audioTrack ?: error("Androidマイクが起動していません。")
        track.setEnabled(enabled)
        microphoneEnabled = enabled
        val message = if (enabled) "Androidマイク送信をONにしました。" else "Androidマイク送信をOFFにしました。"
        onState(message)
        return message
    }

    @Synchronized fun currentTargetFps(): Int = profileFor(currentQuality, currentDataMode, currentFps, selectedCameraId).fps
    @Synchronized fun currentTargetBitrateBps(): Int = profileFor(currentQuality, currentDataMode, currentFps, selectedCameraId).bitrate
    @Synchronized fun currentCaptureFps(): Int = if (capturer != null && cameraEnabled) captureFps else -1
    @Synchronized fun currentCaptureSize(): String = if (capturer != null && cameraEnabled) "${captureWidth}x${captureHeight}" else ""
    fun hasOpenControlChannel():Boolean=controlChannels.values.any{it.state()==DataChannel.State.OPEN}
    fun hasOpenControlChannel(sessionId: String): Boolean = controlChannels[sessionId]?.state() == DataChannel.State.OPEN
    fun sendControl(sessionId:String,message:JSONObject):Boolean {
        val channel=controlChannels[sessionId]?:return false
        return try{if(channel.state()!=DataChannel.State.OPEN)return false
            channel.send(DataChannel.Buffer(ByteBuffer.wrap(message.toString().toByteArray(Charsets.UTF_8)),false))
        }catch(e:Exception){Log.w("RemoteCameraRTC","DataChannel send failed",e);false}
    }
    fun sendControlToOpenDataChannels(message:JSONObject){controlChannels.keys.toList().forEach{id->sendControl(id,message)}}
    fun setNoiseSuppressionLevel(level:Int){noiseSuppressionLevel=level.coerceIn(0,100);onState("ノイズ抑制要求 "+noiseSuppressionLevel+"%（実効値は端末依存・次回音声初期化時に反映）")}
    fun setMicSensitivity(level:Int){micSensitivity=level.coerceIn(0,100);onState("マイク感度要求 "+micSensitivity+"%（自動ゲインは対応範囲・次回音声初期化時に反映）")}
    fun setMicGain(level:Int){micGain=level.coerceIn(0,100);try{audioTrack?.setVolume(micGain/100.0)}catch(e:Exception){Log.w("RemoteCameraRTC","Mic gain update failed",e)}}
    fun setNightMode(enabled:Boolean){nightModeEnabled=enabled;onState(if(enabled)"夜間モード要求ON（露出制御は端末依存）" else "夜間モードOFF")}

    fun switchCamera(facing: String) {
        check(cameraEnabled) { "先にAndroidカメラをONにしてください。" }
        val camera = capturer ?: return
        if (torchEnabled) setTorchEnabled(false)
        val wantFront = facing == "front"
        if (wantFront == frontCamera) return
        camera.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler {
            override fun onCameraSwitchDone(isFrontCamera: Boolean) {
                frontCamera = isFrontCamera
                selectedCameraId = cameraOptions().firstOrNull { it.facing == facing }?.id ?: selectedCameraId
                onState(if (isFrontCamera) "前面カメラ" else "背面カメラ")
            }
            override fun onCameraSwitchError(error: String) { onState("カメラ切替失敗: $error") }
        })
    }

    @Synchronized
    fun selectCamera(cameraId: String) {
        check(cameraEnabled) { "先にAndroidカメラをONにしてください。" }
        require(cameraId.isNotBlank()) { "カメラIDが空です。" }
        val all = cameraOptions()
        val option = all.firstOrNull { it.id == cameraId }
            ?: error("この端末では選択したカメラを利用できません。")
        if (cameraId == selectedCameraId) return
        if (torchEnabled) setTorchEnabled(false)
        val oldCapturer = capturer ?: error("カメラが起動していません。")
        val currentHelper = helper ?: error("カメラ初期化情報がありません。")
        val currentSource = videoSource ?: error("映像ソースがありません。")
        val enumerator = Camera2Enumerator(context)
        oldCapturer.stopCapture()
        var replacement: CameraVideoCapturer? = null
        try {
            // Create and initialise a candidate only once. The fallback helper owns
            // every failed capturer and disposes it before trying the next format.
            val profile = profileFor(currentQuality, currentDataMode, currentFps, cameraId)
            val started = startCaptureWithFallback(
                enumerator, cameraId, currentHelper, currentSource, profile
            )
            replacement = started.capturer
            capturer = replacement
            selectedCameraId = cameraId
            frontCamera = option.facing == "front"
            captureWidth = started.width
            captureHeight = started.height
            captureFps = started.fps
            try { oldCapturer.dispose() } catch (_: Exception) {}
            onState(cameraLabel(option, all) + "へ切り替えました")
        } catch (e: Exception) {
            try { replacement?.stopCapture() } catch (_: Exception) {}
            try { replacement?.dispose() } catch (_: Exception) {}
            try { oldCapturer.startCapture(captureWidth, captureHeight, captureFps) } catch (restart: Exception) {
                Log.e("RemoteCameraRTC", "Could not restore previous camera after switch failure", restart)
            }
            throw e
        }
    }

    @Synchronized
    fun setQuality(quality: String, dataMode: String, fps: Int = currentFps) {
        currentQuality = quality.takeIf { it in setOf("360", "480", "720", "1080", "auto") } ?: "720"
        currentDataMode = dataMode.takeIf { it in setOf("ultra", "save", "standard", "high", "auto") } ?: "standard"
        currentFps = fps.coerceIn(10, 60)
        val profile = profileFor(currentQuality, currentDataMode, currentFps, selectedCameraId)
        val camera = capturer
        if (camera != null && (profile.width != captureWidth || profile.height != captureHeight || profile.fps != captureFps)) {
            if (cameraEnabled && torchEnabled) setTorchEnabled(false)
            if (!cameraEnabled) {
                captureWidth = profile.width
                captureHeight = profile.height
                captureFps = profile.fps
            } else {
                val oldWidth = captureWidth; val oldHeight = captureHeight; val oldFps = captureFps
                try {
                    camera.changeCaptureFormat(profile.width, profile.height, profile.fps)
                    captureWidth = profile.width; captureHeight = profile.height; captureFps = profile.fps
                } catch (changeError: Exception) {
                Log.w("RemoteCameraRTC", "Camera format update failed; recreating capturer", changeError)
                try {
                    val currentHelper = helper ?: throw IllegalStateException("カメラ補助情報がありません。")
                    val currentSource = videoSource ?: throw IllegalStateException("映像ソースがありません。")
                    camera.stopCapture()
                    val restarted = startCaptureWithFallback(Camera2Enumerator(context), selectedCameraId, currentHelper, currentSource, profile)
                    capturer = restarted.capturer
                    captureWidth = restarted.width; captureHeight = restarted.height; captureFps = restarted.fps
                    try { camera.dispose() } catch (disposeError: Exception) { Log.w("RemoteCameraRTC", "Old capturer disposal failed", disposeError) }
                    onState("カメラを再初期化して画質・FPS設定を反映しました")
                } catch (restartError: Exception) {
                    Log.e("RemoteCameraRTC", "Camera format recovery failed", restartError)
                    try { camera.startCapture(oldWidth, oldHeight, oldFps) }
                    catch (restoreError: Exception) { Log.e("RemoteCameraRTC", "Previous camera format could not be restored", restoreError) }
                    captureWidth = oldWidth; captureHeight = oldHeight; captureFps = oldFps
                    onState("画質・FPSの変更に失敗しました。以前の撮影設定を維持します。")
                }
                }
            }
        }
        val appliedFps = if (capturer != null && cameraEnabled) minOf(profile.fps, captureFps) else profile.fps
        videoSenders.values.forEach { sender ->
            try {
                val params = sender.parameters
                params.encodings.forEach { it.maxBitrateBps = profile.bitrate; it.maxFramerate = appliedFps }
                if (!sender.setParameters(params)) {
                    Log.w("RemoteCameraRTC", "Video sender rejected quality parameters")
                    onState("映像エンコード設定を受け付けませんでした。実際のFPS・通信量を確認してください。")
                }
            } catch (e: Exception) {
                Log.w("RemoteCameraRTC", "Could not change video bitrate", e)
                onState("映像ビットレート設定を反映できませんでした。")
            }
        }
    }

    @Synchronized
    private fun stopMedia() {
        if (torchEnabled) {
            try { setTorchEnabled(false) } catch (error: Exception) {
                Log.w("RemoteCameraRTC", "Camera teardown will release the torch", error)
            }
            torchEnabled = false
        }
        try { capturer?.stopCapture() } catch (_: Exception) {}
        try { capturer?.dispose() } catch (_: Exception) {}
        capturer = null
        cameraEnabled = true
        microphoneEnabled = true
        try { helper?.dispose() } catch (_: Exception) {}
        helper = null
        try { videoTrack?.dispose() } catch (_: Exception) {}
        videoTrack = null
        try { audioTrack?.setEnabled(false) } catch (_: Exception) {}
        try { audioTrack?.dispose() } catch (_: Exception) {}
        audioTrack = null
        try { videoSource?.dispose() } catch (_: Exception) {}
        videoSource = null
        try { audioSource?.dispose() } catch (_: Exception) {}
        audioSource = null
        try {
            val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            audio.isSpeakerphoneOn = false
            audio.mode = AudioManager.MODE_NORMAL
        } catch (error: Exception) {
            Log.w("RemoteCameraRTC", "Could not restore audio routing after stream cleanup", error)
        }
    }

    @Synchronized
    private fun releaseIdleResources() {
        stopMedia()
        try { factory?.dispose() } catch (error: Exception) {
            Log.w("RemoteCameraRTC", "PeerConnectionFactory release failed", error)
        }
        factory = null
        try { audioDeviceModule?.release() } catch (error: Exception) {
            Log.w("RemoteCameraRTC", "AudioDeviceModule release failed", error)
        }
        audioDeviceModule = null
        try { egl?.release() } catch (error: Exception) {
            Log.w("RemoteCameraRTC", "EGL release failed", error)
        }
        egl = null
    }

    @Synchronized
    fun dispose() {
        if (!disposed.compareAndSet(false, true)) return
        handshakeTimeoutJobs.values.forEach { it.cancel() }
        handshakeTimeoutJobs.clear()
        outgoingIceQueues.values.forEach { try { it.close() } catch (_: Exception) {} }
        outgoingIceQueues.clear()
        controlChannels.values.forEach { try { it.dispose() } catch (_: Exception) {} }
        controlChannels.clear()
        peers.values.forEach {
            try { it.close() } catch (_: Exception) {}
            try { it.dispose() } catch (_: Exception) {}
        }
        peers.clear()
        videoSenders.clear()
        remoteDescriptionReady.clear()
        pendingRemoteIce.clear()
        releaseIdleResources()
    }
}