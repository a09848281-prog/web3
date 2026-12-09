package jp.a09848281.remotecamera

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Registers start and stop as separate RTC_WAKEUP alarms. The schedule does not
 * depend on an Activity timer or on the foreground service remaining alive.
 */
object MonitorScheduleAlarms {
    const val ACTION_SCHEDULE_START = "jp.a09848281.remotecamera.SCHEDULE_START"
    const val ACTION_SCHEDULE_END = "jp.a09848281.remotecamera.SCHEDULE_END"
    private const val START_REQUEST = 7311
    private const val END_REQUEST = 7312

    fun schedule(context: Context, startAtMs: Long, endAtMs: Long) {
        require(startAtMs > 0L && endAtMs > startAtMs) { "予約時刻が正しくありません。" }
        cancel(context)
        scheduleOne(context, startAtMs, ACTION_SCHEDULE_START, START_REQUEST)
        scheduleOne(context, endAtMs, ACTION_SCHEDULE_END, END_REQUEST)
    }

    fun scheduleEnd(context: Context, endAtMs: Long) {
        cancelEnd(context)
        if (endAtMs > System.currentTimeMillis()) {
            scheduleOne(context, endAtMs, ACTION_SCHEDULE_END, END_REQUEST)
        }
    }

    fun restore(context: Context) {
        val prefs = context.getSharedPreferences(AppConfig.PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean("monitoringEnabled", false)) return
        val startAt = prefs.getLong("scheduledStartAtMs", 0L)
        val endAt = prefs.getLong("scheduledEndAtMs", 0L)
        val now = System.currentTimeMillis()
        if (endAt <= now) {
            prefs.edit().putBoolean("monitoringEnabled", false)
                .remove("scheduledStartAtMs").remove("scheduledEndAtMs")
                .remove("runDeadlineAtMs").apply()
            cancel(context)
            return
        }
        if (startAt > now) {
            schedule(context, startAt, endAt)
        } else {
            cancelStart(context)
            scheduleEnd(context, endAt)
            startNow(context, endAt)
        }
    }

    fun cancel(context: Context) {
        cancelStart(context)
        cancelEnd(context)
    }

    private fun cancelStart(context: Context) {
        alarmManager(context).cancel(pendingIntent(context, ACTION_SCHEDULE_START, START_REQUEST))
    }

    private fun cancelEnd(context: Context) {
        alarmManager(context).cancel(pendingIntent(context, ACTION_SCHEDULE_END, END_REQUEST))
    }

    private fun scheduleOne(context: Context, atMs: Long, action: String, requestCode: Int) {
        val alarm = alarmManager(context)
        val pending = pendingIntent(context, action, requestCode)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarm.canScheduleExactAlarms()) {
            // Used only if exact-alarm access is revoked after a schedule was saved.
            alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pending)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val show = PendingIntent.getActivity(
                context, requestCode + 10,
                Intent(context, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            alarm.setAlarmClock(AlarmManager.AlarmClockInfo(atMs, show), pending)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pending)
        } else {
            alarm.setExact(AlarmManager.RTC_WAKEUP, atMs, pending)
        }
    }

    private fun alarmManager(context: Context) =
        context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

    private fun pendingIntent(context: Context, action: String, requestCode: Int): PendingIntent {
        val intent = Intent(context, MonitorScheduleReceiver::class.java).setAction(action)
        return PendingIntent.getBroadcast(
            context, requestCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    internal fun startNow(context: Context, endAtMs: Long) {
        val remainingMs = endAtMs - System.currentTimeMillis()
        if (remainingMs <= 0L) {
            stopNow(context)
            return
        }
        val prefs = context.getSharedPreferences(AppConfig.PREFS, Context.MODE_PRIVATE)
        prefs.edit().remove("scheduledStartAtMs").apply()
        val runSeconds = ((remainingMs + 999L) / 1000L).coerceIn(1L, 86400L).toInt()
        val intent = Intent(context, MonitorService::class.java).apply {
            action = MonitorService.ACTION_START
            putExtra(MonitorService.EXTRA_GAS_URL, prefs.getString("gasUrl", AppConfig.FALLBACK_GAS_URL))
            putExtra(MonitorService.EXTRA_POLL_INTERVAL_SECONDS,
                prefs.getInt("pollIntervalSeconds", AppConfig.POLL_SECONDS.toInt()))
            putExtra(MonitorService.EXTRA_RUN_DURATION_SECONDS, runSeconds)
        }
        try {
            ContextCompat.startForegroundService(context, intent)
        } catch (error: Exception) {
            Log.e("RemoteCameraSchedule", "Could not start scheduled monitoring", error)
        }
    }

    internal fun stopNow(context: Context) {
        val prefs = context.getSharedPreferences(AppConfig.PREFS, Context.MODE_PRIVATE)
        cancel(context)
        val intent = Intent(context, MonitorService::class.java).setAction(MonitorService.ACTION_STOP)
        try {
            ContextCompat.startForegroundService(context, intent)
        } catch (error: Exception) {
            Log.e("RemoteCameraSchedule", "Could not stop scheduled monitoring", error)
            prefs.edit().putBoolean("monitoringEnabled", false)
                .remove("scheduledStartAtMs").remove("scheduledEndAtMs")
                .remove("runDeadlineAtMs").apply()
            context.stopService(Intent(context, MonitorService::class.java))
        }
    }
}

class MonitorScheduleReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        when (intent?.action) {
            MonitorScheduleAlarms.ACTION_SCHEDULE_START -> {
                val prefs = context.getSharedPreferences(AppConfig.PREFS, Context.MODE_PRIVATE)
                if (!prefs.getBoolean("monitoringEnabled", false)) return
                val endAt = prefs.getLong("scheduledEndAtMs", 0L)
                if (endAt <= 0L) return
                if (endAt <= System.currentTimeMillis()) {
                    MonitorScheduleAlarms.stopNow(context)
                } else {
                    MonitorScheduleAlarms.scheduleEnd(context, endAt)
                    MonitorScheduleAlarms.startNow(context, endAt)
                }
            }
            MonitorScheduleAlarms.ACTION_SCHEDULE_END -> {
                val prefs = context.getSharedPreferences(AppConfig.PREFS, Context.MODE_PRIVATE)
                if (prefs.getLong("scheduledEndAtMs", 0L) > 0L) {
                    MonitorScheduleAlarms.stopNow(context)
                }
            }
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED ->
                MonitorScheduleAlarms.restore(context)
        }
    }
}
