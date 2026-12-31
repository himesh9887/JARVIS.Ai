package com.aura.jarvis

import android.Manifest
import android.app.AlarmManager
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
import android.location.LocationManager
import android.media.AudioAttributes
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.speech.tts.TextToSpeech
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Background Foreground Service that keeps JARVIS Urgent Guard alive even when the phone is
 * locked or the app is closed. Polls /api/jarvis/whatsapp/urgent and also handles direct triggers
 * from AuraNotificationListenerService (WhatsApp calls & urgent messages).
 */
class JarvisUrgentAlertService : Service(), TextToSpeech.OnInitListener {

    companion object {
        const val PREFS = "jarvis_urgent_prefs"
        const val KEY_ENABLED = "urgent_guard_enabled"
        const val KEY_API_BASE = "api_base"
        const val KEY_TOKEN = "session_token"
        const val KEY_USER_NAME = "user_name"
        const val KEY_SEEN_IDS = "seen_urgent_ids"

        const val CHANNEL_GUARD = "jarvis_urgent_guard_bg"
        const val CHANNEL_ALERT = "jarvis_urgent_alert_high"
        const val NOTIF_GUARD_ID = 4101
        const val NOTIF_ALERT_ID = 4102

        const val ACTION_START = "com.aura.jarvis.ACTION_START_GUARD"
        const val ACTION_STOP_RING = "com.aura.jarvis.ACTION_STOP_RING"
        const val ACTION_TRIGGER_URGENT = "com.aura.jarvis.ACTION_TRIGGER_URGENT"
        const val EXTRA_SENDER = "extra_sender"
        const val EXTRA_MESSAGE = "extra_message"
        const val EXTRA_ALERT_ID = "extra_alert_id"
        const val EXTRA_IS_CALL = "extra_is_call"
        const val EXTRA_IS_REMINDER = "extra_is_reminder"

        @Volatile
        var isRunning: Boolean = false
    }

    private val handler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingSpeech: String? = null
    private var activeRingtone: Ringtone? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var lastLocationSentAt = 0L
    private var lostModeActive = false

    private val pollRunnable = object : Runnable {
        override fun run() {
            executor.execute { pollBackendUrgentAlerts() }
            handler.postDelayed(this, 6000L)
        }
    }

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        createChannels()
        tts = TextToSpeech(this, this)
        startForegroundSafely()
        handler.postDelayed(pollRunnable, 2000L)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_RING -> stopAlertSoundAndVibration()
            ACTION_TRIGGER_URGENT -> {
                val sender = intent.getStringExtra(EXTRA_SENDER) ?: "Kisi"
                val message = intent.getStringExtra(EXTRA_MESSAGE) ?: "Urgent kaam hai"
                val alertId = intent.getStringExtra(EXTRA_ALERT_ID) ?: "local_${System.currentTimeMillis()}"
                val isCall = intent.getBooleanExtra(EXTRA_IS_CALL, false)
                val isReminder = intent.getBooleanExtra(EXTRA_IS_REMINDER, false)
                triggerUrgentAlarm(alertId, sender, message, isCall, isReminder)
            }
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (prefs.getBoolean(KEY_ENABLED, false)) {
            val restartIntent = Intent(applicationContext, JarvisUrgentAlertService::class.java).apply {
                action = ACTION_START
            }
            val pending = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PendingIntent.getForegroundService(
                    applicationContext, 991, restartIntent,
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                )
            } else {
                PendingIntent.getService(
                    applicationContext, 991, restartIntent,
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                )
            }
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 500L, pending)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isRunning = false
        handler.removeCallbacksAndMessages(null)
        stopAlertSoundAndVibration()
        tts?.stop()
        tts?.shutdown()
        executor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            val hiRes = tts?.setLanguage(Locale("hi", "IN"))
            if (hiRes == TextToSpeech.LANG_MISSING_DATA || hiRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts?.language = Locale.ENGLISH
            }
            tts?.setSpeechRate(0.95f)
            ttsReady = true
            pendingSpeech?.let {
                pendingSpeech = null
                speakUrgent(it)
            }
        }
    }

    private fun startForegroundSafely() {
        val openIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notif = NotificationCompat.Builder(this, CHANNEL_GUARD)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("JARVIS Urgent Guard Active")
            .setContentText("Phone lock hone par bhi urgent calls/messages par ring & voice alert dega.")
            .setOngoing(true)
            .setContentIntent(openIntent)
            .build()

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(
                NOTIF_GUARD_ID,
                notif,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIF_GUARD_ID, notif)
        }
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val guardChan = NotificationChannel(
                CHANNEL_GUARD,
                "JARVIS Background Guard",
                NotificationManager.IMPORTANCE_LOW
            )
            val alertChan = NotificationChannel(
                CHANNEL_ALERT,
                "JARVIS Urgent Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                enableVibration(true)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            nm.createNotificationChannel(guardChan)
            nm.createNotificationChannel(alertChan)
        }
    }

    private fun pollBackendUrgentAlerts() {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val apiBase = prefs.getString(KEY_API_BASE, "")?.trim().orEmpty()
        val token = prefs.getString(KEY_TOKEN, "")?.trim().orEmpty()
        if (apiBase.isEmpty() || token.isEmpty()) return

        try {
            val url = URL("$apiBase/api/jarvis/whatsapp/urgent")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4000
                readTimeout = 4000
                setRequestProperty("x-session-token", token)
            }
            if (conn.responseCode in 200..299) {
                val body = conn.inputStream.bufferedReader().readText()
                val json = JSONObject(body)
                val arr = json.optJSONArray("alerts") ?: return
                val seen = prefs.getStringSet(KEY_SEEN_IDS, emptySet())?.toMutableSet() ?: mutableSetOf()
                var changed = false
                for (i in 0 until arr.length()) {
                    val item = arr.optJSONObject(i) ?: continue
                    val id = item.optString("id")
                    if (id.isNotBlank() && !seen.contains(id)) {
                        seen.add(id)
                        changed = true
                        val sender = item.optString("sender_name").ifBlank { item.optString("sender_phone", "Kisi") }
                        val msg = item.optString("message", "Urgent kaam hai")
                        handler.post { triggerUrgentAlarm(id, sender, msg) }
                    }
                }
                if (changed) {
                    val trimmed = seen.toList().takeLast(50).toSet()
                    prefs.edit().putStringSet(KEY_SEEN_IDS, trimmed).apply()
                }
            }
            conn.disconnect()
        } catch (_: Exception) {
            // Ignore transient network errors in background
        }

        // Also poll scheduled reminders so phone rings & speaks even when locked
        try {
            val rUrl = URL("$apiBase/api/jarvis/reminders")
            val rConn = (rUrl.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 4000
                readTimeout = 4000
                setRequestProperty("x-session-token", token)
            }
            if (rConn.responseCode in 200..299) {
                val body = rConn.inputStream.bufferedReader().readText()
                val json = JSONObject(body)
                val arr = json.optJSONArray("reminders")
                if (arr != null) {
                    val seen = prefs.getStringSet(KEY_SEEN_IDS, emptySet())?.toMutableSet() ?: mutableSetOf()
                    val now = System.currentTimeMillis()
                    var changed = false
                    for (i in 0 until arr.length()) {
                        val item = arr.optJSONObject(i) ?: continue
                        val id = item.optString("id")
                        val dueAt = item.optLong("due_at_ms", Long.MAX_VALUE)
                        if (id.isNotBlank() && dueAt <= now + 1500L && !seen.contains(id)) {
                            seen.add(id)
                            changed = true
                            val msg = item.optString("message", "Scheduled Reminder")
                            handler.post { triggerUrgentAlarm(id, "JARVIS Timer", msg, isCall = false, isReminder = true) }
                        }
                    }
                    if (changed) {
                        prefs.edit().putStringSet(KEY_SEEN_IDS, seen.toList().takeLast(50).toSet()).apply()
                    }
                }
            }
            rConn.disconnect()
        } catch (_: Exception) {}

        // Report GPS location every 60s (or every 15s in Lost Mode) if user granted Location permission
        val intervalMs = if (lostModeActive) 15_000L else 60_000L
        val nowMs = System.currentTimeMillis()
        if (nowMs - lastLocationSentAt >= intervalMs) {
            lastLocationSentAt = nowMs
            reportDeviceLocationIfPermitted(apiBase, token)
        }
    }

    private fun reportDeviceLocationIfPermitted(apiBase: String, token: String) {
        val hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return

        try {
            val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
            var best: Location? = null
            if (hasFine && lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                best = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)
            }
            if (best == null && lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                best = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
            }
            if (best == null) return

            val bm = getSystemService(Context.BATTERY_SERVICE) as BatteryManager
            val pct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
            val payload = JSONObject()
                .put("deviceId", "${Build.MANUFACTURER}_${Build.MODEL}".replace(" ", "_"))
                .put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}")
                .put("lat", best.latitude)
                .put("lng", best.longitude)
                .put("accuracy", best.accuracy.toDouble())
                .put("batteryPct", pct)
                .put("charging", bm.isCharging)

            val conn = (URL("$apiBase/api/jarvis/devices/location").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 4000
                readTimeout = 4000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-session-token", token)
            }
            conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            if (conn.responseCode in 200..299) {
                val resp = JSONObject(conn.inputStream.bufferedReader().readText())
                lostModeActive = resp.optBoolean("lostMode", false)
            }
            conn.disconnect()
        } catch (_: Exception) {}
    }

    private fun triggerUrgentAlarm(
        alertId: String,
        sender: String,
        message: String,
        isCall: Boolean = false,
        isReminder: Boolean = false
    ) {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val userName = prefs.getString(KEY_USER_NAME, "Himesh")?.ifBlank { "Himesh" } ?: "Himesh"

        // 1. Brief WakeLock so ring & TTS finish even with screen locked
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (wakeLock?.isHeld != true) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "jarvis:UrgentWakeLock")
                wakeLock?.acquire(24_000L)
            }
        } catch (_: Exception) {}

        // 2. Vibrate phone strongly
        try {
            val pattern = longArrayOf(0, 700, 200, 700, 200, 900, 250, 700)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
            } else {
                @Suppress("DEPRECATION")
                val v = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                v.vibrate(VibrationEffect.createWaveform(pattern, -1))
            }
        } catch (_: Exception) {}

        // 3. Looping Ringtone / Alarm sound (ducked briefly when TTS speaks so name is crystal clear)
        try {
            activeRingtone?.stop()
            val uri = if (isReminder) {
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            } else {
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            }
            val rt = RingtoneManager.getRingtone(applicationContext, uri)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                rt?.isLooping = true
                rt?.audioAttributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            }
            activeRingtone = rt
            rt?.play()
        } catch (_: Exception) {}

        // 4. Pause ringtone briefly at 2.8s so TTS voice is crystal clear, then resume ring if needed
        val speech = when {
            isReminder -> "Bhai $userName, aapka timer aur reminder complete ho gaya hai — $message. Pehle yeh kaam kar lijiye!"
            isCall -> "Bhai, $sender ka urgent call aa raha hai! Inko aapse urgent baat karni hai, pehle aap inse baat karo!"
            else -> "Bhai, $sender ka urgent message aaya hai! Inko aapse urgent baat karni hai, pehle aap inse baat karo!"
        }
        handler.postDelayed({
            try { activeRingtone?.stop() } catch (_: Exception) {}
            speakUrgent(speech)
        }, 2800L)
        handler.postDelayed({
            try { activeRingtone?.play() } catch (_: Exception) {}
        }, 8500L)

        // 5. High-priority Lock-Screen Notification with Stop Ring action
        val openPending = PendingIntent.getActivity(
            this, 10,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopPending = PendingIntent.getBroadcast(
            this, 11,
            Intent(this, UrgentAlertActionReceiver::class.java).setAction(ACTION_STOP_RING),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val alertNotif = NotificationCompat.Builder(this, CHANNEL_ALERT)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle("🚨 URGENT: $sender")
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText("$userName, $sender ko aapse urgent kaam hai:\n\"$message\""))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setFullScreenIntent(openPending, true)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop Ring", stopPending)
            .build()

        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(NOTIF_ALERT_ID + (alertId.hashCode() and 0xFF), alertNotif)

        // Auto-stop ringtone after 15 seconds
        handler.postDelayed({ stopAlertSoundAndVibration() }, 15_000L)
    }

    private fun speakUrgent(text: String) {
        if (!ttsReady) {
            pendingSpeech = text
            return
        }
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        tts?.setAudioAttributes(attrs)
        tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "jarvis_urgent_${System.currentTimeMillis()}")
    }

    private fun stopAlertSoundAndVibration() {
        try {
            activeRingtone?.stop()
            activeRingtone = null
        } catch (_: Exception) {}
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {}
    }
}
