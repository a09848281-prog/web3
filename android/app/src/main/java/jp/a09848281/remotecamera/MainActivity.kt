package jp.a09848281.remotecamera

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.TimePickerDialog
import android.app.AlarmManager
import android.content.Intent
import android.net.Uri
import android.provider.Settings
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
import android.widget.Spinner
import android.widget.ArrayAdapter
import android.widget.AdapterView
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import kotlinx.coroutines.*
import org.json.JSONObject
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar

class MainActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var status: TextView
    private lateinit var codeView: TextView
    private lateinit var pairedViewerView: TextView
    private lateinit var pairingTtlSpinner: Spinner
    private var pairingTtlSpinnerInitialized = false
    private lateinit var qrImageView: ImageView
    private lateinit var startButton: Button
    private lateinit var refreshCodeButton: Button
    private lateinit var stopButton: Button
    private lateinit var startNowButton: Button
    private lateinit var startTimeInput: EditText
    private lateinit var endTimeInput: EditText
    private lateinit var scheduleStatusView: TextView
    private lateinit var controllerStatusView: TextView
    private lateinit var manageControllersButton: Button
    private lateinit var shareQrButton: Button
    private var pairingQrBitmap: Bitmap? = null
    private var pairingQrUrl: String = ""
    private var pendingStartImmediately = false
    private var pendingRefreshCode = false
    private var scheduleJob: Job? = null
    private var gasUrl = ""
    private val prefs by lazy { getSharedPreferences(AppConfig.PREFS, MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        fun cardBackground(fill: Int = 0xFFFFFFFF.toInt()): GradientDrawable =
            GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(fill)
                setStroke(dp(1), 0xFFE1E8F1.toInt())
            }

        fun label(text: String): TextView = TextView(this).apply {
            this.text = text
            textSize = 12f
            setTextColor(0xFF62748D.toInt())
            setPadding(0, dp(6), 0, dp(4))
        }

        fun timeField(value: String): EditText = EditText(this).apply {
            inputType = InputType.TYPE_NULL
            isFocusable = false
            isClickable = true
            setSingleLine(true)
            textSize = 19f
            setPadding(dp(12), dp(8), dp(12), dp(8))
            setText(value)
            hint = "時刻を選択"
            background = cardBackground(0xFFF8FAFD.toInt())
            setOnClickListener {
                val parts = text.toString().split(":")
                val hour = parts.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23)
                    ?: Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
                val minute = parts.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59)
                    ?: Calendar.getInstance().get(Calendar.MINUTE)
                TimePickerDialog(this@MainActivity, { _, selectedHour, selectedMinute ->
                    setText(String.format(java.util.Locale.US, "%02d:%02d", selectedHour, selectedMinute))
                }, hour, minute, true).show()
            }
        }

        val compactLayout = resources.configuration.screenWidthDp < 390
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(if (compactLayout) 12 else 16), dp(14), dp(if (compactLayout) 12 else 16), dp(14))
            setBackgroundColor(0xFFF5F7FC.toInt())
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(17), dp(16), dp(17), dp(16))
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR,
                intArrayOf(0xFF15365D.toInt(), 0xFF2869C7.toInt())).apply {
                cornerRadius = dp(18).toFloat()
            }
            elevation = dp(3).toFloat()
            addView(TextView(this@MainActivity).apply {
                text = "REMOTE CAMERA"
                textSize = 23f
                letterSpacing = 0.06f
                setTextColor(0xFFFFFFFF.toInt())
                setTypeface(typeface, android.graphics.Typeface.BOLD)
            })
            addView(TextView(this@MainActivity).apply {
                text = "P2P MONITORING  ·  WEB3 3.8.3"
                textSize = 10f
                letterSpacing = 0.14f
                setTextColor(0xFFDCEAFF.toInt())
                setPadding(0, dp(3), 0, 0)
            })
        }
        root.addView(header, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(12) })

        status = TextView(this).apply {
            text = "公開設定を確認しています…"
            textSize = 13f
            setTextColor(0xFF1D477E.toInt())
            setPadding(dp(14), dp(13), dp(14), dp(13))
            background = cardBackground(0xFFEAF2FF.toInt())
            elevation = dp(1).toFloat()
        }
        root.addView(status, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) })

        val pairingCard = LinearLayout(this).apply {
            orientation = if (compactLayout) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
            gravity = if (compactLayout) Gravity.CENTER_HORIZONTAL else Gravity.CENTER_VERTICAL
            setPadding(dp(13), dp(12), dp(13), dp(12))
            background = cardBackground(0xFFFFFFFF.toInt())
            elevation = dp(1).toFloat()
        }
        val pairInfo = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
        }
        pairInfo.addView(TextView(this).apply {
            text = "② WEBとのペアリング"
            textSize = 10f
            letterSpacing = 0.12f
            setTextColor(0xFF8492A6.toInt())
        })
        codeView = TextView(this).apply {
            text = "ペアリングコード\n--------"
            textSize = 18f
            setTextColor(0xFF245FB5.toInt())
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setPadding(0, dp(6), dp(4), dp(6))
        }
        pairInfo.addView(codeView)
        pairedViewerView = TextView(this).apply {
            text = "Web閲覧端末：未接続"
            textSize = 11f
            setTextColor(0xFF516782.toInt())
            setPadding(0, dp(4), 0, dp(2))
        }
        pairInfo.addView(pairedViewerView)
        pairInfo.addView(TextView(this).apply {
            text = "ペアリングコードの有効期限"
            textSize = 11f
            setTextColor(0xFF66758C.toInt())
            setPadding(0, dp(7), 0, dp(2))
        })
        pairingTtlSpinner = Spinner(this)
        val ttlLabels = arrayOf("10分", "1時間", "24時間", "無制限")
        val ttlValues = intArrayOf(10, 60, 1440, 0)
        val ttlAdapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, ttlLabels).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
        pairingTtlSpinner.adapter = ttlAdapter
        val savedTtl = prefs.getInt("pairingCodeTtlMinutes", 10)
        pairingTtlSpinner.setSelection(ttlValues.indexOf(savedTtl).takeIf { it >= 0 } ?: 0)
        pairingTtlSpinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                val selectedTtl = ttlValues.getOrElse(position) { 10 }
                val previousTtl = prefs.getInt("pairingCodeTtlMinutes", 10)
                prefs.edit().putInt("pairingCodeTtlMinutes", selectedTtl).apply()
                if (!pairingTtlSpinnerInitialized) {
                    pairingTtlSpinnerInitialized = true
                    return
                }
                if (previousTtl != selectedTtl && !(prefs.getString("registrationCode", "") ?: "").isNullOrBlank()) {
                    requestRefreshCode()
                }
            }
        }
        pairInfo.addView(pairingTtlSpinner, LinearLayout.LayoutParams(-1, dp(42)).apply { topMargin = dp(2) })
        refreshCodeButton = Button(this).apply {
            text = "コード再発行"
            isEnabled = false
            isAllCaps = false
            minHeight = dp(42)
            textSize = 12f
            backgroundTintList = ColorStateList.valueOf(0xFFE8EFF9.toInt())
            setTextColor(0xFF204C86.toInt())
            setOnClickListener { requestRefreshCode() }
        }
        pairInfo.addView(refreshCodeButton, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        shareQrButton = Button(this).apply {
            text = "QRコードを共有"
            isEnabled = false
            isAllCaps = false
            minHeight = dp(42)
            textSize = 12f
            backgroundTintList = ColorStateList.valueOf(0xFFE9F6F3.toInt())
            setTextColor(0xFF176B5E.toInt())
            setOnClickListener { sharePairingQr() }
        }
        pairInfo.addView(shareQrButton, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(5) })
        pairingCard.addView(
            pairInfo,
            if (compactLayout) LinearLayout.LayoutParams(-1, -2)
            else LinearLayout.LayoutParams(0, -2, 1f)
        )

        qrImageView = ImageView(this).apply {
            adjustViewBounds = true
            scaleType = ImageView.ScaleType.FIT_CENTER
            visibility = View.GONE
            contentDescription = "Web3ペアリング用QRコード"
            setPadding(dp(5), dp(5), dp(5), dp(5))
            background = cardBackground(0xFFF8FAFE.toInt())
        }
        pairingCard.addView(
            qrImageView,
            LinearLayout.LayoutParams(
                dp(if (compactLayout) 164 else 138),
                dp(if (compactLayout) 164 else 138)
            ).apply {
                if (compactLayout) {
                    gravity = Gravity.CENTER_HORIZONTAL
                    topMargin = dp(10)
                } else {
                    leftMargin = dp(10)
                }
            }
        )
        // Pairing card is added after the schedule card so the primary action appears first.

        val scheduleCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(13), dp(10), dp(13), dp(12))
            background = cardBackground()
        }
        scheduleCard.addView(TextView(this).apply {
            text = "① 監視する時間"
            textSize = 15f
            setTextColor(0xFF203B5F.toInt())
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        })
        scheduleCard.addView(TextView(this).apply {
            text = "開始時刻と終了時刻を指定すると、自動で開始・終了します。今すぐ開始も選べます。"
            textSize = 11f
            setTextColor(0xFF7C8BA1.toInt())
            setPadding(0, dp(2), 0, dp(7))
        })
        scheduleStatusView = TextView(this).apply {
            text = "予約なし"
            textSize = 12f
            setTextColor(0xFF245FB5.toInt())
            setPadding(dp(10), dp(9), dp(10), dp(9))
            background = cardBackground(0xFFEAF2FF.toInt())
        }
        scheduleCard.addView(scheduleStatusView, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })

        val startEndRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val now = Calendar.getInstance()
        val startDefault = (now.clone() as Calendar).apply { add(Calendar.MINUTE, 1) }
        val endDefault = (now.clone() as Calendar).apply { add(Calendar.MINUTE, 31) }
        fun formatClock(calendar: Calendar): String =
            String.format(
                java.util.Locale.US, "%02d:%02d",
                calendar.get(Calendar.HOUR_OF_DAY),
                calendar.get(Calendar.MINUTE)
            )

        val startColumn = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        startColumn.addView(label("開始時刻"))
        startTimeInput = timeField(
            prefs.getString("scheduleStartTime", formatClock(startDefault)) ?: formatClock(startDefault)
        )
        startColumn.addView(startTimeInput, LinearLayout.LayoutParams(-1, dp(48)))
        startEndRow.addView(startColumn, LinearLayout.LayoutParams(0, -2, 1f))

        val endColumn = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), 0, 0, 0)
        }
        endColumn.addView(label("終了時刻"))
        endTimeInput = timeField(
            prefs.getString("scheduleEndTime", formatClock(endDefault)) ?: formatClock(endDefault)
        )
        endColumn.addView(endTimeInput, LinearLayout.LayoutParams(-1, dp(48)))
        startEndRow.addView(endColumn, LinearLayout.LayoutParams(0, -2, 1f))
        scheduleCard.addView(startEndRow)

        startButton = Button(this).apply {
            text = "この時間で開始・終了を予約"
            isEnabled = false
            isAllCaps = false
            minHeight = dp(48)
            textSize = 13f
            backgroundTintList = ColorStateList.valueOf(0xFF245FB5.toInt())
            setTextColor(0xFFFFFFFF.toInt())
            elevation = dp(1).toFloat()
            setOnClickListener { requestStart(false) }
        }
        startNowButton = Button(this).apply {
            text = "今すぐ開始（自動終了なし）"
            isEnabled = false
            isAllCaps = false
            minHeight = dp(46)
            textSize = 13f
            backgroundTintList = ColorStateList.valueOf(0xFFE8EFF9.toInt())
            setTextColor(0xFF204C86.toInt())
            setOnClickListener { requestStart(true) }
        }
        stopButton = Button(this).apply {
            text = "予約・監視を停止"
            isEnabled = false
            isAllCaps = false
            minHeight = dp(44)
            textSize = 12f
            backgroundTintList = ColorStateList.valueOf(0xFFFFECEE.toInt())
            setTextColor(0xFF9B3040.toInt())
            setOnClickListener { stopMonitoring() }
        }
        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
        }
        actionRow.addView(startButton, LinearLayout.LayoutParams(-1, -2))
        actionRow.addView(startNowButton, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
        scheduleCard.addView(actionRow, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        scheduleCard.addView(stopButton, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(4) })
        root.addView(scheduleCard, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) })
        root.addView(pairingCard, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) })

        val controllerCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(13), dp(11), dp(13), dp(12))
            background = cardBackground()
        }
        controllerCard.addView(TextView(this).apply {
            text = "③ Web端末の管理"
            textSize = 15f
            setTextColor(0xFF203B5F.toInt())
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        })
        controllerStatusView = TextView(this).apply {
            text = "Web端末：読み込み待ち（登録上限なし・同時接続最大3台）"
            textSize = 12f
            setTextColor(0xFF516782.toInt())
            setPadding(0, dp(6), 0, dp(8))
        }
        controllerCard.addView(controllerStatusView)
        manageControllersButton = Button(this).apply {
            text = "Web端末一覧・ブロック／解除"
            isEnabled = false
            isAllCaps = false
            minHeight = dp(46)
            setOnClickListener { refreshControllerList(showDialog = true) }
        }
        controllerCard.addView(manageControllersButton, LinearLayout.LayoutParams(-1, -2))
        root.addView(controllerCard, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) })

        root.addView(TextView(this).apply {
            text = "予約後は監視サービスが時刻を管理します。通知欄の「監視を停止」から予約・監視を停止できます。Androidの強制停止では予約が中断されます。"
            textSize = 10f
            setTextColor(0xFF8491A4.toInt())
            setPadding(dp(3), dp(9), dp(3), 0)
        })

        val scroll = ScrollView(this).apply {
            isFillViewport = true
            clipToPadding = false
            setPadding(0, 0, 0, dp(8))
            addView(root, -1, -2)
        }
        setContentView(scroll)
        loadRemoteConfig()
        refreshMonitoringButtons()
    }

    private fun isValidGasUrl(value: String): Boolean =
        value.startsWith("https://script.google.com/macros/s/") &&
            value.endsWith("/exec") &&
            !value.contains("GAS_EXEC_URL_HERE") &&
            !value.contains("PASTE_YOUR_DEPLOYMENT_ID")

    private fun loadRemoteConfig() {
        status.text = "公開設定を確認しています…"
        scope.launch {
            val loaded = withContext(Dispatchers.IO) {
                var remoteError: Exception? = null
                var connection: HttpURLConnection? = null
                try {
                    connection = URL(AppConfig.REMOTE_CONFIG_URL).openConnection() as HttpURLConnection
                    connection.connectTimeout = 7000
                    connection.readTimeout = 7000
                    connection.useCaches = false
                    connection.setRequestProperty("Cache-Control", "no-cache")
                    val responseCode = connection.responseCode
                    if (responseCode !in 200..299) {
                        throw IllegalStateException("Pages HTTP $responseCode")
                    }
                    val candidate = JSONObject(
                        connection.inputStream.bufferedReader().use { it.readText() }
                    ).optString("gasUrl", "")
                    if (!isValidGasUrl(candidate)) {
                        throw IllegalStateException("公開 config.json のGAS URLが正しくありません。")
                    }
                    return@withContext Triple(candidate, "公開設定を取得しました。", null)
                } catch (error: Exception) {
                    remoteError = error
                } finally {
                    connection?.disconnect()
                }

                val cached = prefs.getString(AppConfig.GAS_URL_PREF, "") ?: ""
                if (isValidGasUrl(cached)) {
                    return@withContext Triple(cached, "ネットワーク設定を取得できないため保存済み設定を使用中です。", remoteError)
                }
                val builtIn = AppConfig.FALLBACK_GAS_URL
                if (isValidGasUrl(builtIn)) {
                    return@withContext Triple(builtIn, "公開設定に接続できないため内蔵の接続先を使用中です。", remoteError)
                }
                throw IllegalStateException(
                    "GAS接続設定を取得できません。" + (remoteError?.message?.let { " ($it)" } ?: "")
                )
            }

            gasUrl = loaded.first
            prefs.edit().putString(AppConfig.GAS_URL_PREF, gasUrl).apply()
            status.text = loaded.second
            completePendingExactAlarmSchedule()
            refreshMonitoringButtons()
            refreshCodeButton.isEnabled = true
            manageControllersButton.isEnabled = true
            showSavedCode()
            refreshControllerList(showDialog = false)
        }
    }

    private fun requestStart(immediately: Boolean) {
        pendingRefreshCode = false
        pendingStartImmediately = immediately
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
        else startMonitoring(immediately)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int, permissions: Array<out String>, grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 310) {
            val cameraOk = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            val micOk = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            val notificationOk = Build.VERSION.SDK_INT < 33 ||
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            when {
                !cameraOk || !micOk ->
                    Toast.makeText(this, "カメラとマイクの権限が必要です。", Toast.LENGTH_LONG).show()
                !notificationOk ->
                    Toast.makeText(this, "通知を許可してください。通知欄の「監視を停止」から安全に停止できます。", Toast.LENGTH_LONG).show()
                pendingRefreshCode -> {
                    pendingRefreshCode = false
                    requestRefreshCode()
                }
                else -> startMonitoring(pendingStartImmediately)
            }
            pendingStartImmediately = false
            pendingRefreshCode = false
            refreshMonitoringButtons()
        }
    }

    private fun refreshMonitoringButtons() {
        val running = prefs.getBoolean("monitoringEnabled", false)
        val scheduled = prefs.getLong("scheduledStartAtMs", 0L) > 0L
        val configReady = isValidGasUrl(gasUrl)
        val canStart = configReady && !running && !scheduled
        val canStop = running || scheduled
        val scheduledAt = prefs.getLong("scheduledStartAtMs", 0L)
        val scheduledEndAt = prefs.getLong("scheduledEndAtMs", 0L)
        fun formatScheduleTime(value: Long): String {
            val cal = Calendar.getInstance().apply { timeInMillis = value }
            return String.format(java.util.Locale.US, "%02d:%02d", cal.get(Calendar.HOUR_OF_DAY), cal.get(Calendar.MINUTE))
        }
        scheduleStatusView.text = when {
            scheduledAt > 0L && scheduledEndAt > scheduledAt ->
                "予約中：開始 " + formatScheduleTime(scheduledAt) + " ／ 終了 " + formatScheduleTime(scheduledEndAt)
            scheduledAt > 0L -> "予約済み：" + formatScheduleTime(scheduledAt) + " 開始"
            running && scheduledEndAt > 0L ->
                "監視中： " + formatScheduleTime(scheduledEndAt) + " に自動終了"
            running -> "監視サービス稼働中：自動終了なし"
            else -> "予約なし・監視停止中"
        }
        manageControllersButton.isEnabled = isValidGasUrl(gasUrl) &&
            (prefs.getString("deviceId", "") ?: "").isNotBlank()
        startButton.isEnabled = canStart
        startNowButton.isEnabled = canStart
        stopButton.isEnabled = canStop
        refreshCodeButton.isEnabled = configReady
        startButton.alpha = if (canStart) 1f else 0.52f
        startNowButton.alpha = if (canStart) 1f else 0.52f
        stopButton.alpha = if (canStop) 1f else 0.52f
        startButton.contentDescription = if (!configReady) "接続先を読み込み中" else "指定時刻に監視を予約"
        startNowButton.contentDescription = if (!configReady) "接続先を読み込み中" else "終了時刻を設定せず監視待機を開始"
        stopButton.contentDescription = if (canStop) "監視または予約を停止" else "現在停止中"
    }

    private fun parseClockSeconds(input: EditText, label: String): Int? {
        val value = input.text?.toString()?.trim().orEmpty()
        val match = Regex("^(\\d{2}):(\\d{2})(?::(\\d{2}))?$").matchEntire(value)
        if (match == null) {
            Toast.makeText(this, "${label}は時刻選択ボタンから設定してください。", Toast.LENGTH_LONG).show()
            input.requestFocus()
            return null
        }
        val hour = match.groupValues[1].toInt()
        val minute = match.groupValues[2].toInt()
        val second = match.groupValues[3].takeIf { it.isNotBlank() }?.toInt() ?: 0
        if (hour !in 0..23 || minute !in 0..59 || second !in 0..59) {
            Toast.makeText(this, "${label}の時刻が範囲外です。", Toast.LENGTH_LONG).show()
            input.requestFocus()
            return null
        }
        return hour * 3600 + minute * 60 + second
    }

    private fun setCalendarClock(calendar: Calendar, secondsOfDay: Int) {
        calendar.set(Calendar.HOUR_OF_DAY, secondsOfDay / 3600)
        calendar.set(Calendar.MINUTE, (secondsOfDay % 3600) / 60)
        calendar.set(Calendar.SECOND, secondsOfDay % 60)
        calendar.set(Calendar.MILLISECOND, 0)
    }

    private fun startMonitoring(immediately: Boolean) {
        scheduleJob?.cancel()
        scheduleJob = null
        if (immediately) {
            MonitorScheduleAlarms.cancel(this)
            prefs.edit().remove("scheduledStartAtMs").remove("scheduledEndAtMs").remove("runDeadlineAtMs")
                .putInt("runDurationSeconds", 0)
                .putInt("pollIntervalSeconds", AppConfig.POLL_SECONDS.toInt())
                .apply()
            startMonitoringNow(0)
            return
        }
        val startSeconds = parseClockSeconds(startTimeInput, "開始時刻") ?: return
        val endSeconds = parseClockSeconds(endTimeInput, "終了時刻") ?: return
        if (startSeconds == endSeconds) {
            Toast.makeText(this, "開始時刻と終了時刻は別の時刻にしてください。", Toast.LENGTH_LONG).show()
            return
        }
        prefs.edit()
            .putString("scheduleStartTime", startTimeInput.text.toString())
            .putString("scheduleEndTime", endTimeInput.text.toString())
            .putInt("pollIntervalSeconds", AppConfig.POLL_SECONDS.toInt())
            .apply()

        val now = Calendar.getInstance()
        val nowMs = System.currentTimeMillis()
        val startCalendar = (now.clone() as Calendar).apply { setCalendarClock(this, startSeconds) }
        if (startCalendar.timeInMillis <= nowMs) startCalendar.add(Calendar.DAY_OF_YEAR, 1)
        val scheduledEnd = (startCalendar.clone() as Calendar).apply { setCalendarClock(this, endSeconds) }
        if (scheduledEnd.timeInMillis <= startCalendar.timeInMillis) scheduledEnd.add(Calendar.DAY_OF_YEAR, 1)
        val runSeconds = ((scheduledEnd.timeInMillis - startCalendar.timeInMillis + 999L) / 1000L).toInt()
        if (runSeconds !in 1..86400) {
            Toast.makeText(this, "監視時間は1秒～24時間以内にしてください。", Toast.LENGTH_LONG).show()
            return
        }
        scheduleMonitoringAt(startCalendar.timeInMillis, runSeconds)
    }

    private fun hasExactAlarmPermission(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    private fun scheduleMonitoringAt(startAt: Long, runSeconds: Int) {
        if (!isValidGasUrl(gasUrl)) {
            Toast.makeText(this, "GAS接続設定を確認してください。", Toast.LENGTH_LONG).show()
            return
        }
        if (runSeconds !in 1..86400) {
            Toast.makeText(this, "予約時間は1秒～24時間以内にしてください。", Toast.LENGTH_LONG).show()
            return
        }
        if (startAt <= System.currentTimeMillis() + 5000L) {
            Toast.makeText(this, "開始時刻は5秒より先に設定してください。", Toast.LENGTH_LONG).show()
            return
        }
        if (!hasExactAlarmPermission()) {
            val endAt = startAt + runSeconds * 1000L
            prefs.edit()
                .putLong("pendingExactScheduleStartAtMs", startAt)
                .putLong("pendingExactScheduleEndAtMs", endAt)
                .apply()
            status.text = "正確な予約には「アラームとリマインダー」の許可が必要です。設定画面で許可してください。"
            try {
                startActivity(
                    Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM)
                        .setData(Uri.parse("package:$packageName"))
                )
            } catch (error: Exception) {
                status.text = "Android設定 → アプリ → 特別なアプリアクセス → アラームとリマインダーを許可し、戻ってください。"
            }
            return
        }
        val endAt = startAt + runSeconds * 1000L
        try {
            val saved = prefs.edit()
                .putBoolean("monitoringEnabled", true)
                .putLong("scheduledStartAtMs", startAt)
                .putLong("scheduledEndAtMs", endAt)
                .putInt("runDurationSeconds", runSeconds)
                .remove("runDeadlineAtMs")
                .remove("pendingExactScheduleStartAtMs")
                .remove("pendingExactScheduleEndAtMs")
                .commit()
            if (!saved) throw IllegalStateException("予約情報を保存できませんでした。")
            // Start the foreground camera/microphone service while this Activity is
            // visible. It stays in a low-activity scheduled-wait state until the alarm.
            val scheduleIntent = Intent(this, MonitorService::class.java).apply {
                action = MonitorService.ACTION_SCHEDULE
                putExtra(MonitorService.EXTRA_GAS_URL, gasUrl)
                putExtra(MonitorService.EXTRA_POLL_INTERVAL_SECONDS, AppConfig.POLL_SECONDS.toInt())
                putExtra(MonitorService.EXTRA_SCHEDULED_START_AT_MS, startAt)
                putExtra(MonitorService.EXTRA_RUN_DURATION_SECONDS, runSeconds)
            }
            ContextCompat.startForegroundService(this, scheduleIntent)
            status.text = "予約サービスを起動しています…"
            status.postDelayed({
                val savedStart = prefs.getLong("scheduledStartAtMs", 0L)
                val savedEnd = prefs.getLong("scheduledEndAtMs", 0L)
                if (prefs.getBoolean("monitoringEnabled", false) &&
                    savedStart == startAt && savedEnd == endAt) {
                    status.text = "予約要求を送信しました。通知欄に「監視予約中」が表示されていることを確認してください。"
                } else {
                    status.text = "予約サービスを開始できませんでした。権限・通知・バッテリー設定を確認してください。"
                }
                refreshMonitoringButtons()
            }, 900L)
            refreshMonitoringButtons()
        } catch (error: Exception) {
            MonitorScheduleAlarms.cancel(this)
            prefs.edit().putBoolean("monitoringEnabled", false)
                .remove("scheduledStartAtMs").remove("scheduledEndAtMs").apply()
            status.text = "予約を登録できません：" + (error.message ?: "エラー")
            refreshMonitoringButtons()
        }
    }

    private fun completePendingExactAlarmSchedule() {
        if (!hasExactAlarmPermission() || !isValidGasUrl(gasUrl)) return
        val startAt = prefs.getLong("pendingExactScheduleStartAtMs", 0L)
        val endAt = prefs.getLong("pendingExactScheduleEndAtMs", 0L)
        if (startAt <= 0L || endAt <= startAt) return
        val now = System.currentTimeMillis()
        if (endAt <= now) {
            prefs.edit().remove("pendingExactScheduleStartAtMs")
                .remove("pendingExactScheduleEndAtMs").apply()
            status.text = "予約時刻を過ぎたため登録しませんでした。時刻を設定し直してください。"
            return
        }
        val effectiveStart = maxOf(startAt, now + 500L)
        val remainingSeconds = ((endAt - effectiveStart + 999L) / 1000L).coerceIn(1L, 86400L).toInt()
        prefs.edit().remove("pendingExactScheduleStartAtMs")
            .remove("pendingExactScheduleEndAtMs").apply()
        scheduleMonitoringAt(effectiveStart, remainingSeconds)
    }


    private fun startMonitoringNow(runSeconds: Int) {
        MonitorScheduleAlarms.cancel(this)
        prefs.edit()
            .remove("scheduledStartAtMs").remove("scheduledEndAtMs")
            .remove("pendingExactScheduleStartAtMs").remove("pendingExactScheduleEndAtMs")
            .apply()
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
        // Scheduling is owned by MonitorService and is independent of Activity recreation.
        refreshMonitoringButtons()
        refreshControllerList(showDialog = false)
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
        val notificationOk = Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (!cameraOk || !micOk || !notificationOk) {
            Toast.makeText(this, "カメラ・マイク・通知の権限を許可してください。", Toast.LENGTH_LONG).show()
            pendingRefreshCode = true
            val requested = mutableListOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= 33) requested.add(Manifest.permission.POST_NOTIFICATIONS)
            val missing = requested.filter {
                ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
            }
            if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 310)
            else {
                pendingRefreshCode = false
                requestRefreshCode()
            }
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
        MonitorScheduleAlarms.cancel(this)
        prefs.edit().remove("scheduledStartAtMs").remove("scheduledEndAtMs")
            .remove("pendingExactScheduleStartAtMs").remove("pendingExactScheduleEndAtMs").apply()
        if (!prefs.getBoolean("monitoringEnabled", false)) { status.text = "開始予約をキャンセルしました。"; refreshMonitoringButtons(); return }
        val stopIntent = Intent(this, MonitorService::class.java).setAction(MonitorService.ACTION_STOP)
        try {
            // This explicit foreground-service action is also used by the notification stop button.
            ContextCompat.startForegroundService(this, stopIntent)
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
        val viewerName = prefs.getString("lastViewerName", "") ?: ""
        val viewerConnected = prefs.getBoolean("viewerConnected", false)
        val serverPaired = prefs.getBoolean("serverPaired", false)
        pairedViewerView.text = when {
            viewerConnected && viewerName.isNotBlank() -> "Web閲覧端末：$viewerName（RTC接続中）"
            viewerConnected -> "Web閲覧端末：RTC接続中"
            serverPaired -> "Web端末：ペアリング済み・接続待ち"
            viewerName.isNotBlank() -> "前回のWeb閲覧端末：$viewerName（現在は未接続）"
            else -> "Web端末：未ペアリング"
        }
        if (code.isNotBlank() && id.isNotBlank()) renderPairQr(code, id) else {
            qrImageView.visibility = View.GONE
            pairingQrBitmap = null
            pairingQrUrl = ""
            shareQrButton.isEnabled = false
        }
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
            val expiryMode = if (expiresAt == 0L) "unlimited" else "timed"
            val payload = JSONObject()
                .put("protocolVersion", 3)
                .put("pairId", deviceId)
                .put("deviceId", deviceId)
                .put("token", code)
                .put("issuedAt", issuedAt)
                .put("expiresAt", expiresAt)
                .put("expiryMode", expiryMode)
            val encoded = Base64.encodeToString(
                payload.toString().toByteArray(Charsets.UTF_8),
                Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
            )
            val qrUrl = "https://a09848281-prog.github.io/web3/?pair=" + encoded
            val matrix = QRCodeWriter().encode(qrUrl, BarcodeFormat.QR_CODE, 480, 480)
            val bitmap = Bitmap.createBitmap(480, 480, Bitmap.Config.RGB_565)
            for (y in 0 until 480) {
                for (x in 0 until 480) {
                    bitmap.setPixel(x, y, if (matrix.get(x, y)) 0xFF17243A.toInt() else 0xFFFFFFFF.toInt())
                }
            }
            pairingQrBitmap = bitmap
            pairingQrUrl = qrUrl
            qrImageView.setImageBitmap(bitmap)
            qrImageView.visibility = View.VISIBLE
            shareQrButton.isEnabled = true
        } catch (error: Exception) {
            qrImageView.visibility = View.GONE
            pairingQrBitmap = null
            pairingQrUrl = ""
            shareQrButton.isEnabled = false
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
        completePendingExactAlarmSchedule()
        refreshControllerList(showDialog = false)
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

    private fun sharePairingQr() {
        val bitmap = pairingQrBitmap
        val link = pairingQrUrl
        if (bitmap == null || link.isBlank()) {
            Toast.makeText(this, "共有できるQRコードがありません。コードを再発行してください。", Toast.LENGTH_LONG).show()
            return
        }
        try {
            val file = File(cacheDir, "remote-camera-pairing-qr.png")
            FileOutputStream(file).use { output ->
                check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) { "QR画像を保存できませんでした。" }
            }
            val uri = FileProvider.getUriForFile(this, "${packageName}.fileprovider", file)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_TEXT, "Remote Camera Web3 ペアリングQR\nこのQRは1回限りです。\n$link")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(send, "ペアリングQRを共有"))
        } catch (error: Exception) {
            Toast.makeText(this, "QR共有に失敗しました：" + (error.message ?: "不明なエラー"), Toast.LENGTH_LONG).show()
        }
    }

    private fun refreshControllerList(showDialog: Boolean) {
        val deviceId = prefs.getString("deviceId", "") ?: ""
        val deviceSecret = prefs.getString("deviceSecret", "") ?: ""
        if (deviceId.isBlank() || deviceSecret.isBlank() || !isValidGasUrl(gasUrl)) {
            controllerStatusView.text = "Web端末：Androidの初回登録後に表示されます（登録上限なし）"
            manageControllersButton.isEnabled = false
            return
        }
        manageControllersButton.isEnabled = false
        scope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    ApiClient(gasUrl).call(
                        "device_list_controllers",
                        JSONObject().put("deviceId", deviceId).put("deviceSecret", deviceSecret)
                    )
                }
                val active = result.optInt("activeControllers", 0)
                val rows = result.optJSONArray("controllers") ?: org.json.JSONArray()
                controllerStatusView.text = "Web端末：$active 台を登録中（登録上限なし・同時接続最大3台）"
                manageControllersButton.isEnabled = true
                if (!showDialog) return@launch
                if (rows.length() == 0) {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Web端末一覧（$active 台・登録上限なし）")
                        .setMessage("ペアリング中のWeb端末はありません。QRを共有して新しい端末を登録できます。")
                        .setPositiveButton("閉じる", null)
                        .show()
                    return@launch
                }
                val labels = Array(rows.length()) { index ->
                    val row = rows.getJSONObject(index)
                    val state = row.optString("status")
                    val stateLabel = if (state == "blocked") "ブロック中" else "利用可能"
                    row.optString("controllerName", "Web端末") + "  —  " + stateLabel
                }
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Web端末一覧（$active 台・登録上限なし）")
                    .setItems(labels) { _, index ->
                        val row = rows.getJSONObject(index)
                        val controllerId = row.optString("controllerId")
                        val isBlocked = row.optString("status") == "blocked"
                        val nextStatus = if (isBlocked) "active" else "blocked"
                        val actionLabel = if (isBlocked) "ブロック解除" else "ブロック"
                        val consequence = if (isBlocked) "復元" else "停止"
                        AlertDialog.Builder(this@MainActivity)
                            .setTitle(actionLabel + "しますか？")
                            .setMessage(row.optString("controllerName", "Web端末") + " の操作権限を" + consequence + "します。")
                            .setNegativeButton("キャンセル", null)
                            .setPositiveButton(actionLabel) { _, _ ->
                                setControllerStatus(controllerId, nextStatus)
                            }
                            .show()
                    }
                    .setNegativeButton("閉じる", null)
                    .setNeutralButton("更新") { _, _ -> refreshControllerList(showDialog = true) }
                    .show()
            } catch (error: Exception) {
                controllerStatusView.text = "Web端末一覧を取得できません：" + (error.message ?: "通信エラー")
                manageControllersButton.isEnabled = true
                if (showDialog) {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Web端末の取得に失敗")
                        .setMessage(error.message ?: "GAS接続を確認してください。")
                        .setPositiveButton("閉じる", null)
                        .show()
                }
            }
        }
    }

    private fun setControllerStatus(controllerId: String, wantedStatus: String) {
        val deviceId = prefs.getString("deviceId", "") ?: ""
        val deviceSecret = prefs.getString("deviceSecret", "") ?: ""
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    ApiClient(gasUrl).call(
                        "device_set_controller_status",
                        JSONObject().put("deviceId", deviceId)
                            .put("deviceSecret", deviceSecret)
                            .put("controllerId", controllerId)
                            .put("status", wantedStatus)
                    )
                }
                if (wantedStatus == "blocked" && prefs.getBoolean("monitoringEnabled", false)) {
                    val intent = Intent(this@MainActivity, MonitorService::class.java).apply {
                        action = MonitorService.ACTION_BLOCK_CONTROLLER
                        putExtra(MonitorService.EXTRA_CONTROLLER_ID, controllerId)
                    }
                    try { startService(intent) }
                    catch (_: Exception) {
                        // GAS revocation remains authoritative if a live realtime notice cannot be sent.
                    }
                }
                Toast.makeText(
                    this@MainActivity,
                    if (wantedStatus == "blocked") "Web端末をブロックしました。" else "Web端末のブロックを解除しました。",
                    Toast.LENGTH_SHORT
                ).show()
                refreshControllerList(showDialog = true)
            } catch (error: Exception) {
                Toast.makeText(this@MainActivity, "変更できません：" + (error.message ?: "エラー"), Toast.LENGTH_LONG).show()
                refreshControllerList(showDialog = true)
            }
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}