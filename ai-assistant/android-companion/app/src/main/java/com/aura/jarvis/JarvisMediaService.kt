package com.aura.jarvis

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.app.NotificationCompat

/**
 * Foreground Media Service that keeps songs / YouTube audio playing in the background
 * even after the user swipes JARVIS away from Recents, until explicitly stopped.
 */
class JarvisMediaService : Service() {

    companion object {
        const val CHANNEL_MEDIA = "jarvis_bg_media"
        const val NOTIF_MEDIA_ID = 4201
        const val ACTION_PLAY = "com.aura.jarvis.MEDIA_PLAY"
        const val ACTION_STOP = "com.aura.jarvis.MEDIA_STOP"
        const val EXTRA_EMBED_URL = "extra_embed_url"
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_CHANNEL = "extra_channel"

        @Volatile
        var isPlaying: Boolean = false
    }

    private var playerWebView: WebView? = null
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopPlayback()
                return START_NOT_STICKY
            }
            ACTION_PLAY -> {
                val embedUrl = intent.getStringExtra(EXTRA_EMBED_URL)?.trim().orEmpty()
                val title = intent.getStringExtra(EXTRA_TITLE)?.ifBlank { "JARVIS Background Music" } ?: "JARVIS Background Music"
                val channel = intent.getStringExtra(EXTRA_CHANNEL)?.ifBlank { "YouTube Audio" } ?: "YouTube Audio"
                if (embedUrl.isNotEmpty()) {
                    startForegroundMedia(title, channel)
                    acquireWakeLock()
                    ensurePlayerWebView().loadUrl(embedUrl)
                    isPlaying = true
                }
            }
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep playing in background even when user swipes JARVIS from Recents
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        stopPlayback()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensurePlayerWebView(): WebView {
        playerWebView?.let { return it }
        val wv = WebView(applicationContext).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            webViewClient = WebViewClient()
            webChromeClient = WebChromeClient()
        }
        playerWebView = wv
        return wv
    }

    private fun startForegroundMedia(title: String, channel: String) {
        val openPending = PendingIntent.getActivity(
            this, 20,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopPending = PendingIntent.getService(
            this, 21,
            Intent(this, JarvisMediaService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notif = NotificationCompat.Builder(this, CHANNEL_MEDIA)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("🎵 $title")
            .setContentText("Playing in background • $channel")
            .setOngoing(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_media_pause, "Stop Music", stopPending)
            .build()

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIF_MEDIA_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIF_MEDIA_ID, notif)
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val chan = NotificationChannel(
                CHANNEL_MEDIA,
                "JARVIS Background Music",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            nm.createNotificationChannel(chan)
        }
    }

    private fun acquireWakeLock() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (wakeLock?.isHeld != true) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "jarvis:MediaWakeLock")
                wakeLock?.acquire(4 * 60 * 60 * 1000L) // up to 4 hours
            }
        } catch (_: Exception) {}
    }

    private fun stopPlayback() {
        isPlaying = false
        try {
            playerWebView?.loadUrl("about:blank")
            playerWebView?.destroy()
            playerWebView = null
        } catch (_: Exception) {}
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {}
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }
}
