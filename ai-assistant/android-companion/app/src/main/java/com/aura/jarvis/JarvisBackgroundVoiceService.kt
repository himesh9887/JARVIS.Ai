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
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Sticky Foreground Service that keeps JARVIS listening in the background even when the user
 * swipes the app from recents or locks the phone.
 * - If MainActivity/WebView is alive, forwards recognized speech to window.__onNativeBackgroundVoiceCommand
 * - If MainActivity is closed, executes the command directly via /api/jarvis/command and speaks the reply via TTS.
 */
class JarvisBackgroundVoiceService : Service(), TextToSpeech.OnInitListener {

    companion object {
        const val PREFS = "jarvis_bg_voice_prefs"
        const val KEY_ENABLED = "bg_voice_enabled"
        const val KEY_API_BASE = "api_base"
        const val KEY_TOKEN = "session_token"
        const val KEY_USER_NAME = "user_name"

        const val CHANNEL_VOICE = "jarvis_bg_voice_channel"
        const val NOTIF_VOICE_ID = 4201

        const val ACTION_START = "com.aura.jarvis.ACTION_START_BG_VOICE"
        const val ACTION_STOP = "com.aura.jarvis.ACTION_STOP_BG_VOICE"

        @Volatile
        var isRunning: Boolean = false

        @Volatile
        var onCommandListener: ((String) -> Boolean)? = null
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private var wakeLock: PowerManager.WakeLock? = null
    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var isListening = false
    private var isSpeaking = false
    private var shouldKeepListening = false

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        createNotificationChannel()
        tts = TextToSpeech(this, this)
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Jarvis::BgVoiceWakeLock").apply {
            setReferenceCounted(false)
            acquire(6 * 60 * 60 * 1000L)
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            val res = tts?.setLanguage(Locale("en", "IN"))
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts?.language = Locale.US
            }
            tts?.setSpeechRate(1.02f)
            ttsReady = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            shouldKeepListening = false
            getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, false).apply()
            stopListening()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        startForegroundNotification()
        shouldKeepListening = true
        getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, true).apply()

        mainHandler.post { startListeningLoop() }
        return START_STICKY
    }

    private fun startForegroundNotification() {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val openPending = PendingIntent.getActivity(
            this, 0, openIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, JarvisBackgroundVoiceService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this, 1, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif: Notification = NotificationCompat.Builder(this, CHANNEL_VOICE)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("JARVIS Always-On Voice Active")
            .setContentText("Background mein aapki commands sun raha hoon. Bolne ke liye ready!")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_media_pause, "Stop Listening", stopPending)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            }
            startForeground(NOTIF_VOICE_ID, notif, fgsType)
        } else {
            startForeground(NOTIF_VOICE_ID, notif)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                CHANNEL_VOICE,
                "JARVIS Background Voice",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps JARVIS listening in the background even when app is closed."
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun hasMicPermission(): Boolean {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    }

    private fun startListeningLoop() {
        if (!shouldKeepListening || isSpeaking || isListening) return
        if (!hasMicPermission() || !SpeechRecognizer.isRecognitionAvailable(this)) {
            scheduleRestart(4000L)
            return
        }

        try {
            recognizer?.destroy()
            recognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
                setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) { isListening = true }
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() { isListening = false }

                    override fun onError(error: Int) {
                        isListening = false
                        val delay = when (error) {
                            SpeechRecognizer.ERROR_NO_MATCH,
                            SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> 450L
                            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> 1200L
                            else -> 2000L
                        }
                        scheduleRestart(delay)
                    }

                    override fun onResults(results: Bundle?) {
                        isListening = false
                        val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        val text = matches?.firstOrNull()?.trim().orEmpty()
                        if (text.isNotEmpty()) {
                            handleRecognizedCommand(text)
                        } else {
                            scheduleRestart(450L)
                        }
                    }

                    override fun onPartialResults(partialResults: Bundle?) {}
                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })
            }

            val recIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
            }
            isListening = true
            recognizer?.startListening(recIntent)
        } catch (_: Exception) {
            isListening = false
            scheduleRestart(2500L)
        }
    }

    private fun scheduleRestart(delayMs: Long) {
        if (!shouldKeepListening) return
        mainHandler.removeCallbacks(restartRunnable)
        mainHandler.postDelayed(restartRunnable, delayMs)
    }

    private val restartRunnable = Runnable { startListeningLoop() }

    private fun stopListening() {
        mainHandler.removeCallbacks(restartRunnable)
        isListening = false
        try {
            recognizer?.cancel()
            recognizer?.destroy()
        } catch (_: Exception) {}
        recognizer = null
    }

    private fun handleRecognizedCommand(transcript: String) {
        // 1. If MainActivity WebView is alive, route directly to the React UI so ElevenLabs & full UI actions run
        val handledByWeb = try {
            onCommandListener?.invoke(transcript) == true
        } catch (_: Exception) {
            false
        }
        if (handledByWeb) {
            scheduleRestart(1800L)
            return
        }

        // 2. App is closed/swiped from recents: execute command directly via backend API and speak reply
        ioExecutor.execute {
            val reply = executeCommandViaBackend(transcript)
            mainHandler.post {
                if (!reply.isNullOrBlank()) {
                    speakInBackground(reply)
                } else {
                    scheduleRestart(900L)
                }
            }
        }
    }

    private fun executeCommandViaBackend(transcript: String): String? {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val urgentPrefs = getSharedPreferences(JarvisUrgentAlertService.PREFS, Context.MODE_PRIVATE)
        val apiBase = (prefs.getString(KEY_API_BASE, null)
            ?: urgentPrefs.getString(JarvisUrgentAlertService.KEY_API_BASE, null))
            ?.trim()?.trimEnd('/') ?: return null
        val token = (prefs.getString(KEY_TOKEN, null)
            ?: urgentPrefs.getString(JarvisUrgentAlertService.KEY_TOKEN, null))
            ?.trim() ?: return null

        return try {
            val url = URL("$apiBase/api/jarvis/command")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10000
                readTimeout = 20000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("x-session-token", token)
            }
            val payload = JSONObject().apply {
                put("text", transcript)
                put("source", "android-bg-voice")
            }.toString()
            conn.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }

            val code = conn.responseCode
            val body = (if (code in 200..299) conn.inputStream else conn.errorStream)
                ?.bufferedReader()?.readText().orEmpty()
            conn.disconnect()
            if (code in 200..299 && body.isNotEmpty()) {
                val json = JSONObject(body)
                json.optString("reply").ifBlank { json.optString("message") }.takeIf { it.isNotBlank() }
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun speakInBackground(text: String) {
        if (!ttsReady) {
            scheduleRestart(1200L)
            return
        }
        isSpeaking = true
        stopListening()
        val clean = text.replace(Regex("[*_`#]"), "").take(450)
        tts?.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "jarvis_bg_${System.currentTimeMillis()}")
        // Resume listening after estimated speech duration
        val estMs = (clean.length * 58L).coerceIn(1800L, 12000L)
        mainHandler.postDelayed({
            isSpeaking = false
            scheduleRestart(450L)
        }, estMs)
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (shouldKeepListening) {
            val restartIntent = Intent(applicationContext, JarvisBackgroundVoiceService::class.java).apply {
                action = ACTION_START
            }
            val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PendingIntent.getForegroundService(
                    applicationContext, 4202, restartIntent,
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                )
            } else {
                PendingIntent.getService(
                    applicationContext, 4202, restartIntent,
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                )
            }
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 800L, pi)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isRunning = false
        shouldKeepListening = false
        stopListening()
        try { tts?.stop(); tts?.shutdown() } catch (_: Exception) {}
        try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (_: Exception) {}
        ioExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
