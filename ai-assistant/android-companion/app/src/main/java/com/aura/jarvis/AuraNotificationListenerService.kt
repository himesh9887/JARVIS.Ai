package com.aura.jarvis

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Optional Notification Listener Service.
 * Remains completely inactive unless the user explicitly enables Notification Access
 * in Android Settings -> Notification access AND enables consent in the Mobile UI.
 */
class AuraNotificationListenerService : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        // Only processes when explicitly consented; never collects or uploads private content silently.
        super.onNotificationPosted(sbn)
    }
}
