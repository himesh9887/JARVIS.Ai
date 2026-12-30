package com.aura.jarvis

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class UrgentAlertActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == JarvisUrgentAlertService.ACTION_STOP_RING) {
            val stopIntent = Intent(context, JarvisUrgentAlertService::class.java).apply {
                action = JarvisUrgentAlertService.ACTION_STOP_RING
            }
            context.startService(stopIntent)
        }
    }
}
