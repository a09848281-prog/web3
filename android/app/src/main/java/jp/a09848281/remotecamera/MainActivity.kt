package jp.a09848281.remotecamera

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.graphics.Bitmap
import android.util.Base64
import android.view.View
import android.view.Gravity
import android.text.InputType
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ImageView
import android.widget.TextView
import android.widget.ScrollView
import android.widget.Toast
import androidx.core.content.ContextCompat
import kotlinx.coroutines.*
import org.json.JSONObject
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var status: TextView
    private lateinit var codeView: TextView
    private lateinit var qrImageView: ImageView
    private lateinit var startButton: Button
    private lateinit var refreshCodeButton: Button
    private lateinit var stopButton: Button
    private lateinit var pollIntervalInput: EditText
    private lateinit var startDelayInput: EditText
    private lateinit var runDurationInput: EditText
    private var scheduleJob: Job? = null
    private var gasUrl = ""
    private val prefs by lazy { getSharedPreferences(AppConfig.PREFS, MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(20), dp(28), dp(20), dp(24))
            setBackgroundColor(0xFFF2F5FA.toInt())
        }
        root.addView(TextView(this).apply {
            text = "REMOTE CAMERA"
            textSize = 25f
            letterSpacing = 0.025f
            setTextColor(0xFF17365D.toInt())
            setPadding(0, dp(4), 0, dp(4))
        })
        root.addView(TextView(this).apply {
            text = "SECURE CAMERA MONITORING"
            textSize = 11f
            letterSpacing = 0.13f
            setTextColor(0xFF7B8CA3.toInt())
            setPadding(0, 0, 0, dp(18))
        })
        status = TextView(this).apply {
            text = "設定を読み込んでいます…"
            textSize = 15f
            setTextColor(0xFF586980.toInt())
            setPadding(dp(16), dp(16), dp(16), dp(16))
            background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                setColor(0xFFFFFFFF.toInt())
                setStroke(dp(1), 0xFFE2E9F2.toInt())
            }
            elevation = dp(2).toFloat()
        }
        codeView = TextView(this).apply {
            text = "ペアリングコード：--"
            textSize = 22f
            setTextColor(0xFF2862C8.toInt())
            setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                setColor(0xFFFFFFFF.toInt())
                setStroke(dp(1), 0xFFE2E9F2.toInt())
            }
        }
        qrImageView = ImageView(this).apply {
            adjustViewBounds = true
            scaleType = ImageView.ScaleType.FIT_CENTER
            visibility = View.GONE
            contentDescription = "Web3ペアリング用QRコード"
        }

        refreshCodeButton = Button(this).apply {
            text = "ペアリングコードを発行・再発行"
            isEnabled = false
            isAllCaps = false
            minHeight = dp(50)
            backgroundTintList = ColorStateList.valueOf(0xFFE8EFF9.toInt())
            setTextColor(0xFF204C86.toInt())
            setOnClickListener { requestRefreshCode() }
        }
        startButton = Button(this).apply {
            text = "監視待機を開始"
            isEnabled = false
            isAllCaps = false
            minHeight = dp(54)
            backgroundTintList = ColorStateList.valueOf(0xFF2563C8.toInt())
            setTextColor(0xFFFFFFFF.toInt())
            elevation = dp(2).toFloat()
            setOnClickListener { requestStart() }
        }
        stopButton = Button(this).apply {
            text = "監視待機を停止"
            isEnabled = false
            isAllCaps = false
            minHeight = dp(50)
            backgroundTintList = ColorStateList.valueOf(0xFFFFECEE.toInt())
            setTextColor(0xFF9B3040.toInt())
            setOnClickListener { stopMonitoring() }
        }
        root.addView(status)
        root.addView(codeView)
        root.addView(qrImageView, LinearLayout.LayoutParams(240, 240))
        root.addView(TextView(this).apply {
            text = "GASへの問い合わせ間隔（1～50秒）"
            textSize = 14f
            setTextColor(0xFF586980.toInt())
            setPadding(0, 8, 0, 4)
        })
        pollIntervalInput = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER
            setSingleLine(true)
            setText(prefs.getInt("pollIntervalSeconds", AppConfig.POLL_SECONDS.toInt()).toString())
            hint = "例：10"
        }
        root.addView(pollIntervalInput, LinearLayout.LayoutParams(-1, -2))
        root.addView(TextView(this).apply { text = "待機開始まで（秒・0はすぐ開始）"; textSize = 14f; setTextColor(0xFF586980.toInt()); setPadding(0, 14, 0, 4) })
        startDelayInput = EditText(this).apply { inputType = InputType.TYPE_CLASS_NUMBER; setSingleLine(true); setText(prefs.getInt("startDelaySeconds", 0).toString()); hint = "例：30" }
        root.addView(startDelayInput, LinearLayout.LayoutParams(-1, -2))
        root.addView(TextView(this).apply { text = "待機稼働時間（秒・0は無制限）"; textSize = 14f; setTextColor(0xFF586980.toInt()); setPadding(0, 14, 0, 4) })
        runDurationInput = EditText(this).apply { inputType = InputType.TYPE_CLASS_NUMBER; setSingleLine(true); setText(prefs.getInt("runDurationSeconds", 0).toString()); hint = "例：3600（1時間）" }
        root.addView(runDurationInput, LinearLayout.LayoutParams(-1, -2))
        root.addView(refreshCodeButton, LinearLayout.LayoutParams(-1, -2))
        root.addView(startButton, LinearLayout.LayoutParams(-1, -2))
        root.addView(stopButton, LinearLayout.LayoutParams(-1, -2))
        root.addView(TextView(this).apply {
            text = "開始ボタンを押すと通知欄に待機状態が表示されます。アプリを表示した状態でカメラ・マイクなどの権限を許可してから待機を開始してください。強制停止・再起動・権限取消後の自動復帰は保証されません。"
            textSize = 13f
            setTextColor(0xFF66758B.toInt())
            setPadding(0, 22, 0, 0)
        })
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            clipToPadding = false
            setPadding(0, 0, 0, dp(16))
            addView(root, ScrollView.LayoutParams(
                ScrollView.LayoutParams.MATCH_PARENT,
                ScrollView.LayoutParams.WRAP_CONTENT
            ))
        }
        setContentView(scroll)
        loadRemoteConfig()
    }

    private fun isValidGasUrl(value: String): Boolean =
        value.startsWith("https://script.google.com/macros/s/") &&
            value.endsWith("/exec") &&
            !value.contains("GAS_EXEC_URL_HERE") &&
            !value.contains("PASTE_YOUR_DEPLOYMENT_ID")

    private fun loadRemoteConfig() {
        status.text = "公開設定を確認しています…"
        scope.launch {
            try {
                val loaded = withContext(Dispatchers.IO) {
                    var lastError: Exception? = null
                    for (endpoint in AppConfig.REMOTE_CONFIG_URLS) {
                        var connection: HttpURLConnection? = null
                        try {
                            connection = URL(endpoint).openConnection() as HttpURLConnection
                            connection.connectTimeout = 10000
                            connection.readTimeout = 10000
                            connection.useCaches = false
                            connection.setRequestProperty("Cache-Control", "no-cache")
                            val responseCode = connection.responseCode
                            if (responseCode !in 200..299) {
                                throw IllegalStateException("設定サーバー HTTP $responseCode")
                            }
                            val candidate = JSONObject(
                                connection.inputStream.bufferedReader().use { it.readText() }
                            ).optString("gasUrl", "")
                            if (!isValidGasUrl(candidate)) {
                                throw IllegalStateException("公開 config.json の gasUrl が正しくありません。")
                            }
                            return@withContext Pair(candidate, false)
                        } catch (error: Exception) {
                            lastError = error
                        } finally {
                            connection?.disconnect()
                        }
                    }
                    val cached = prefs.getString(AppConfig.GAS_URL_PREF, "") ?: ""
                    if (isValidGasUrl(cached)) return@withContext Pair(cached, true)
                    throw IllegalStateException(
                        "公開設定を取得できず、保存済み設定もありません。" +
                            (lastError?.message?.let { " ($it)" } ?: "")
                    )
                }
                gasUrl = loaded.first
                prefs.edit().putString(AppConfig.GAS_URL_PREF, gasUrl).apply()
                status.text = if (loaded.second) {
                    "保存済みの接続設定を使用しています。通信回復後に最新設定を再取得します。"
                } else {
                    "接続設定を取得しました。必要な権限を許可して待機を開始できます。"
                }
                refreshMonitoringButtons()
                refreshCodeButton.isEnabled = true
                showSavedCode()
            } catch (error: Exception) {
                gasUrl = ""
                status.text = "設定取得エラー：" + (error.message ?: "通信エラー")
                refreshMonitoringButtons()
                refreshCodeButton.isEnabled = false
            }
        }
    }

    private fun requestStart() {
        val requested = mutableListOf(
            Manifest.permission.CAMERA,
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
        )
        if (Build.VERSION.SDK_INT >= 33) requested.add(Manifest.permission.POST_NOTIFICATIONS)
        val missing = requested.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 310)
        else startMonitoring()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int, permissions: Array<out String>, grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 310) {
            val cameraOk = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            val micOk = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            val locationOk = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
            if (cameraOk && micOk) startMonitoring()
            else Toast.makeText(this, "カメラとマイクの権限が必要です。位置情報は任意です。", Toast.LENGTH_LONG).show()
        }
    }

    private fun refreshMonitoringButtons() {
        val running = prefs.getBoolean("monitoringEnabled", false)
        val scheduled = prefs.getLong("scheduledStartAtMs", 0L) > 0L
        startButton.isEnabled = gasUrl.isNotBlank() && !running && !scheduled
        stopButton.isEnabled = running || scheduled
    }

    private fun startMonitoring() {
        val requestedSeconds = pollIntervalInput.text?.toString()?.toIntOrNull() ?: AppConfig.POLL_SECONDS.toInt()
        val delaySeconds = startDelayInput.text?.toString()?.toIntOrNull() ?: 0
        val runSeconds = runDurationInput.text?.toString()?.toIntOrNull() ?: 0
        if (requestedSeconds !in AppConfig.MIN_POLL_SECONDS..AppConfig.MAX_POLL_SECONDS) {
            Toast.makeText(this, "問い合わせ間隔は1～50秒で入力してください。", Toast.LENGTH_LONG).show(); return
        }
        if (delaySeconds !in 0..86400 || runSeconds !in 0..604800) {
            Toast.makeText(this, "開始まで0～86400秒、稼働時間0～604800秒で入力してください。", Toast.LENGTH_LONG).show(); return
        }
        prefs.edit().putInt("pollIntervalSeconds", requestedSeconds).putInt("startDelaySeconds", delaySeconds).putInt("runDurationSeconds", runSeconds).apply()
        scheduleJob?.cancel()
        if (delaySeconds == 0) { prefs.edit().remove("scheduledStartAtMs").apply(); startMonitoringNow(runSeconds); return }
        val startAt = System.currentTimeMillis() + delaySeconds * 1000L
        prefs.edit().putLong("scheduledStartAtMs", startAt).apply()
        status.text = "監視待機を " + delaySeconds + " 秒後に開始予約しました。強制終了しないでください。"
        refreshMonitoringButtons()
        scheduleJob = scope.launch {
            while (isActive) { val remaining = startAt - System.currentTimeMillis(); if (remaining <= 0L) break; status.text = "開始まで " + ((remaining + 999L) / 1000L) + " 秒"; delay(minOf(250L, remaining)) }
            prefs.edit().remove("scheduledStartAtMs").apply(); startMonitoringNow(runSeconds)
        }
    }

    private fun startMonitoringNow(runSeconds: Int) {
        val requestedSeconds = prefs.getInt("pollIntervalSeconds", AppConfig.POLL_SECONDS.toInt())
        val intent = Intent(this, MonitorService::class.java).apply {
            action = MonitorService.ACTION_START
            putExtra(MonitorService.EXTRA_GAS_URL, gasUrl)
            putExtra(MonitorService.EXTRA_POLL_INTERVAL_SECONDS, requestedSeconds)
            putExtra(MonitorService.EXTRA_RUN_DURATION_SECONDS, runSeconds)
        }
        try {
            ContextCompat.startForegroundService(this, intent)
            prefs.edit().putBoolean("monitoringEnabled", true).apply()
            status.text = if (runSeconds > 0) "監視待機を開始。" + runSeconds + "秒後に自動停止します。" else "監視待機を開始しました。通知欄からも停止できます。"
            refreshMonitoringButtons()
        } catch (e: Exception) {
            prefs.edit().putBoolean("monitoringEnabled", false).apply()
            status.text = "待機開始エラー：" + (e.message ?: "開始できませんでした")
            refreshMonitoringButtons()
        }
    }

    private fun resumeScheduledStart() {
        val startAt = prefs.getLong("scheduledStartAtMs", 0L)
        if (startAt <= 0L || prefs.getBoolean("monitoringEnabled", false) || scheduleJob?.isActive == true) return
        val runSeconds = prefs.getInt("runDurationSeconds", 0)
        scheduleJob = scope.launch {
            while (isActive) { val remaining = startAt - System.currentTimeMillis(); if (remaining <= 0L) break; status.text = "開始まで " + ((remaining + 999L) / 1000L) + " 秒"; delay(minOf(250L, remaining)) }
            prefs.edit().remove("scheduledStartAtMs").apply(); startMonitoringNow(runSeconds)
        }
    }

    private fun requestRefreshCode() {
        if (gasUrl.isBlank()) {
            Toast.makeText(this, "GAS設定を読み込めていません。", Toast.LENGTH_LONG).show()
            return
        }
        val savedDeviceId = prefs.getString("deviceId", "") ?: ""
        val savedDeviceSecret = prefs.getString("deviceSecret", "") ?: ""
        if (savedDeviceId.isBlank() || savedDeviceSecret.isBlank()) {
            Toast.makeText(this, "先に「監視待機を開始」を押して端末を初期登録してください。", Toast.LENGTH_LONG).show()
            return
        }
        val cameraOk = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        val micOk = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!cameraOk || !micOk) {
            Toast.makeText(this, "カメラとマイクの権限を許可してから操作してください。位置情報は任意です。", Toast.LENGTH_LONG).show()
            requestStart()
            return
        }
        val intent = Intent(this, MonitorService::class.java).apply {
            action = MonitorService.ACTION_REFRESH_CODE
            putExtra(MonitorService.EXTRA_GAS_URL, gasUrl)
        }
        try {
            ContextCompat.startForegroundService(this, intent)
            Toast.makeText(this, "ペアリングコードを発行・再発行しています。", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(this, "再発行できません：" + (e.message ?: "エラー"), Toast.LENGTH_LONG).show()
        }
    }

    private fun stopMonitoring() {
        scheduleJob?.cancel(); scheduleJob = null
        prefs.edit().remove("scheduledStartAtMs").apply()
        if (!prefs.getBoolean("monitoringEnabled", false)) { status.text = "開始予約をキャンセルしました。"; refreshMonitoringButtons(); return }
        val stopIntent = Intent(this, MonitorService::class.java).setAction(MonitorService.ACTION_STOP)
        try {
            // Ask the running foreground service to execute its full shutdown path.
            startService(stopIntent)
            prefs.edit().putBoolean("monitoringEnabled", false).apply()
            status.text = "監視待機の停止を要求しました。カメラ・マイク・通信を終了しています。"
        } catch (error: Exception) {
            // A direct stop is a last-resort fallback if Android rejects the explicit action.
            stopService(Intent(this, MonitorService::class.java))
            prefs.edit().putBoolean("monitoringEnabled", false).apply()
            status.text = "監視サービスを停止しました。"
            Toast.makeText(this, "停止処理: " + (error.message ?: "サービス終了"), Toast.LENGTH_LONG).show()
        }
        refreshMonitoringButtons()
    }

    private fun showSavedCode() {
        val code = prefs.getString("registrationCode", "") ?: ""
        val id = prefs.getString("deviceId", "") ?: ""
        codeView.text = when {
            id.isBlank() -> "ペアリングコード：--"
            code.isNotBlank() -> "ペアリングコード：$code\n端末ID：$id"
            prefs.getBoolean("serverPaired", false) ->
                "ペアリング済み\n端末ID：$id"
            else -> "端末情報あり・認証待ち\n端末ID：$id"
        }
        if (code.isNotBlank() && id.isNotBlank()) renderPairQr(code, id) else qrImageView.visibility = View.GONE
    }

    private fun renderPairQr(code: String, deviceId: String) {
        if (!code.matches(Regex("\\d{8}"))) {
            qrImageView.visibility = View.GONE
            return
        }
        try {
            val fallbackIssuedAt = prefs.getLong("codeRefreshedAt", System.currentTimeMillis())
            val issuedAt = prefs.getLong("codeIssuedAtMs", fallbackIssuedAt)
            val expiresAt = prefs.getLong("codeExpiresAtMs", issuedAt + 600_000L)
            val payload = JSONObject()
                .put("protocolVersion", 3)
                .put("pairId", deviceId)
                .put("deviceId", deviceId)
                .put("token", code)
                .put("issuedAt", issuedAt)
                .put("expiresAt", expiresAt)
            val encoded = Base64.encodeToString(
                payload.toString().toByteArray(Charsets.UTF_8),
                Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
            )
            val qrUrl = "https://a09848281-prog.github.io/web3/#pair=" + encoded
            val matrix = QRCodeWriter().encode(qrUrl, BarcodeFormat.QR_CODE, 480, 480)
            val bitmap = Bitmap.createBitmap(480, 480, Bitmap.Config.RGB_565)
            for (y in 0 until 480) {
                for (x in 0 until 480) {
                    bitmap.setPixel(x, y, if (matrix.get(x, y)) 0xFF17243A.toInt() else 0xFFFFFFFF.toInt())
                }
            }
            qrImageView.setImageBitmap(bitmap)
            qrImageView.visibility = View.VISIBLE
        } catch (error: Exception) {
            qrImageView.visibility = View.GONE
            Toast.makeText(this, "QRコード生成失敗：" + (error.message ?: "不明なエラー"), Toast.LENGTH_LONG).show()
        }
    }

    override fun onResume() {
        super.onResume()
        val filter = android.content.IntentFilter(MonitorService.ACTION_CODE)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(codeReceiver, filter, RECEIVER_NOT_EXPORTED)
        else @Suppress("DEPRECATION") registerReceiver(codeReceiver, filter)
        showSavedCode()
        refreshMonitoringButtons()
        resumeScheduledStart()
    }

    override fun onPause() {
        try { unregisterReceiver(codeReceiver) } catch (_: Exception) {}
        super.onPause()
    }

    private val codeReceiver = object : android.content.BroadcastReceiver() {
        override fun onReceive(context: android.content.Context?, intent: Intent?) {
            val code = intent?.getStringExtra(MonitorService.EXTRA_CODE) ?: return
            val id = intent.getStringExtra(MonitorService.EXTRA_DEVICE_ID) ?: ""
            if (code.isNotBlank()) {
                codeView.text = "ペアリングコード：$code\n端末ID：$id"
                renderPairQr(code, id)
            } else {
                showSavedCode()
            }
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}