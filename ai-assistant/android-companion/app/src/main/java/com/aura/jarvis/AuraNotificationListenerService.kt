package com.aura.jarvis

import android.app.Notification
import android.content.Context
import android.content.Intent
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Optional Notification Listener Service.
 * When the user grants Notification Access in Android Settings, detects incoming WhatsApp /
 * WhatsApp Business urgent messages AND incoming voice/video calls even when the phone is locked,
 * and triggers JarvisUrgentAlertService to ring, vibrate, and speak out loud.
 */
class AuraNotificationListenerService : NotificationListenerService() {

    private var lastTriggerAt = 0L

    private fun isUrgentText(text: String): Boolean {
        val lower = text.lowercase()
        val keywords = listOf(
            "urgent", "emergency", "asap", "very important", "call me", "call karo",
            "call kariye", "call kar", "phone uthao", "phone karo", "baat karni hai",
            "baat karna hai", "baat karo", "zaroori", "jaruri", "turant", "fatafat",
            "jaldi call", "hospital", "accident", "help me",
            "अर्जेंट", "जरूरी", "तुरंत", "इमरजेंसी", "बात करनी है", "कॉल करो"
        )
        return keywords.any { lower.contains(it) }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        super.onNotificationPosted(sbn)
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg != "com.whatsapp" && pkg != "com.whatsapp.w4b") return

        val prefs = getSharedPreferences(JarvisUrgentAlertService.PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(JarvisUrgentAlertService.KEY_ENABLED, true)) return

        val notif = sbn.notification ?: return
        val extras = notif.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        val combined = "$title $text"

        val isCall = notif.category == Notification.CATEGORY_CALL ||
            combined.contains("incoming voice call", ignoreCase = true) ||
            combined.contains("incoming video call", ignoreCase = true) ||
            combined.contains("whatsapp call", ignoreCase = true) ||
            combined.contains("calling", ignoreCase = true)

        if (!isCall && !isUrgentText(text)) return

        val now = System.currentTimeMillis()
        if (now - lastTriggerAt < 8000L) return
        lastTriggerAt = now

        val sender = title.ifBlank { "WhatsApp Contact" }
        val alertIntent = Intent(this, JarvisUrgentAlertService::class.java).apply {
            action = JarvisUrgentAlertService.ACTION_TRIGGER_URGENT
            putExtra(JarvisUrgentAlertService.EXTRA_SENDER, sender)
            putExtra(JarvisUrgentAlertService.EXTRA_MESSAGE, if (isCall) "Incoming WhatsApp Call" else text)
            putExtra(JarvisUrgentAlertService.EXTRA_ALERT_ID, "notif_${sbn.id}_$now")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(alertIntent)
        } else {
            startService(alertIntent)
        }
    }
}
