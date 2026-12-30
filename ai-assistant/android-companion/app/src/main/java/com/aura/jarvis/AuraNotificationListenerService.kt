package com.aura.jarvis

import android.app.Notification
import android.content.Context
import android.content.Intent
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * System-bound Notification Listener Service.
 * Android starts and binds this service automatically in the background (even if the user
 * has NOT opened the JARVIS app), once Notification Access is enabled in Android Settings.
 * Detects incoming WhatsApp / WhatsApp Business calls, urgent messages, and JARVIS urgent alerts,
 * then immediately rings, vibrates, and speaks the sender's name out loud.
 */
class AuraNotificationListenerService : NotificationListenerService() {

    private var lastTriggerAt = 0L

    override fun onListenerConnected() {
        super.onListenerConnected()
        // Auto-activate background guard even if user never opened the JARVIS app
        val prefs = getSharedPreferences(JarvisUrgentAlertService.PREFS, Context.MODE_PRIVATE)
        if (prefs.getBoolean(JarvisUrgentAlertService.KEY_ENABLED, true)) {
            val svc = Intent(this, JarvisUrgentAlertService::class.java).apply {
                action = JarvisUrgentAlertService.ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(svc)
            } else {
                startService(svc)
            }
        }
    }

    private fun isUrgentText(text: String): Boolean {
        val lower = text.lowercase()
        val keywords = listOf(
            "urgent", "emergency", "asap", "very important", "call me", "call karo",
            "call kariye", "call kar", "phone uthao", "phone karo", "baat karni hai",
            "baat karna hai", "baat karo", "zaroori", "jaruri", "turant", "fatafat",
            "jaldi call", "hospital", "accident", "help me", "urgent whatsapp alert",
            "अर्जेंट", "जरूरी", "तुरंत", "इमरजेंसी", "बात करनी है", "कॉल करो", "कॉल करिए"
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
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        val fullText = if (bigText.length > text.length) bigText else text
        val combined = "$title $fullText"

        val isCall = notif.category == Notification.CATEGORY_CALL ||
            combined.contains("incoming voice call", ignoreCase = true) ||
            combined.contains("incoming video call", ignoreCase = true) ||
            combined.contains("whatsapp call", ignoreCase = true) ||
            combined.contains("calling", ignoreCase = true)

        if (!isCall && !isUrgentText(fullText)) return

        val now = System.currentTimeMillis()
        if (now - lastTriggerAt < 8000L) return
        lastTriggerAt = now

        // Extract real sender name even from forwarded "URGENT WHATSAPP ALERT From: Name" notifications
        var sender = title.ifBlank { "Kisi" }
        val fromMatch = Regex("\\*?From:?\\*?\\s*([^\\n(]+)", RegexOption.IGNORE_CASE).find(fullText)
        if (fromMatch != null) {
            sender = fromMatch.groupValues[1].trim()
        }

        val alertIntent = Intent(this, JarvisUrgentAlertService::class.java).apply {
            action = JarvisUrgentAlertService.ACTION_TRIGGER_URGENT
            putExtra(JarvisUrgentAlertService.EXTRA_SENDER, sender)
            putExtra(JarvisUrgentAlertService.EXTRA_MESSAGE, if (isCall) "Incoming WhatsApp Call" else fullText)
            putExtra(JarvisUrgentAlertService.EXTRA_IS_CALL, isCall)
            putExtra(JarvisUrgentAlertService.EXTRA_IS_REMINDER, false)
            putExtra(JarvisUrgentAlertService.EXTRA_ALERT_ID, "notif_${sbn.id}_$now")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(alertIntent)
        } else {
            startService(alertIntent)
        }
    }
}
