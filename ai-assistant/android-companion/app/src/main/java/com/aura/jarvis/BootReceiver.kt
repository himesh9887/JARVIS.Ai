package com.aura.jarvis

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == Intent.ACTION_BOOT_COMPLETED) {
            val prefs = context.getSharedPreferences(JarvisUrgentAlertService.PREFS, Context.MODE_PRIVATE)
            if (prefs.getBoolean(JarvisUrgentAlertService.KEY_ENABLED, false)) {
                val svc = Intent(context, JarvisUrgentAlertService::class.java).apply {
                    action = JarvisUrgentAlertService.ACTION_START
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(svc)
                } else {
                    context.startService(svc)
                }
            }
        }
    }
}
