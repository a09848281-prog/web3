package jp.a09848281.remotecamera

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.TrafficStats
import android.os.BatteryManager
import android.os.PowerManager
import android.os.Process
import java.net.NetworkInterface
import java.util.Collections
import android.os.Build
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

class MonitorService : Service() {
    companion object {
        const val ACTION_START = "jp.a09848281.remotecamera.START"
        const val ACTION_REFRESH_CODE = "jp.a09848281.remotecamera.REFRESH_CODE"
        const val ACTION_STOP = "jp.a09848281.remotecamera.STOP"
        const val ACTION_SCHEDULE = "jp.a09848281.remotecamera.SCHEDULE"
        const val ACTION_BLOCK_CONTROLLER = "jp.a09848281.remotecamera.BLOCK_CONTROLLER"
        const val EXTRA_SCHEDULED_START_AT_MS = "scheduled_start_at_ms"
        const val EXTRA_CONTROLLER_ID = "controller_id"
        const val ACTION_CODE = "jp.a09848281.remotecamera.CODE"
        const val EXTRA_GAS_URL = "gas_url"
        const val EXTRA_POLL_INTERVAL_SECONDS = "poll_interval_seconds"
        const val EXTRA_RUN_DURATION_SECONDS = "run_duration_seconds"
        const val EXTRA_CODE = "registration_code"
        const val EXTRA_DEVICE_ID = "device_id"
        private const val CHANNEL = "remote_camera_monitor"
        private const val NOTIFICATION_ID = 7301
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val prefs by lazy { getSharedPreferences(AppConfig.PREFS, Context.MODE_PRIVATE) }
    private var gasUrl = ""
    private var api: ApiClient? = null
    @Volatile private var rtc: RtcEngine? = null
    private val motionMonitorLock = Any()
    private var motionMonitorCamera: MotionMonitorCamera? = null
    private val rtcEngineLock = Any()
    private var ablySignal: AblySignalClient? = null
    private val seenAblyMessages = LinkedHashSet<String>()
    private data class PendingAblyIce(
        val replyChannel: String,
        val candidate: JSONObject,
        val receivedAtMs: Long
    )
    private val sessionReplyChannels = ConcurrentHashMap<String, String>()
    private val pendingAblyIce = ConcurrentHashMap<String, MutableList<PendingAblyIce>>()
    private val sessionViewerNames = ConcurrentHashMap<String, String>()
    @Volatile private var stopping = false
    private val lastViewerHeartbeatAtMs = ConcurrentHashMap<String, Long>()
    private var pollJob: Job? = null
    private var statusHeartbeatJob: Job? = null
    private var viewerHeartbeatWatchdogJob: Job? = null
    private var runLimitJob: Job? = null
    private var latestStartId: Int = 0
    private var locationJob: Job? = null
    private var afterSeq = 0
    @Volatile private var latestIceServers: JSONArray? = null
    private var connectedLocationEnabled = false
    private var idleLocationEnabled = false
    private var connectedInterval = 30L
    private var idleInterval = 300L
    private var currentQuality = "720"
    private var currentDataMode = "auto"
    private var currentFps = 20
    private var lastDevicePollAt = 0L
    private var lastAblyConnectAttemptAt = 0L
    private var lastLocationAttempt = 0L
    private var lastCodeRefresh = 0L
    private var pollIntervalSeconds = AppConfig.POLL_SECONDS
    private var trafficBaselineTx = -1L
    private var trafficBaselineRx = -1L
    private var lastTrafficTx = 0L
    private var lastTrafficRx = 0L
    private var lastTrafficAt = 0L
    private var lastNetworkError = ""
    private val apiReady = CompletableDeferred<Unit>()
    private var streamWakeLock: PowerManager.WakeLock? = null
    private var powerSaveActive = false
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var networkChangeJob: Job? = null
    private var networkRecoveryJob: Job? = null
    @Volatile private var networkRecoveryPending = false
    @Volatile private var lastNetworkSignature = ""
    @Volatile private var pairingAwaiting = true
    @Volatile private var flashAvailableCache: Boolean? = null

    override fun onCreate() {
        super.onCreate()
        registerNetworkCallback()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep the foreground service and its notification while the user removes the UI task.
        super.onTaskRemoved(rootIntent)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        latestStartId = startId
        val action = intent?.action
        if (action != ACTION_STOP) stopping = false
        val restoredAfterProcessDeath = intent == null && prefs.getBoolean("monitoringEnabled", false)
        if (intent == null && !restoredAfterProcessDeath) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (action == ACTION_STOP) {
            stopMonitoringNow(startId)
            return START_NOT_STICKY
        }
        if (action == ACTION_BLOCK_CONTROLLER) {
            notifyControllerBlocked(intent?.getStringExtra(EXTRA_CONTROLLER_ID).orEmpty())
            return START_STICKY
        }
        if (action == ACTION_SCHEDULE) return scheduleMonitoring(intent!!, startId)
        if (intent != null && action != ACTION_START && action != ACTION_REFRESH_CODE) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        gasUrl = intent?.getStringExtra(EXTRA_GAS_URL)
            ?: prefs.getString("gasUrl", "")
            ?: ""
        if (!gasUrl.startsWith("https://script.google.com/macros/s/") ||
            !gasUrl.endsWith("/exec") || gasUrl.contains("GAS_EXEC_URL_HERE") ||
            gasUrl.contains("PASTE_YOUR_DEPLOYMENT_ID")) {
            MonitorScheduleAlarms.cancel(this)
            prefs.edit().putBoolean("monitoringEnabled", false)
                .remove("scheduledStartAtMs").remove("scheduledEndAtMs").remove("runDeadlineAtMs").apply()
            stopSelf(startId)
            return START_NOT_STICKY
        }
        prefs.edit().putString("gasUrl", gasUrl).apply()
        val requestedPoll = intent?.getIntExtra(
            EXTRA_POLL_INTERVAL_SECONDS,
            prefs.getInt("pollIntervalSeconds", AppConfig.POLL_SECONDS.toInt())
        ) ?: prefs.getInt("pollIntervalSeconds", AppConfig.POLL_SECONDS.toInt())
        pollIntervalSeconds = requestedPoll.coerceIn(AppConfig.MIN_POLL_SECONDS,AppConfig.MAX_POLL_SECONDS).toLong()
        prefs.edit().putInt("pollIntervalSeconds",pollIntervalSeconds.toInt()).apply()
        if (intent == null) {
            val savedEndAt = prefs.getLong("scheduledEndAtMs", 0L)
            if (savedEndAt > 0L) {
                try {
                    startMonitoringForeground("監視予約を復元中")
                    MonitorScheduleAlarms.restore(this)
                    return START_STICKY
                } catch (error: Exception) {
                    Log.e("RemoteCameraService", "Could not restore scheduled alarms", error)
                    MonitorScheduleAlarms.cancel(this)
                    prefs.edit().putBoolean("monitoringEnabled", false)
                        .remove("scheduledStartAtMs").remove("scheduledEndAtMs").remove("runDeadlineAtMs").apply()
                    stopSelf(startId)
                    return START_NOT_STICKY
                }
            }
        }
        if (action == ACTION_START) {
            prefs.edit().remove("scheduledStartAtMs").apply()
            val runSeconds = intent?.getIntExtra(EXTRA_RUN_DURATION_SECONDS, 0) ?: 0
            val editor = prefs.edit()
            if (runSeconds > 0) editor.putLong("runDeadlineAtMs", System.currentTimeMillis() + runSeconds * 1000L)
            else editor.remove("runDeadlineAtMs")
            editor.apply()
        }
        val savedDeadline = prefs.getLong("runDeadlineAtMs", 0L)
        runLimitJob?.cancel()
        if (savedDeadline > 0L) {
            val remainingMs = savedDeadline - System.currentTimeMillis()
            if (remainingMs <= 0L) {
                stopMonitoringNow(startId)
                return START_NOT_STICKY
            }
            runLimitJob = scope.launch {
                delay(remainingMs)
                notifyState("設定された稼働時間に達したため自動停止しました")
                stopMonitoringNow(latestStartId)
            }
        }
        try { startMonitoringForeground() } catch(e:Exception) {
            Log.e("RemoteCameraService","Foreground startup rejected by Android",e)
            prefs.edit().putBoolean("monitoringEnabled",false).apply()
            stopSelf(startId)
            return START_NOT_STICKY
        }

        connectedLocationEnabled = prefs.getBoolean("connectedLocationEnabled", false)
        idleLocationEnabled = prefs.getBoolean("idleLocationEnabled", false)
        connectedInterval = prefs.getLong("connectedInterval", 30L).coerceIn(10L, 3600L)
        idleInterval = prefs.getLong("idleInterval", 300L).coerceIn(10L, 3600L)
        if (pollJob?.isActive != true) pollJob = scope.launch { pollLoop() }
        if (locationJob?.isActive != true) locationJob = scope.launch { locationLoop() }

        if (action == ACTION_REFRESH_CODE) {
            scope.launch {
                try {
                    withTimeout(30000L) { apiReady.await() }
                    refreshCode()
                } catch (e: Exception) {
                    notifyState("ペアリングコード再発行失敗：" + (e.message ?: "通信エラー"))
                }
            }
        }
        return START_STICKY
    }

    private fun scheduleMonitoring(intent: Intent, startId: Int): Int {
        gasUrl = intent.getStringExtra(EXTRA_GAS_URL) ?: prefs.getString("gasUrl", "").orEmpty()
        if (!gasUrl.startsWith("https://script.google.com/macros/s/") ||
            !gasUrl.endsWith("/exec") || gasUrl.contains("GAS_EXEC_URL_HERE") ||
            gasUrl.contains("PASTE_YOUR_DEPLOYMENT_ID")) {
            prefs.edit().putBoolean("monitoringEnabled", false)
                .remove("scheduledStartAtMs").remove("scheduledEndAtMs").remove("runDeadlineAtMs").apply()
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val startAt = intent.getLongExtra(EXTRA_SCHEDULED_START_AT_MS, 0L)
        val runSeconds = intent.getIntExtra(EXTRA_RUN_DURATION_SECONDS, 0)
        if (startAt <= 0L || runSeconds !in 1..86400) {
            prefs.edit().putBoolean("monitoringEnabled", false)
                .remove("scheduledStartAtMs").remove("scheduledEndAtMs").remove("runDeadlineAtMs").apply()
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val pollSeconds = intent.getIntExtra(EXTRA_POLL_INTERVAL_SECONDS, AppConfig.POLL_SECONDS.toInt())
            .coerceIn(AppConfig.MIN_POLL_SECONDS, AppConfig.MAX_POLL_SECONDS)
        prefs.edit()
            .putString("gasUrl", gasUrl)
            .putInt("pollIntervalSeconds", pollSeconds)
            .putBoolean("monitoringEnabled", true)
            .putLong("scheduledStartAtMs", startAt)
            .putLong("scheduledEndAtMs", startAt + runSeconds * 1000L)
            .putInt("runDurationSeconds", runSeconds)
            .remove("runDeadlineAtMs")
            .apply()
        try {
            MonitorScheduleAlarms.schedule(this, startAt, startAt + runSeconds * 1000L)
            startMonitoringForeground("監視予約中：開始時刻まで待機")
            notifyState("予約を保存しました。開始・終了はAndroidのアラームで管理します。")
            return START_STICKY
        } catch (error: Exception) {
            Log.e("RemoteCameraService", "Scheduled alarm registration failed", error)
            MonitorScheduleAlarms.cancel(this)
            prefs.edit().putBoolean("monitoringEnabled", false)
                .remove("scheduledStartAtMs").remove("scheduledEndAtMs").remove("runDeadlineAtMs").apply()
            stopSelf(startId)
            return START_NOT_STICKY
        }
    }

    private fun notifyControllerBlocked(controllerId: String) {
        if (controllerId.isBlank()) return
        scope.launch {
            val targets = sessionReplyChannels.entries
                .filter { it.value.endsWith(":" + controllerId) }
                .map { it.key to it.value }
            targets.forEach { (sessionId, replyChannel) ->
                try {
                    withContext(Dispatchers.IO) {
                        ablySignal?.publish(
                            replyChannel, sessionId, "blocked",
                            JSONObject().put("reason", "Android側でこのWeb端末がブロックされました。")
                        )
                    }
                } catch (error: Exception) {
                    Log.w("RemoteCameraService", "Could not notify blocked Web controller", error)
                }
                delay(120L)
                closeRtcViewerSession(sessionId)
            }
            notifyState("Web端末のブロックを反映しました")
        }
    }

    private fun startMonitoringForeground(text: String = "監視待機中（接続要求を確認しています）") {
        createChannel()
        prefs.edit().putBoolean("monitoringEnabled", true).apply()
        val notification = notification(text)
        if (Build.VERSION.SDK_INT >= 29) {
            var types = ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            val hasLocation = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED ||
                checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED
            if(hasLocation) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            startForeground(NOTIFICATION_ID,notification,types)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, "Remote Camera", NotificationManager.IMPORTANCE_LOW)
                    .apply { description = "遠隔監視の待機・接続状態を表示します。" }
            )
        }
    }

    private fun stopActionPendingIntent(): PendingIntent {
        val intent = Intent(this, MonitorService::class.java).setAction(ACTION_STOP)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PendingIntent.getForegroundService(this, 2, intent, flags)
        } else {
            PendingIntent.getService(this, 2, intent, flags)
        }
    }

    private fun notification(text: String): Notification {
        val pending = PendingIntent.getActivity(
            this, 1, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setContentTitle("Remote Camera")
            .setContentText(text)
            .setContentIntent(pending)
            .setCategory(Notification.CATEGORY_SERVICE)
            .addAction(android.R.drawable.ic_media_pause, "監視を停止", stopActionPendingIntent())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
    }

    private fun stopMonitoringNow(startId: Int) {
        stopping = true
        MonitorScheduleAlarms.cancel(this)
        prefs.edit().remove("scheduledStartAtMs").remove("scheduledEndAtMs").apply()
        runLimitJob?.cancel()
        runLimitJob = null
        pollJob?.cancel()
        pollJob = null
        locationJob?.cancel()
        locationJob = null
        // Send an explicit stop reason to every active viewer before closing
        // Ably. This prevents the viewer interpreting an intentional service
        // stop as a transient ICE failure and starting an automatic retry loop.
        sessionReplyChannels.toMap().forEach { (sessionId, replyChannel) ->
            try {
                ablySignal?.publish(
                    replyChannel, sessionId, "hangup",
                    JSONObject().put("reason", "android_stopped")
                )
            } catch (error: Exception) {
                Log.w("RemoteCameraService", "Could not notify viewer about Android stop", error)
            }
        }
        try { rtc?.setTorchEnabled(false) } catch (error: Exception) {
            Log.w("RemoteCameraService", "Torch will be released when the camera session closes", error)
        }
        disposeAllRtcSessions()
        releaseMotionMonitorCamera()
        statusHeartbeatJob?.cancel()
        statusHeartbeatJob = null
        try { ablySignal?.close() } catch (_: Exception) {}
        ablySignal = null
        updateStreamWakeLock(false)
        viewerHeartbeatWatchdogJob?.cancel()
        viewerHeartbeatWatchdogJob = null
        prefs.edit().putBoolean("monitoringEnabled", false)
            .putBoolean("viewerConnected", false).putBoolean("motionPushEnabled", false)
            .remove("runDeadlineAtMs").apply()
        broadcastCode("", prefs.getString("deviceId", "") ?: "")
        stopForeground(STOP_FOREGROUND_REMOVE)
        getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
        stopSelf(startId)
    }

    private fun disposeAllRtcSessions() {
        synchronized(rtcEngineLock) {
            pendingAblyIce.clear()
            sessionReplyChannels.clear()
            sessionViewerNames.clear()
            lastViewerHeartbeatAtMs.clear()
            val engine = rtc
            rtc = null
            engine?.dispose()
        }
        updateStreamWakeLock(false)
    }

    private fun syncMotionMonitorCamera() {
        // v3.4 removes unattended Push detection. Do not keep a second Camera2
        // instance alive while waiting; RTC opens the camera only after an offer.
        stopMotionMonitorCamera()
        prefs.edit().putBoolean("motionPushEnabled", false).apply()
    }

    private fun stopMotionMonitorCamera() {
        synchronized(motionMonitorLock) { motionMonitorCamera?.stop() }
    }

    private fun releaseMotionMonitorCamera() {
        synchronized(motionMonitorLock) {
            motionMonitorCamera?.release()
            motionMonitorCamera = null
        }
    }

    private fun notifyState(text: String) {
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(text))
    }

    private fun startStatusHeartbeat() {
        if (statusHeartbeatJob?.isActive == true) return
        statusHeartbeatJob = scope.launch {
            while (scope.isActive) {
                val client = ablySignal
                if (client != null) {
                    try {
                        client.publishDeviceStatus(true)
                    } catch (error: Exception) {
                        Log.d("RemoteCameraService", "Device status heartbeat could not be sent", error)
                    }
                }
                delay(10_000L)
            }
        }
    }

    private suspend fun pollLoop() {
        try {
            api = ApiClient(gasUrl)
            ensureDevice()
            syncMotionMonitorCamera()
            // Get ICE servers before the Ably inbox can receive the first offer.
            try {
                val deviceId = prefs.getString("deviceId", "") ?: ""
                val secret = prefs.getString("deviceSecret", "") ?: ""
                val bootstrap = api!!.call(
                    "device_poll",
                    JSONObject().put("deviceId", deviceId).put("deviceSecret", secret).put("afterSeq", afterSeq)
                )
                latestIceServers = bootstrap.optJSONArray("iceServers")
            } catch (bootstrapError: Exception) {
                Log.w("RemoteCameraService", "ICE bootstrap failed; public STUN remains available", bootstrapError)
            }
            if (!apiReady.isCompleted) apiReady.complete(Unit)
            while (scope.isActive) {
                if (ablySignal?.isTerminalFailure() == true) {
                    try { ablySignal?.close() } catch (_: Exception) {}
                    ablySignal = null
                    lastAblyConnectAttemptAt = 0L
                    notifyState("Ably接続を再初期化します")
                }
                if (ablySignal == null && System.currentTimeMillis() - lastAblyConnectAttemptAt >= 10_000L) {
                    lastAblyConnectAttemptAt = System.currentTimeMillis()
                    val cameraDeviceId = prefs.getString("deviceId", "") ?: ""
                    val cameraSecret = prefs.getString("deviceSecret", "") ?: ""
                    if (cameraDeviceId.isNotBlank() && cameraSecret.isNotBlank()) {
                        try {
                            val signalClient = AblySignalClient(api!!, cameraDeviceId, cameraSecret, ::handleAblySignal, ::notifyState)
                            signalClient.connect()
                            ablySignal = signalClient
                            startStatusHeartbeat()
                        } catch (error: Exception) {
                            Log.e("RemoteCameraService", "Ably signalling connection failed; retrying", error)
                            notifyState("Ably接続失敗：" + (error.message ?: "通信エラー") + "。再試行します")
                        }
                    }
                }
                val controlOpen = rtc?.hasOpenControlChannel() == true
                if (!controlOpen && (rtc?.peerCount() ?: 0) == 0) {
                    // Reset the app-wide traffic baseline only after the last
                    // viewer leaves, not whenever another viewer connects.
                    trafficBaselineTx = -1L
                    trafficBaselineRx = -1L
                    lastTrafficTx = 0L
                    lastTrafficRx = 0L
                    lastTrafficAt = 0L
                }
                if (controlOpen) {
                    // DataChannel carries all live controls and telemetry. Ably receives
                    // new viewer offers, so GAS polling is unnecessary while connected.
                    sendTelemetry()
                    delay(2000L)
                    continue
                }
                lastDevicePollAt = System.currentTimeMillis()
                try {
                    val deviceId = prefs.getString("deviceId", "") ?: ""
                    val secret = prefs.getString("deviceSecret", "") ?: ""
                    val response = api!!.call(
                        "device_poll",
                        JSONObject().put("deviceId", deviceId).put("deviceSecret", secret).put("afterSeq", afterSeq)
                    )
                    response.optJSONArray("iceServers")?.let { servers ->
                        latestIceServers = servers
                        rtc?.setIceServers(servers)
                    }
                    updateMonthlyUsage()
                    if (!response.optBoolean("registered", false)) {
                        pairingAwaiting = true
                        prefs.edit().putBoolean("serverPaired", false).apply()
                        // A controller can revoke pairing remotely. Stop media immediately on the next poll.
                        disposeAllRtcSessions()
                        syncMotionMonitorCamera()
                        val pairingCodeActive = response.optBoolean("pairingCodeActive", false)
                        // Respect the selected TTL, including unlimited codes. Refresh only when GAS says it expired.
                        if (!pairingCodeActive) refreshCode()
                        notifyState("Android端末の登録待ち：Webに8桁コードを入力")
                    } else {
                        val needsPairing = response.optBoolean("needsPairing", false)
                        pairingAwaiting = needsPairing
                        prefs.edit().putBoolean("serverPaired", !needsPairing).apply()
                        val codeActive = response.optBoolean("pairingCodeActive", false)
                        if (needsPairing) {
                            // No authenticated Web controller remains. Close any
                            // orphaned media session before issuing another code.
                            if (rtc != null) disposeAllRtcSessions()
                            // Keep 1-hour / 24-hour / unlimited codes stable; GAS reports false only after expiry.
                            if (!codeActive) refreshCode()
                        } else if (!codeActive && (prefs.getString("registrationCode", "") ?: "").isNotBlank()) {
                            prefs.edit().remove("registrationCode").apply()
                            broadcastCode("", deviceId)
                        }
                        // Live settings and commands are received only over RTC DataChannel.
                        // GAS remains a low-rate registration, pairing and revocation fallback.
                        afterSeq = maxOf(afterSeq, response.optInt("latestSeq", afterSeq))
                        prefs.edit().putInt("afterSeq", afterSeq).apply()
                        syncMotionMonitorCamera()
                        notifyState(if (rtc?.hasPeers() == true) "監視中・接続済み" else "監視待機中")
                    }
                } catch (e: Exception) {
                    Log.e("RemoteCameraService", "Polling iteration failed; foreground service remains active", e)
                    lastNetworkError=e.message ?: "Polling iteration failed"
                    if (rtc?.hasOpenControlChannel() == true) {
                        val diagnostic = networkInfo()
                            .put("androidVersion", Build.VERSION.RELEASE)
                            .put("apiLevel", Build.VERSION.SDK_INT)
                            .put("deviceModel", Build.MODEL ?: "Android")
                            .put("rtcControlChannelOpen", true)
                            .put("recentError", lastNetworkError)
                        rtc?.sendControlToOpenDataChannels(
                            JSONObject().put("type", "network_diagnostic").put("data", diagnostic)
                        )
                    }
                    notifyState("通信または接続処理に失敗しました。待機を継続して再試行します")
                }
                // Ably handles pairing and SDP/ICE signalling. Live controls use RTC DataChannel.
                // GAS remains a low-rate registration/revocation fallback.
                delay(if (rtc?.hasOpenControlChannel()==true) 250L else if (pairingAwaiting) 5000L else pollIntervalSeconds*1000L)
            }
        } catch (e: Exception) {
            Log.e("RemoteCameraService", "Initial GAS registration failed; retry will continue", e)
            lastNetworkError = e.message ?: "Initial GAS registration failed"
            notifyState("初期接続に失敗しました。5秒後に自動再試行します")
            // Keep apiReady pending so a manual pairing-code refresh can complete
            // after the retry succeeds instead of retaining a permanent failed Deferred.
            scope.launch {
                delay(5000L)
                if (scope.isActive && prefs.getBoolean("monitoringEnabled", false)) {
                    pollJob = scope.launch { pollLoop() }
                }
            }
        }
    }


    private fun onRtcConnectionState(sessionId:String,state:String) {
        when(state) {
            "DATA_CHANNEL_OPEN" -> {
                lastViewerHeartbeatAtMs[sessionId] = System.currentTimeMillis()
                startViewerHeartbeatWatchdog()
                updateStreamWakeLock(true)
                if (trafficBaselineTx < 0L || trafficBaselineRx < 0L) {
                    trafficBaselineTx=TrafficStats.getUidTxBytes(Process.myUid())
                    trafficBaselineRx=TrafficStats.getUidRxBytes(Process.myUid())
                    lastTrafficTx=0L;lastTrafficRx=0L;lastTrafficAt=System.currentTimeMillis()
                }
                notifyState("監視中・DataChannel直接通信")
                rtc?.sendCameraCapabilities(sessionId)
                if (lastNetworkError.isNotBlank()) {
                    val reason = lastNetworkError
                    scope.launch {
                        delay(250L)
                        sendNetworkDiagnostic(sessionId, reason)
                    }
                }
            }
            "FAILED","CLOSED","DISCONNECTED" -> {
                lastNetworkError="WebRTC ICE状態: "+state
                notifyState("RTC "+state+"：再接続を待機します")
                scope.launch {
                    delay(9000L)
                    synchronized(rtcEngineLock) {
                        val engine = rtc
                        if (engine != null && !engine.hasPeers()) {
                            engine.dispose()
                            if (rtc === engine) rtc = null
                            sessionViewerNames.clear()
                            sessionReplyChannels.clear()
                            prefs.edit().putBoolean("viewerConnected", false).apply()
                            broadcastCode("", prefs.getString("deviceId", "") ?: "")
                        }
                        updateStreamWakeLock(rtc?.hasPeers() == true)
                    }
                    syncMotionMonitorCamera()
                }
            }
            "SESSION_FAILED" -> scope.launch {
                // RtcEngine has already disposed this failed PeerConnection.
                // Remove only its controller metadata; other viewers can stay live.
                delay(100L)
                closeRtcViewerSession(sessionId)
                notifyState("切断したWeb端末のセッションを整理しました")
            }
        }
    }
    private fun startViewerHeartbeatWatchdog() {
        if (viewerHeartbeatWatchdogJob?.isActive == true) return
        viewerHeartbeatWatchdogJob = scope.launch {
            while (isActive) {
                delay(1000L)
                val now = System.currentTimeMillis()
                val expired = lastViewerHeartbeatAtMs.entries
                    .filter { now - it.value >= 15_000L }
                    .map { it.key to it.value }
                for ((sessionId, observedAt) in expired) {
                    // Compare-and-remove prevents a stale timeout check from closing
                    // a session which has already delivered a newer heartbeat.
                    if (!lastViewerHeartbeatAtMs.remove(sessionId, observedAt)) continue
                    val deviceId = prefs.getString("deviceId", "") ?: ""
                    val engine = rtc
                    if (engine == null || !engine.hasOpenControlChannel(sessionId)) {
                        closeRtcViewerSession(sessionId)
                        continue
                    }
                    Log.i("RemoteCameraService", "Viewer heartbeat timed out after 15 seconds: $sessionId")
                    closeRtcViewerSession(sessionId)
                    if ((rtc?.peerCount() ?: 0) == 0) {
                        prefs.edit().putBoolean("viewerConnected", false).apply()
                        broadcastCode("", deviceId)
                        notifyState("Web端末の応答が15秒ありません。映像を解放して監視待機中です。")
                    } else {
                        notifyState("応答がないWeb端末だけ切断しました。他のWeb端末は接続を継続します。")
                    }
                }
            }
        }
    }

    private fun closeRtcViewerSession(sessionId: String) {
        lastViewerHeartbeatAtMs.remove(sessionId)
        pendingAblyIce.remove(sessionId)
        var noViewersRemain = false
        synchronized(rtcEngineLock) {
            sessionReplyChannels.remove(sessionId)
            sessionViewerNames.remove(sessionId)
            val engine = rtc
            if (engine != null) engine.closeSession(sessionId)
            // PeerConnection state is authoritative; the viewer-name message may
            // arrive later than DATA_CHANNEL_OPEN on a newly joined second viewer.
            val viewersRemain = engine?.hasPeers() == true
            noViewersRemain = !viewersRemain
            prefs.edit().putBoolean("viewerConnected", viewersRemain).apply()
            if (!viewersRemain) broadcastCode("", prefs.getString("deviceId", "") ?: "")
            if (engine != null) {
                updateStreamWakeLock(viewersRemain)
                if (!viewersRemain) {
                    engine.dispose()
                    if (rtc === engine) rtc = null
                    updateStreamWakeLock(false)
                }
            }
        }
        // Re-open the low-resolution motion sampler only after WebRTC has released the camera.
        syncMotionMonitorCamera()
        if (noViewersRemain) notifyState("Web端末なし・監視待機中")
    }

    private fun queueOrApplyAblyIce(sessionId: String, replyChannel: String, candidate: JSONObject) {
        var overflow = false
        synchronized(rtcEngineLock) {
            if (stopping) return
            val activeReply = sessionReplyChannels[sessionId]
            if (activeReply != null && activeReply != replyChannel) return
            val engine = rtc
            if (activeReply == replyChannel && engine?.hasSession(sessionId) == true) {
                engine.addRemoteIceCandidate(sessionId, candidate)
                return
            }
            val nowMs = System.currentTimeMillis()
            pendingAblyIce.entries.toList().forEach { (pendingSession, entries) ->
                entries.removeAll { nowMs - it.receivedAtMs > 30_000L }
                if (entries.isEmpty()) pendingAblyIce.remove(pendingSession, entries)
            }
            val existing = pendingAblyIce[sessionId]
            if (existing == null && pendingAblyIce.size >= 3) {
                overflow = true
            } else {
                val queue = existing ?: mutableListOf<PendingAblyIce>().also {
                    pendingAblyIce[sessionId] = it
                }
                if (queue.size < 128) {
                    queue.add(PendingAblyIce(replyChannel, JSONObject(candidate.toString()), nowMs))
                } else {
                    overflow = true
                }
            }
        }
        if (overflow) {
            notifyState("ICE候補の一時保存上限に達しました。接続を停止して再試行してください。")
        }
    }

    private fun publishAblyErrorAndClear(sessionId: String, reason: String) {
        val target = sessionReplyChannels[sessionId] ?: return
        try {
            ablySignal?.publish(target, sessionId, "error", JSONObject().put("reason", reason.take(400)))
        } catch (error: Exception) {
            Log.w("RemoteCameraService", "Could not publish session error to controller", error)
        } finally {
            sessionReplyChannels.remove(sessionId, target)
            pendingAblyIce.remove(sessionId)
            lastViewerHeartbeatAtMs.remove(sessionId)
        }
    }

    private fun handleDataChannelMessage(sessionId:String,raw:String) {
        // Heartbeats are one-way liveness frames and do not need a command ACK.
        try {
            val heartbeat = JSONObject(raw)
            if (heartbeat.optString("type") == "heartbeat") {
                if (lastViewerHeartbeatAtMs.containsKey(sessionId) &&
                    rtc?.hasOpenControlChannel(sessionId) == true) {
                    lastViewerHeartbeatAtMs[sessionId] = System.currentTimeMillis()
                }
                return
            }
        } catch (_: Exception) { }
        scope.launch {
            var requestId=""
            try {
                val req=JSONObject(raw)
                if(req.optString("type")!="command")return@launch
                requestId=req.optString("requestId")
                val name=req.optString("command")
                val payload=req.optJSONObject("payload")?:JSONObject()
                val result=executeDataChannelCommand(sessionId,name,payload)
                rtc?.sendControl(sessionId,JSONObject().put("type","ack").put("requestId",requestId).put("ok",true).put("message",result))
                if (name == "torch" || name == "camera" || name == "camera_stream" || name == "microphone_stream") {
                    sendTelemetry()
                }
                if(name=="disconnect"){
                    delay(150L)
                    closeRtcViewerSession(sessionId)
                }
            } catch(e:Exception) {
                try{rtc?.sendControl(sessionId,JSONObject().put("type","ack").put("requestId",requestId).put("ok",false).put("message",e.message?:"命令を適用できませんでした"))}catch(_:Exception){}
                lastNetworkError="DataChannel命令エラー: "+(e.message?:"不明")
                sendNetworkDiagnostic(sessionId,lastNetworkError)
                notifyState("DataChannel命令エラー："+(e.message?:"不明"))
            }
        }
    }
    private suspend fun executeDataChannelCommand(sessionId:String,name:String,payload:JSONObject):String {
        when(name) {
            "camera" -> {
                val engine = rtc ?: error("WebRTCが終了しています。")
                val cameraId = payload.optString("cameraId", "")
                if (cameraId.isNotBlank() && cameraId != "back" && cameraId != "front") {
                    engine.selectCamera(cameraId)
                } else {
                    engine.switchCamera(payload.optString("facing", cameraId.ifBlank { "back" }))
                }
            }
            "torch" -> return setTorch(payload.optBoolean("enabled",false))
            "camera_stream" -> return (rtc ?: error("WebRTCが終了しています。")).setCameraEnabled(payload.optBoolean("enabled", true))
            "microphone_stream" -> return (rtc ?: error("WebRTCが終了しています。")).setMicrophoneEnabled(payload.optBoolean("enabled", true))
            "volume","speaker_volume" -> applySpeakerVolume(payload.optInt("percent", 70))
            "adaptive_quality" -> {
                if (!powerSaveActive) applyAdaptiveQuality(payload)
            }
            "quality","data_mode" -> applyVideoSettings(payload)
            "settings_update" -> applySettings(payload)
            "mic_noise" -> rtc?.setNoiseSuppressionLevel(payload.optInt("strength",70))
            "mic_sensitivity" -> rtc?.setMicSensitivity(payload.optInt("percent",70))
            "mic_gain" -> rtc?.setMicGain(payload.optInt("percent",100))
            "night_mode" -> rtc?.setNightMode(payload.optBoolean("enabled",false))
            "diagnostics" -> sendNetworkDiagnostic(sessionId)
            "location_once" -> requestLocation("manual")
            "viewer_info" -> {
                val viewerName = payload.optString("name", "Web閲覧端末")
                    .trim().take(48).ifBlank { "Web閲覧端末" }
                sessionViewerNames[sessionId] = viewerName
                val id = prefs.getString("deviceId", "") ?: ""
                prefs.edit().putString("lastViewerName", viewerName)
                    .putLong("lastViewerAtMs", System.currentTimeMillis())
                    .putBoolean("viewerConnected", true).apply()
                broadcastCode("", id)
            }
            "disconnect" -> return "切断要求を受信しました。"
            else -> error("未対応の命令："+name)
        }
        return "Androidで命令を受信しました。"
    }
    private fun networkInfo():JSONObject {
        val manager=getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        val network=manager.activeNetwork
        val caps=if(network!=null)manager.getNetworkCapabilities(network) else null
        val links=if(network!=null)manager.getLinkProperties(network) else null
        val transport=when {
            caps==null -> "オフライン"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "モバイル通信"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "その他"
        }
        val ips=try {
            val all=NetworkInterface.getNetworkInterfaces()
            if(all==null)emptyList<String>() else Collections.list(all).flatMap { nic ->
                Collections.list(nic.inetAddresses).filter{!it.isLoopbackAddress}.mapNotNull{it.hostAddress?.substringBefore("%")}
            }.distinct()
        } catch(_:Exception){emptyList<String>()}
        return JSONObject().put("transport",transport)
            .put("validated",caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)==true)
            .put("metered",manager.isActiveNetworkMetered)
            .put("signalStrengthDbm",if(Build.VERSION.SDK_INT>=29)caps?.signalStrength?:-1 else -1)
            .put("dnsServers",JSONArray((links?.dnsServers?:emptyList()).map{it.hostAddress}))
            .put("localIpAddresses",JSONArray(ips))
            .put("networkInterface",links?.interfaceName?:"")
    }
    private fun applyStreamVolume(audio: AudioManager, stream: Int, percent: Int) {
        val minimum = if (Build.VERSION.SDK_INT >= 28) audio.getStreamMinVolume(stream) else 0
        val maximum = audio.getStreamMaxVolume(stream)
        if (percent == 0) {
            audio.setStreamVolume(stream, minimum, 0)
            audio.adjustStreamVolume(stream, AudioManager.ADJUST_MUTE, 0)
        } else {
            audio.adjustStreamVolume(stream, AudioManager.ADJUST_UNMUTE, 0)
            val level = minimum + ((maximum - minimum) * percent / 100.0).toInt()
            audio.setStreamVolume(stream, level.coerceIn(minimum, maximum), 0)
        }
    }
    private fun applySpeakerVolume(percent: Int) {
        val audio = getSystemService(AUDIO_SERVICE) as AudioManager
        val value = percent.coerceIn(0, 100)
        try {
            audio.mode = AudioManager.MODE_IN_COMMUNICATION
            audio.isSpeakerphoneOn = true
            try { applyStreamVolume(audio, AudioManager.STREAM_VOICE_CALL, value) }
            catch (voiceError: Exception) {
                Log.w("RemoteCameraService", "Voice-call volume is not adjustable; trying media stream", voiceError)
                applyStreamVolume(audio, AudioManager.STREAM_MUSIC, value)
            }
            prefs.edit().putInt("speakerVolume", value).apply()
        } catch (error: Exception) {
            Log.w("RemoteCameraService", "Could not apply Web-to-Android speaker volume", error)
            throw IllegalStateException("Androidスピーカー音量を変更できません。端末の音量制限を確認してください。", error)
        }
    }

    private fun registerNetworkCallback() {
        try {
            val manager = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
            lastNetworkSignature = currentNetworkSignature()
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) = scheduleNetworkChangeCheck()
                override fun onLost(network: android.net.Network) = scheduleNetworkChangeCheck()
                override fun onCapabilitiesChanged(network: android.net.Network, networkCapabilities: NetworkCapabilities) = scheduleNetworkChangeCheck()
            }
            manager.registerDefaultNetworkCallback(callback)
            networkCallback = callback
        } catch (error: Exception) {
            Log.w("RemoteCameraService", "Network callback registration failed; RTC recovery remains active", error)
        }
    }

    private fun currentNetworkSignature(): String {
        val manager = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = manager.activeNetwork ?: return "offline"
        val capabilities = manager.getNetworkCapabilities(network)
        val links = manager.getLinkProperties(network)
        val transport = when {
            capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true -> "wifi"
            capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true -> "cellular"
            capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) == true -> "ethernet"
            else -> "other"
        }
        // Only inspect the active default route. Enumerating every NetworkInterface
        // also sees secondary/virtual adapters and can trigger false reconnects.
        val addresses = links?.linkAddresses
            ?.mapNotNull { it.address.hostAddress?.substringBefore("%") }
            ?.sorted()
            ?.joinToString(",")
            .orEmpty()
        return listOf(network.toString(), transport, links?.interfaceName.orEmpty(), addresses)
            .joinToString("|")
    }

    private fun scheduleNetworkChangeCheck() {
        networkChangeJob?.cancel()
        networkChangeJob = scope.launch {
            var candidate = currentNetworkSignature()
            var stableSamples = 0
            var stable = false
            for (attempt in 0 until 8) {
                delay(250L)
                val observed = currentNetworkSignature()
                if (observed == candidate) {
                    stableSamples++
                    if (stableSamples >= 2) { stable = true; break }
                } else { candidate = observed; stableSamples = 0 }
            }
            if (!stable) {
                Log.w("RemoteCameraService", "Network route did not stabilize during the first check")
                return@launch
            }
            if (candidate == lastNetworkSignature) return@launch
            lastNetworkSignature = candidate
            if (rtc?.hasPeers() != true) return@launch
            if (networkRecoveryJob?.isActive == true) { networkRecoveryPending = true; return@launch }
            networkRecoveryJob = scope.launch {
                do {
                    networkRecoveryPending = false
                    val sessions = sessionReplyChannels.toMap()
                    if (sessions.isEmpty() || rtc?.hasPeers() != true) break
                    lastNetworkError = "Android network path changed"
                    val info = networkInfo()
                    sessions.forEach { (sessionId, replyChannel) ->
                        scope.launch(Dispatchers.IO) {
                            try { ablySignal?.publish(replyChannel, sessionId, "network_changed",
                                JSONObject().put("transport", info.optString("transport"))) }
                            catch (error: Exception) { Log.w("RemoteCameraService", "Network handover signal failed", error) }
                        }
                    }
                    delay(900L)
                    sessions.forEach { (sessionId, replyChannel) ->
                        if (sessionReplyChannels[sessionId] == replyChannel) closeRtcViewerSession(sessionId)
                    }
                    delay(600L)
                    val latest = currentNetworkSignature()
                    if (latest != lastNetworkSignature) { lastNetworkSignature = latest; networkRecoveryPending = true }
                } while (networkRecoveryPending && scope.isActive)
                updateStreamWakeLock(rtc?.hasPeers() == true)
                notifyState("回線変更を検出しました。新しい経路で再接続します。")
            }
        }
    }
    private fun updateStreamWakeLock(active: Boolean) {
        try {
            val power = getSystemService(POWER_SERVICE) as PowerManager
            if (active) {
                var lock = streamWakeLock
                if (lock == null) {
                    lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, packageName + ":remote-camera-stream")
                    lock.setReferenceCounted(false)
                    streamWakeLock = lock
                }
                if (!lock.isHeld) lock.acquire()
            } else {
                streamWakeLock?.let { if (it.isHeld) it.release() }
            }
        } catch (error: Exception) {
            Log.w("RemoteCameraService", "Could not update stream wake lock", error)
        }
    }

    @Synchronized
    private fun setTorch(enabled: Boolean): String {
        val engine = rtc ?: error("先にAndroidカメラを起動してWebRTC接続してください。")
        return engine.setTorchEnabled(enabled)
    }

    private fun sendNetworkDiagnostic(sessionId:String,reason:String=lastNetworkError) {
        val data=networkInfo().put("androidVersion",Build.VERSION.RELEASE).put("apiLevel",Build.VERSION.SDK_INT)
            .put("deviceModel",Build.MODEL?:"Android").put("rtcControlChannelOpen",rtc?.hasOpenControlChannel()==true)
            .put("recentError",reason)
        rtc?.sendControl(sessionId,JSONObject().put("type","network_diagnostic").put("data",data))
        lastNetworkError=""
    }
    private fun updateMonthlyUsage(): JSONObject {
        val monthId=SimpleDateFormat("yyyy-MM",Locale.US).format(Date())
        val txNow=TrafficStats.getUidTxBytes(Process.myUid())
        val rxNow=TrafficStats.getUidRxBytes(Process.myUid())
        val savedMonth=prefs.getString("usageMonthId","") ?: ""
        var monthTx=prefs.getLong("usageMonthTx",0L)
        var monthRx=prefs.getLong("usageMonthRx",0L)
        if(savedMonth!=monthId){
            monthTx=0L;monthRx=0L
            prefs.edit().putString("usageMonthId",monthId)
                .putLong("usageLastRawTx",txNow.coerceAtLeast(0L))
                .putLong("usageLastRawRx",rxNow.coerceAtLeast(0L))
                .putLong("usageMonthTx",0L).putLong("usageMonthRx",0L).apply()
        }else if(txNow>=0L&&rxNow>=0L){
            val previousTx=prefs.getLong("usageLastRawTx",txNow)
            val previousRx=prefs.getLong("usageLastRawRx",rxNow)
            val deltaTx=if(txNow>=previousTx)txNow-previousTx else txNow
            val deltaRx=if(rxNow>=previousRx)rxNow-previousRx else rxNow
            monthTx+=deltaTx.coerceAtLeast(0L);monthRx+=deltaRx.coerceAtLeast(0L)
            prefs.edit().putLong("usageLastRawTx",txNow).putLong("usageLastRawRx",rxNow)
                .putLong("usageMonthTx",monthTx).putLong("usageMonthRx",monthRx).apply()
        }
        val total=if(txNow<0L||rxNow<0L)-1L else monthTx+monthRx
        return JSONObject().put("monthId",monthId)
            .put("monthlyTxBytes",if(txNow<0L)-1L else monthTx)
            .put("monthlyRxBytes",if(rxNow<0L)-1L else monthRx)
            .put("monthlyTotalBytes",total)
    }

    private fun sendTelemetry() {
        val uid=Process.myUid()
        val txNow=TrafficStats.getUidTxBytes(uid);val rxNow=TrafficStats.getUidRxBytes(uid)
        if(trafficBaselineTx<0&&txNow>=0)trafficBaselineTx=txNow
        if(trafficBaselineRx<0&&rxNow>=0)trafficBaselineRx=rxNow
        val tx=if(txNow>=0&&trafficBaselineTx>=0)(txNow-trafficBaselineTx).coerceAtLeast(0L) else -1L
        val rx=if(rxNow>=0&&trafficBaselineRx>=0)(rxNow-trafficBaselineRx).coerceAtLeast(0L) else -1L
        val now=System.currentTimeMillis();val elapsed=if(lastTrafficAt>0)(now-lastTrafficAt).coerceAtLeast(1L) else 2000L
        val txSpeed=if(tx>=0)((tx-lastTrafficTx).coerceAtLeast(0L)*1000L/elapsed) else -1L
        val rxSpeed=if(rx>=0)((rx-lastTrafficRx).coerceAtLeast(0L)*1000L/elapsed) else -1L
        lastTrafficTx=tx.coerceAtLeast(0L);lastTrafficRx=rx.coerceAtLeast(0L);lastTrafficAt=now
        val battery=getSystemService(BATTERY_SERVICE) as BatteryManager
        val percent=battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        val intent=registerReceiver(null,android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val rawTemp=intent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE,-1)?:-1
        val temp=if(rawTemp>=0)rawTemp/10.0 else -1.0
        val batteryStatus=intent?.getIntExtra(BatteryManager.EXTRA_STATUS,BatteryManager.BATTERY_STATUS_UNKNOWN)
            ?: BatteryManager.BATTERY_STATUS_UNKNOWN
        val charging=batteryStatus==BatteryManager.BATTERY_STATUS_CHARGING || batteryStatus==BatteryManager.BATTERY_STATUS_FULL
        val thermal=if(Build.VERSION.SDK_INT>=29)(getSystemService(POWER_SERVICE) as PowerManager).currentThermalStatus else -1
        val shouldReduceLoad = (percent in 0..15) || (thermal >= PowerManager.THERMAL_STATUS_SEVERE)
        if (shouldReduceLoad && rtc != null && !powerSaveActive) {
            powerSaveActive = true
            applyVideoSettings(JSONObject())
            notifyState("バッテリー・温度保護：映像を低負荷設定にしました")
        } else if (!shouldReduceLoad && powerSaveActive) {
            powerSaveActive = false
            applyVideoSettings(JSONObject())
            notifyState("端末温度・バッテリーが回復したため映像設定を戻しました")
        }
        val flashAvailable = flashAvailableCache ?: try {
            val cameraManager = getSystemService(CAMERA_SERVICE) as CameraManager
            cameraManager.cameraIdList.any { cameraId ->
                val chars = cameraManager.getCameraCharacteristics(cameraId)
                chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK &&
                    chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            }.also { flashAvailableCache = it }
        } catch (error: Exception) {
            Log.w("RemoteCameraService", "Could not query flash availability", error)
            false.also { flashAvailableCache = it }
        }
        val monthly=updateMonthlyUsage()
        val data=JSONObject().put("type","telemetry").put("txBytesSinceConnect",tx).put("rxBytesSinceConnect",rx)
            .put("monthId",monthly.optString("monthId"))
            .put("monthlyTxBytes",monthly.optLong("monthlyTxBytes",-1L))
            .put("monthlyRxBytes",monthly.optLong("monthlyRxBytes",-1L))
            .put("monthlyTotalBytes",monthly.optLong("monthlyTotalBytes",-1L))
            .put("txBytesPerSecond",txSpeed).put("rxBytesPerSecond",rxSpeed).put("batteryPercent",percent)
            .put("batteryCharging",charging).put("batteryTempC",temp).put("thermalStatus",thermal)
            .put("androidVersion",Build.VERSION.RELEASE).put("deviceModel",Build.MODEL ?: "Android")
            .put("cameraFacing",rtc?.currentCameraFacing() ?: "未接続")
            .put("cameraId",rtc?.currentCameraId() ?: "")
            .put("cameraEnabled",rtc?.isCameraEnabled() == true)
            .put("microphoneEnabled",rtc?.isMicrophoneEnabled() == true)
            .put("flashAvailable",flashAvailable).put("flashEnabled",rtc?.isTorchEnabled() == true)
            .put("videoTargetFps",rtc?.currentTargetFps() ?: -1)
            .put("videoCaptureFps",rtc?.currentCaptureFps() ?: -1)
            .put("videoCaptureSize",rtc?.currentCaptureSize() ?: "")
            .put("videoTargetBitrateBps",rtc?.currentTargetBitrateBps() ?: -1)
            .put("microphoneMode",prefs.getString("micMode","ambient") ?: "ambient")
            .put("network",networkInfo())
        rtc?.sendControlToOpenDataChannels(data)
    }

    private suspend fun ensureDevice() {
        var id = prefs.getString("deviceId", "") ?: ""
        var secret = prefs.getString("deviceSecret", "") ?: ""
        if (id.isBlank() || secret.isBlank()) {
            id = UUID.randomUUID().toString()
            val response = api!!.call("device_begin", JSONObject()
                .put("deviceId", id)
                .put("deviceName", Build.MODEL ?: "Android")
                .put("codeTtlMinutes", prefs.getInt("pairingCodeTtlMinutes", 10)))
            secret = response.getString("deviceSecret")
            prefs.edit().putString("deviceId", id).putString("deviceSecret", secret)
                .putBoolean("serverPaired", false).putInt("afterSeq", 0).apply()
            afterSeq = 0
            showPairingCode(response.optString("registrationCode"), id, response.optString("expiresAt"))
        } else {
            afterSeq = prefs.getInt("afterSeq", 0)
            val saved = prefs.getString("registrationCode", "") ?: ""
            if (saved.isNotBlank()) broadcastCode(saved, id)
        }
    }

    private suspend fun refreshCode() {
        val response = api!!.call(
            "device_refresh_code",
            JSONObject().put("deviceId", prefs.getString("deviceId", ""))
                .put("deviceSecret", prefs.getString("deviceSecret", ""))
                .put("codeTtlMinutes", prefs.getInt("pairingCodeTtlMinutes", 10))
        )
        showPairingCode(response.optString("registrationCode"), prefs.getString("deviceId", "") ?: "", response.optString("expiresAt"))
    }

    private fun showPairingCode(code: String, id: String, expiresAtIso: String) {
        lastCodeRefresh = System.currentTimeMillis()
        val ttlMinutes = prefs.getInt("pairingCodeTtlMinutes", 10).coerceIn(0, 1440)
        val expiresAtMs = if (ttlMinutes == 0) 0L else try {
            java.time.Instant.parse(expiresAtIso).toEpochMilli()
        } catch (error: Exception) {
            Log.w("RemoteCameraService", "Could not parse server pairing-code expiry; using local estimate", error)
            lastCodeRefresh + ttlMinutes * 60_000L
        }
        val issuedAtMs = lastCodeRefresh
        prefs.edit()
            .putString("registrationCode", code)
            .putLong("codeRefreshedAt", lastCodeRefresh)
            .putLong("codeIssuedAtMs", issuedAtMs)
            .putLong("codeExpiresAtMs", expiresAtMs)
            .putString("codeExpiryMode", if (expiresAtMs == 0L) "unlimited" else "timed")
            .apply()
        broadcastCode(code, id)
        notifyState("端末登録待ち：8桁コードをWebへ入力")
    }

    private fun broadcastCode(code: String, id: String) {
        sendBroadcast(
            Intent(ACTION_CODE).setPackage(packageName)
                .putExtra(EXTRA_CODE, code).putExtra(EXTRA_DEVICE_ID, id)
        )
    }

    private fun applyVideoSettings(settings: JSONObject, resetAdaptive: Boolean = false) {
        val requestedQuality = settings.optString(
            "quality", prefs.getString("requestedQuality", "720") ?: "720"
        )
        val requestedDataMode = settings.optString(
            "dataMode", prefs.getString("requestedDataMode", "auto") ?: "auto"
        )
        val previousQuality = prefs.getString("requestedQuality", "720") ?: "720"
        val previousDataMode = prefs.getString("requestedDataMode", "auto") ?: "auto"
        val previousFps = prefs.getInt("fps", 24).coerceIn(10, 60)
        val requestedFps = settings.optInt("fps", previousFps).coerceIn(10, 60)
        val requestChanged = requestedQuality != previousQuality || requestedDataMode != previousDataMode || requestedFps != previousFps
        val resetAdaptiveState = requestChanged || resetAdaptive
        val editor = prefs.edit()
            .putString("requestedQuality", requestedQuality)
            .putString("requestedDataMode", requestedDataMode)
            .putInt("fps", requestedFps)
        if (resetAdaptiveState) {
            editor.remove("adaptiveQuality")
                .remove("adaptiveDataMode")
                .remove("adaptiveFps")
        }
        editor.apply()

        currentQuality = if (requestedQuality == "auto") {
            if (resetAdaptiveState) "720" else prefs.getString("adaptiveQuality", "720") ?: "720"
        } else requestedQuality
        currentDataMode = if (requestedDataMode == "auto") {
            if (resetAdaptiveState) "auto" else prefs.getString("adaptiveDataMode", "auto") ?: "auto"
        } else requestedDataMode
        val automatic = requestedQuality == "auto" || requestedDataMode == "auto"
        currentFps = if (automatic && !resetAdaptiveState) {
            minOf(prefs.getInt("adaptiveFps", requestedFps).coerceIn(10, 60), requestedFps)
        } else requestedFps
        if (powerSaveActive) {
            currentQuality = "360"
            currentDataMode = "ultra"
            currentFps = 10
        }
        rtc?.setQuality(currentQuality, currentDataMode, currentFps)
    }

    private fun applyAdaptiveQuality(payload: JSONObject) {
        if (powerSaveActive) return
        val requestedQuality = prefs.getString("requestedQuality", "720") ?: "720"
        val requestedDataMode = prefs.getString("requestedDataMode", "auto") ?: "auto"
        val autoQuality = requestedQuality == "auto"
        val autoDataMode = requestedDataMode == "auto"

        val quality = payload.optString("quality", currentQuality)
        val dataMode = payload.optString("dataMode", currentDataMode)
        val allowedQuality = setOf("360", "480", "720", "1080")
        val allowedMode = setOf("auto", "ultra", "save", "standard", "high")
        if (quality !in allowedQuality || dataMode !in allowedMode) {
            throw IllegalArgumentException("自動画質の指定が不正です。")
        }
        // FPS stabilization is independent from the resolution/data-mode auto
        // switches. A manually selected 720p/standard profile can still lower
        // FPS under load and restore the user's requested FPS after recovery.
        val requestedFps = prefs.getInt("fps", 24).coerceIn(10, 60)
        val fps = minOf(payload.optInt("fps", currentFps).coerceIn(10, 60), requestedFps)
        currentQuality = if (autoQuality) quality else requestedQuality
        currentDataMode = if (autoDataMode) dataMode else requestedDataMode
        currentFps = fps
        prefs.edit()
            .putString("adaptiveQuality", quality)
            .putString("adaptiveDataMode", dataMode)
            .putInt("adaptiveFps", fps)
            .apply()
        rtc?.setQuality(currentQuality, currentDataMode, currentFps)
    }

    private fun applySettings(settings: JSONObject) {
        connectedLocationEnabled=settings.optBoolean("connectedLocationEnabled",connectedLocationEnabled)
        idleLocationEnabled=settings.optBoolean("idleLocationEnabled",idleLocationEnabled)
        connectedInterval=settings.optLong("connectedInterval",connectedInterval).coerceIn(10,3600)
        idleInterval=settings.optLong("idleInterval",idleInterval).coerceIn(10,3600)
        val speakerVolume=settings.optInt("speakerVolume",prefs.getInt("speakerVolume",70)).coerceIn(0,100)
        val micMode=if(settings.optString("micMode",prefs.getString("micMode","ambient")?:"ambient")=="voice")"voice" else "ambient"
        prefs.edit().putBoolean("connectedLocationEnabled",connectedLocationEnabled)
            .putBoolean("idleLocationEnabled",idleLocationEnabled)
            .putLong("connectedInterval",connectedInterval).putLong("idleInterval",idleInterval)
            .putInt("speakerVolume",speakerVolume).putString("micMode",micMode)
            .putBoolean("motionPushEnabled",false).apply()
        applyVideoSettings(settings, settings.optBoolean("resetAdaptive", false))
        applySpeakerVolume(speakerVolume)
        syncMotionMonitorCamera()
    }

    private fun handleAblySignal(message: JSONObject) {
        try {
            if (stopping) return
            if (message.optInt("protocolVersion", 0) != 3) return
            val expectedDeviceId = prefs.getString("deviceId", "") ?: ""
            if (message.optString("deviceId") != expectedDeviceId) return
            if (message.optString("senderId") == "camera-$expectedDeviceId") return
            val now = System.currentTimeMillis()
            val timestamp = message.optLong("timestamp", 0L)
            val expiresAt = message.optLong("expiresAt", 0L)
            if (timestamp <= 0L || expiresAt <= now || expiresAt - timestamp > 30_000L || timestamp > now + 30_000L) return
            val messageId = message.optString("messageId", "")
            if (messageId.isBlank()) return
            synchronized(seenAblyMessages) {
                if (seenAblyMessages.contains(messageId)) return
                seenAblyMessages.add(messageId)
                while (seenAblyMessages.size > 500) seenAblyMessages.remove(seenAblyMessages.first())
            }
            val sessionId = message.optString("sessionId", "")
            if (sessionId.isBlank()) return
            val replyChannel = message.optString("replyChannel", "")
            val channelPrefix = "camera:$expectedDeviceId:to-controller:"
            if (!replyChannel.startsWith(channelPrefix)) return
            val controllerId = replyChannel.removePrefix(channelPrefix)
            if (!controllerId.matches(Regex("[A-Za-z0-9-]{20,64}"))) return
            if (message.optString("senderId") != "controller-$controllerId") return
            if (message.optString("_ablyClientId") != "controller-$controllerId") return
            val payload = message.optJSONObject("payload") ?: JSONObject()
            when (message.optString("messageType")) {
                "paired" -> {
                    if (payload.optString("controllerId") != controllerId) return
                    pairingAwaiting = false
                    prefs.edit().putBoolean("serverPaired", true)
                        .putBoolean("viewerConnected", false)
                        .putString("lastViewerName", "Web閲覧端末")
                        .remove("registrationCode").remove("codeExpiresAtMs")
                        .remove("codeExpiryMode").apply()
                    broadcastCode("", expectedDeviceId)
                    notifyState("Web端末とのペアリングが完了しました")
                }
                "unpair" -> scope.launch {
                    try {
                        disposeAllRtcSessions()
                        prefs.edit().putBoolean("serverPaired", false)
                            .putBoolean("viewerConnected", false).apply()
                        broadcastCode("", prefs.getString("deviceId", "") ?: "")
                        releaseMotionMonitorCamera()
                        notifyState("Web端末からペアリング解除を受信しました")
                        delay(1200L)
                        try { refreshCode() } catch (refreshError: Exception) {
                            Log.w("RemoteCameraService", "Pairing code refresh after unpair failed", refreshError)
                        }
                    } catch (error: Exception) {
                        Log.w("RemoteCameraService", "Realtime unpair cleanup failed", error)
                        notifyState("解除処理に失敗しました：" + (error.message ?: "通信エラー"))
                    }
                }
                "offer" -> {
                    // Register the response channel synchronously before launching
                    // expensive camera/SDP setup. ICE events can arrive immediately
                    // after the offer on the Ably subscription callback.
                    val accepted = synchronized(rtcEngineLock) {
                        if (stopping) {
                            false
                        } else {
                            val existing = sessionReplyChannels[sessionId]
                            if (existing != null && existing != replyChannel) {
                                false
                            } else {
                                sessionReplyChannels[sessionId] = replyChannel
                                true
                            }
                        }
                    }
                    if (!accepted) return
                    scope.launch {
                        try {
                            if (stopping) return@launch
                            stopMotionMonitorCamera()
                            val cameraGranted = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                            val micGranted = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                            if (!cameraGranted || !micGranted) {
                                val reason = "カメラ・マイクの権限を確認してください"
                                publishAblyErrorAndClear(sessionId, reason)
                                syncMotionMonitorCamera()
                                notifyState("接続できません：" + reason)
                                return@launch
                            }
                            val description = payload.optJSONObject("description")
                                ?: throw IllegalArgumentException("SDP Offerがありません。")
                            val sdp = description.optString("sdp", "")
                            if (description.optString("type") != "offer" || sdp.isBlank()) {
                                throw IllegalArgumentException("SDP Offerの形式が正しくありません。")
                            }
                            if (!Regex("(?im)^a=fingerprint:sha-(256|384|512)\\s+").containsMatchIn(sdp)) {
                                throw IllegalArgumentException("DTLS暗号化フィンガープリントのないSDP Offerを拒否しました。")
                            }
                            val started = synchronized(rtcEngineLock) {
                                if (stopping || sessionReplyChannels[sessionId] != replyChannel) {
                                    pendingAblyIce.remove(sessionId)
                                    sessionReplyChannels.remove(sessionId, replyChannel)
                                    false
                                } else {
                                    if (rtc == null) {
                                        val currentApi = api ?: throw IllegalStateException("GAS APIが未初期化です。")
                                        val id = prefs.getString("deviceId", "") ?: return@launch
                                        val secret = prefs.getString("deviceSecret", "") ?: return@launch
                                        rtc = RtcEngine(
                                            this@MonitorService, currentApi, id, secret, scope, ::notifyState,
                                            onDataChannelMessage = ::handleDataChannelMessage,
                                            onConnectionState = ::onRtcConnectionState,
                                            microphoneMode = prefs.getString("micMode", "ambient") ?: "ambient",
                                            onSignal = { sid, type, data ->
                                                val target = sessionReplyChannels[sid]
                                                    ?: throw IllegalStateException("RTC応答先セッションがありません。")
                                                val client = ablySignal
                                                    ?: throw IllegalStateException("Ablyシグナリングが切断されています。")
                                                try {
                                                    client.publish(target, sid, type, data)
                                                } catch (error: Exception) {
                                                    notifyState("Ably応答送信失敗：" + (error.message ?: type))
                                                    throw error
                                                } finally {
                                                    if (type == "error") {
                                                        sessionReplyChannels.remove(sid, target)
                                                        pendingAblyIce.remove(sid)
                                                    }
                                                }
                                            }
                                        )
                                    }
                                    val engine = rtc ?: throw IllegalStateException("RTC engineを初期化できません。")
                                    engine.setIceServers(latestIceServers)
                                    engine.setNoiseSuppressionLevel(prefs.getInt("micNoise", 70))
                                    engine.setMicSensitivity(prefs.getInt("micSensitivity", 70))
                                    engine.setMicGain(prefs.getInt("micGain", 100))
                                    engine.setNightMode(prefs.getBoolean("nightMode", false))
                                    engine.handleOffer(sessionId, sdp)
                                    engine.setQuality(currentQuality, currentDataMode, currentFps)

                                    // Candidates that arrived before the peer existed are
                                    // transferred after createPeerConnection; RtcEngine
                                    // retains them until setRemoteDescription succeeds.
                                    val nowMs = System.currentTimeMillis()
                                    val queued = pendingAblyIce.remove(sessionId).orEmpty()
                                    queued.filter {
                                        it.replyChannel == replyChannel &&
                                            nowMs - it.receivedAtMs in 0..30_000L
                                    }.forEach { item ->
                                        engine.addRemoteIceCandidate(sessionId, item.candidate)
                                    }
                                    true
                                }
                            }
                            if (started) notifyState("Ably経由で接続要求を受信しました")
                        } catch (error: Exception) {
                            Log.e("RemoteCameraService", "Ably offer processing failed", error)
                            publishAblyErrorAndClear(sessionId, error.message ?: "接続開始に失敗しました")
                            if (!stopping) {
                                syncMotionMonitorCamera()
                                notifyState("接続開始に失敗しました：" + (error.message ?: "詳細不明"))
                            }
                        }
                    }
                }
                "ice" -> {
                    payload.optJSONObject("candidate")?.let {
                        queueOrApplyAblyIce(sessionId, replyChannel, it)
                    }
                }
                "hangup" -> {
                    if (sessionReplyChannels[sessionId] != replyChannel) return
                    closeRtcViewerSession(sessionId)
                }
            }
        } catch (error: Exception) {
            Log.w("RemoteCameraService", "Invalid Ably signalling envelope", error)
        }
    }

    private suspend fun locationLoop() {
        while (scope.isActive) {
            try {
                val connected = rtc?.hasPeers() == true
                val enabled = if (connected) connectedLocationEnabled else idleLocationEnabled
                val interval = (if (connected) connectedInterval else idleInterval) * 1000L
                if (enabled && System.currentTimeMillis() - lastLocationAttempt >= interval) {
                    requestLocation(if (connected) "connected" else "background")
                }
            } catch (_: Exception) {}
            delay(5000)
        }
    }

    private suspend fun requestLocation(mode: String) {
        val granted = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            notifyState("位置情報の権限がありません")
            return
        }
        val manager = getSystemService(LOCATION_SERVICE) as LocationManager
        val provider = when {
            manager.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
            manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
            else -> {
                notifyState("GPS・ネットワーク位置情報が無効です")
                return
            }
        }
        lastLocationAttempt = System.currentTimeMillis()
        val cached = try { manager.getLastKnownLocation(provider) } catch (_: SecurityException) { null }
        if (cached != null && System.currentTimeMillis() - cached.time < 120000L) {
            saveLocation(cached, mode)
            return
        }
        try {
            val listener = object : LocationListener {
                override fun onLocationChanged(location: Location) {
                    scope.launch { saveLocation(location, mode) }
                    try { manager.removeUpdates(this) } catch (_: Exception) {}
                }
            }
            manager.requestSingleUpdate(provider, listener, Looper.getMainLooper())
            notifyState("位置情報を取得中")
        } catch (e: Exception) {
            notifyState("位置情報取得失敗：設定・権限を確認")
        }
    }

    private suspend fun saveLocation(location: Location, mode: String) {
        try {
            api?.call("add_location", JSONObject()
                .put("deviceId", prefs.getString("deviceId", ""))
                .put("deviceSecret", prefs.getString("deviceSecret", ""))
                .put("lat", location.latitude).put("lng", location.longitude)
                .put("accuracy", location.accuracy.toDouble()).put("timestamp", location.time)
                .put("mode", mode))
            lastLocationAttempt = System.currentTimeMillis()
            notifyState("位置情報を保存しました")
        } catch (_: Exception) {
            notifyState("位置情報送信失敗")
        }
    }

    override fun onDestroy() {
        networkChangeJob?.cancel()
        networkRecoveryJob?.cancel()
        try {
            val manager = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
            networkCallback?.let { manager.unregisterNetworkCallback(it) }
        } catch (error: Exception) {
            Log.w("RemoteCameraService", "Network callback cleanup failed", error)
        }
        networkCallback = null
        runLimitJob?.cancel()
        pollJob?.cancel()
        statusHeartbeatJob?.cancel()
        statusHeartbeatJob = null
        viewerHeartbeatWatchdogJob?.cancel()
        viewerHeartbeatWatchdogJob = null
        lastViewerHeartbeatAtMs.clear()
        locationJob?.cancel()
        stopping = true
        disposeAllRtcSessions()
        try { ablySignal?.close() } catch (_: Exception) {}
        ablySignal = null
        try { updateStreamWakeLock(false) } catch (_: Exception) {}
        releaseMotionMonitorCamera()
        scope.cancel()
        super.onDestroy()
    }
}