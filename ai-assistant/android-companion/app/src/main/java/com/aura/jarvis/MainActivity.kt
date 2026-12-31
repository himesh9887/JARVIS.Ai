package com.aura.jarvis

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.StatFs
import android.provider.AlarmClock
import android.provider.ContactsContract
import android.provider.MediaStore
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        // Notify web UI so Permission Center updates immediately with real OS status
        webView.post {
            webView.evaluateJavascript("window.dispatchEvent(new Event('visibilitychange'));", null)
        }
    }

    private val multiPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        webView.post {
            webView.evaluateJavascript("window.dispatchEvent(new Event('visibilitychange'));", null)
        }
    }

    private val screenShareLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK && result.data != null) {
            JarvisScreenShareService.onFrameListener = { dataUrl ->
                webView.post {
                    val escaped = JSONObject.quote(dataUrl)
                    webView.evaluateJavascript("window.__onMobileScreenFrame && window.__onMobileScreenFrame($escaped);", null)
                }
            }
            val svc = Intent(this, JarvisScreenShareService::class.java).apply {
                action = JarvisScreenShareService.ACTION_START
                putExtra(JarvisScreenShareService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(JarvisScreenShareService.EXTRA_DATA, result.data)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(svc)
            } else {
                startService(svc)
            }
        } else {
            webView.post {
                webView.evaluateJavascript("window.__onMobileScreenShareDenied && window.__onMobileScreenShareDenied();", null)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
        }
        webView.webViewClient = WebViewClient()
        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
                request?.grant(request.resources)
            }
        }
        webView.addJavascriptInterface(AuraAndroidBridge(this), "AuraAndroidBridge")
        webView.loadUrl(getString(R.string.aura_web_url))

        JarvisBackgroundVoiceService.onCommandListener = { transcript ->
            if (::webView.isInitialized) {
                webView.post {
                    val escaped = JSONObject.quote(transcript)
                    webView.evaluateJavascript(
                        "window.__onNativeBackgroundVoiceCommand && window.__onNativeBackgroundVoiceCommand($escaped);",
                        null
                    )
                }
                true
            } else {
                false
            }
        }
    }

    override fun onDestroy() {
        JarvisBackgroundVoiceService.onCommandListener = null
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) {
            webView.evaluateJavascript("window.dispatchEvent(new Event('visibilitychange'));", null)
        }
    }

    inner class AuraAndroidBridge(private val ctx: Context) {

        private fun mapPermKey(key: String): String? = when (key) {
            "microphone" -> Manifest.permission.RECORD_AUDIO
            "camera" -> Manifest.permission.CAMERA
            "location" -> Manifest.permission.ACCESS_FINE_LOCATION
            "contacts" -> Manifest.permission.READ_CONTACTS
            "notifications" -> if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null
            "photos_media" -> if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES else Manifest.permission.READ_EXTERNAL_STORAGE
            "bluetooth" -> if (Build.VERSION.SDK_INT >= 31) Manifest.permission.BLUETOOTH_CONNECT else null
            "calendar" -> Manifest.permission.READ_CALENDAR
            "nearby_devices" -> if (Build.VERSION.SDK_INT >= 33) Manifest.permission.NEARBY_WIFI_DEVICES else null
            else -> null
        }

        @JavascriptInterface
        fun getPlatformVersion(): String = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"

        @JavascriptInterface
        fun checkPermission(key: String): String {
            val perm = mapPermKey(key) ?: return "granted"
            val granted = ContextCompat.checkSelfPermission(ctx, perm) == PackageManager.PERMISSION_GRANTED
            return if (granted) "granted" else "not_requested"
        }

        @JavascriptInterface
        fun requestPermission(key: String) {
            val perm = mapPermKey(key) ?: return
            runOnUiThread { permLauncher.launch(perm) }
        }

        @JavascriptInterface
        fun requestAllPermissions() {
            val list = mutableListOf(
                Manifest.permission.RECORD_AUDIO,
                Manifest.permission.CAMERA,
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.READ_CONTACTS,
                Manifest.permission.READ_CALENDAR
            )
            if (Build.VERSION.SDK_INT >= 33) {
                list.add(Manifest.permission.POST_NOTIFICATIONS)
                list.add(Manifest.permission.READ_MEDIA_IMAGES)
                list.add(Manifest.permission.NEARBY_WIFI_DEVICES)
            } else {
                list.add(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
            if (Build.VERSION.SDK_INT >= 31) {
                list.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            runOnUiThread { multiPermLauncher.launch(list.toTypedArray()) }
        }

        @JavascriptInterface
        fun getAllContactsJson(): String {
            if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
                return "[]"
            }
            val arr = org.json.JSONArray()
            val cursor = ctx.contentResolver.query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                arrayOf(
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER
                ),
                null, null, null
            )
            cursor?.use {
                val nameIdx = it.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
                val numIdx = it.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
                while (it.moveToNext() && arr.length() < 1000) {
                    val name = if (nameIdx >= 0) it.getString(nameIdx) ?: "" else ""
                    val num = if (numIdx >= 0) it.getString(numIdx) ?: "" else ""
                    if (num.isNotBlank()) {
                        arr.put(JSONObject().put("name", name).put("phone", num))
                    }
                }
            }
            return arr.toString()
        }

        @JavascriptInterface
        fun openAppSettings() {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", packageName, null)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(intent)
        }

        @JavascriptInterface
        fun isPackageInstalled(pkg: String): Boolean {
            return try {
                packageManager.getPackageInfo(pkg, 0)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun openApp(pkg: String): Boolean {
            val launch = packageManager.getLaunchIntentForPackage(pkg) ?: return false
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(launch)
            return true
        }

        @JavascriptInterface
        fun resolveAndOpenApp(query: String): String {
            val key = query.trim().lowercase()
            val knownPackages = mapOf(
                "whatsapp" to "com.whatsapp",
                "whatsapp business" to "com.whatsapp.w4b",
                "chrome" to "com.android.chrome",
                "youtube" to "com.google.android.youtube",
                "gmail" to "com.google.android.gm",
                "maps" to "com.google.android.apps.maps",
                "google maps" to "com.google.android.apps.maps",
                "calendar" to "com.google.android.calendar",
                "spotify" to "com.spotify.music",
                "instagram" to "com.instagram.android",
                "gallery" to "com.google.android.apps.photos",
                "photos" to "com.google.android.apps.photos",
                "contacts" to "com.android.contacts",
                "messages" to "com.google.android.apps.messaging",
                "phone" to "com.google.android.dialer"
            )
            val pkg = knownPackages[key] ?: if (key.contains(".")) key else ""
            if (pkg.isNotEmpty()) {
                val launch = packageManager.getLaunchIntentForPackage(pkg)
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    ctx.startActivity(launch)
                    return JSONObject().put("status", "SUCCESS").put("packageName", pkg).toString()
                }
            }
            // Fallback: scan installed launchable apps by label
            val mainIntent = Intent(Intent.ACTION_MAIN, null).addCategory(Intent.CATEGORY_LAUNCHER)
            val apps = packageManager.queryIntentActivities(mainIntent, 0)
            val match = apps.firstOrNull {
                it.loadLabel(packageManager).toString().lowercase().contains(key)
            }
            if (match != null) {
                val resolvedPkg = match.activityInfo.packageName
                val launch = packageManager.getLaunchIntentForPackage(resolvedPkg)
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    ctx.startActivity(launch)
                    return JSONObject().put("status", "SUCCESS").put("packageName", resolvedPkg).toString()
                }
            }
            return JSONObject().put("status", "APP_NOT_INSTALLED").put("packageName", pkg).put("detail", "App '$query' not found on device.").toString()
        }

        @JavascriptInterface
        fun openWhatsAppChat(phoneDigits: String, text: String, business: Boolean): Boolean {
            val pkg = if (business) "com.whatsapp.w4b" else "com.whatsapp"
            if (!isPackageInstalled(pkg)) return false
            val url = if (phoneDigits.isNotBlank()) {
                "https://api.whatsapp.com/send?phone=$phoneDigits&text=${Uri.encode(text)}"
            } else {
                "https://api.whatsapp.com/send?text=${Uri.encode(text)}"
            }
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                setPackage(pkg)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(intent)
            return true
        }

        @JavascriptInterface
        fun openDialer(phone: String): Boolean {
            val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone")).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(intent)
            return true
        }

        @JavascriptInterface
        fun prepareSms(phone: String, body: String): Boolean {
            val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$phone")).apply {
                putExtra("sms_body", body)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(intent)
            return true
        }

        @JavascriptInterface
        fun openCamera(): Boolean {
            val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(intent)
            return true
        }

        @JavascriptInterface
        fun openSettings(target: String): Boolean {
            val action = when (target) {
                "wifi" -> Settings.ACTION_WIFI_SETTINGS
                "bluetooth" -> Settings.ACTION_BLUETOOTH_SETTINGS
                else -> Settings.ACTION_SETTINGS
            }
            ctx.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return true
        }

        @JavascriptInterface
        fun setTimer(seconds: Int, label: String): Boolean {
            val intent = Intent(AlarmClock.ACTION_SET_TIMER).apply {
                putExtra(AlarmClock.EXTRA_LENGTH, seconds)
                putExtra(AlarmClock.EXTRA_MESSAGE, label)
                putExtra(AlarmClock.EXTRA_SKIP_UI, false)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            ctx.startActivity(intent)
            return true
        }

        @JavascriptInterface
        fun getBatteryInfo(): String {
            val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
            val pct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
            return JSONObject().put("percent", pct).put("charging", bm.isCharging).toString()
        }

        @JavascriptInterface
        fun getStorageInfo(): String {
            val stat = StatFs(Environment.getDataDirectory().path)
            val totalMb = (stat.totalBytes / (1024 * 1024))
            val freeMb = (stat.availableBytes / (1024 * 1024))
            return JSONObject().put("totalMb", totalMb).put("freeMb", freeMb).toString()
        }

        @JavascriptInterface
        fun isNotificationListenerEnabled(): Boolean {
            val flat = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: ""
            return flat.contains(packageName)
        }

        @JavascriptInterface
        fun openNotificationListenerSettings() {
            ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }

        @JavascriptInterface
        fun syncUrgentGuardSession(apiBase: String, token: String, userName: String) {
            val prefs = ctx.getSharedPreferences(JarvisUrgentAlertService.PREFS, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(JarvisUrgentAlertService.KEY_API_BASE, apiBase.trim().trimEnd('/'))
                .putString(JarvisUrgentAlertService.KEY_TOKEN, token.trim())
                .putString(JarvisUrgentAlertService.KEY_USER_NAME, userName.trim().ifBlank { "Himesh" })
                .putBoolean(JarvisUrgentAlertService.KEY_ENABLED, true)
                .apply()
            startUrgentGuardService()
        }

        @JavascriptInterface
        fun startUrgentGuardService(): Boolean {
            val prefs = ctx.getSharedPreferences(JarvisUrgentAlertService.PREFS, Context.MODE_PRIVATE)
            prefs.edit().putBoolean(JarvisUrgentAlertService.KEY_ENABLED, true).apply()
            val svc = Intent(ctx, JarvisUrgentAlertService::class.java).apply {
                action = JarvisUrgentAlertService.ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(svc)
            } else {
                ctx.startService(svc)
            }
            try {
                val pm = ctx.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
                if (!pm.isIgnoringBatteryOptimizations(packageName)) {
                    requestIgnoreBatteryOptimizations()
                }
            } catch (_: Exception) {}
            return true
        }

        @JavascriptInterface
        fun stopUrgentGuardService(): Boolean {
            val prefs = ctx.getSharedPreferences(JarvisUrgentAlertService.PREFS, Context.MODE_PRIVATE)
            prefs.edit().putBoolean(JarvisUrgentAlertService.KEY_ENABLED, false).apply()
            ctx.stopService(Intent(ctx, JarvisUrgentAlertService::class.java))
            return true
        }

        @JavascriptInterface
        fun isUrgentGuardRunning(): Boolean = JarvisUrgentAlertService.isRunning

        @JavascriptInterface
        fun triggerTestUrgentRing(senderName: String, message: String): Boolean {
            val svc = Intent(ctx, JarvisUrgentAlertService::class.java).apply {
                action = JarvisUrgentAlertService.ACTION_TRIGGER_URGENT
                putExtra(JarvisUrgentAlertService.EXTRA_SENDER, senderName.ifBlank { "Test Contact" })
                putExtra(JarvisUrgentAlertService.EXTRA_MESSAGE, message.ifBlank { "Urgent baat karni hai, please call karo!" })
                putExtra(JarvisUrgentAlertService.EXTRA_ALERT_ID, "test_${System.currentTimeMillis()}")
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(svc)
            } else {
                ctx.startService(svc)
            }
            try {
                val pm = ctx.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
                if (!pm.isIgnoringBatteryOptimizations(packageName)) {
                    requestIgnoreBatteryOptimizations()
                }
            } catch (_: Exception) {}
            return true
        }

        @JavascriptInterface
        fun playBackgroundMedia(embedUrl: String, title: String, channel: String): Boolean {
            val svc = Intent(ctx, JarvisMediaService::class.java).apply {
                action = JarvisMediaService.ACTION_PLAY
                putExtra(JarvisMediaService.EXTRA_EMBED_URL, embedUrl)
                putExtra(JarvisMediaService.EXTRA_TITLE, title)
                putExtra(JarvisMediaService.EXTRA_CHANNEL, channel)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(svc)
            } else {
                ctx.startService(svc)
            }
            try {
                val pm = ctx.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
                if (!pm.isIgnoringBatteryOptimizations(packageName)) {
                    requestIgnoreBatteryOptimizations()
                }
            } catch (_: Exception) {}
            return true
        }

        @JavascriptInterface
        fun stopBackgroundMedia(): Boolean {
            val svc = Intent(ctx, JarvisMediaService::class.java).apply {
                action = JarvisMediaService.ACTION_STOP
            }
            ctx.startService(svc)
            return true
        }

        @JavascriptInterface
        fun requestIgnoreBatteryOptimizations(): Boolean {
            return try {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:$packageName")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                ctx.startActivity(intent)
                true
            } catch (_: Exception) {
                openAppSettings()
                false
            }
        }

        @JavascriptInterface
        fun setTorch(enabled: Boolean): Boolean {
            return try {
                val cm = ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager
                val camId = cm.cameraIdList.firstOrNull { id ->
                    cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
                } ?: return false
                cm.setTorchMode(camId, enabled)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun startLiveScreenShare(): Boolean {
            val mpm = ctx.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            runOnUiThread {
                screenShareLauncher.launch(mpm.createScreenCaptureIntent())
            }
            return true
        }

        @JavascriptInterface
        fun stopLiveScreenShare(): Boolean {
            JarvisScreenShareService.onFrameListener = null
            val svc = Intent(ctx, JarvisScreenShareService::class.java).apply {
                action = JarvisScreenShareService.ACTION_STOP
            }
            ctx.startService(svc)
            return true
        }

        @JavascriptInterface
        fun startBackgroundVoiceService(apiBase: String, token: String, userName: String): Boolean {
            val prefs = ctx.getSharedPreferences(JarvisBackgroundVoiceService.PREFS, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(JarvisBackgroundVoiceService.KEY_API_BASE, apiBase.trim().trimEnd('/'))
                .putString(JarvisBackgroundVoiceService.KEY_TOKEN, token.trim())
                .putString(JarvisBackgroundVoiceService.KEY_USER_NAME, userName.trim().ifBlank { "Himesh" })
                .putBoolean(JarvisBackgroundVoiceService.KEY_ENABLED, true)
                .apply()
            val svc = Intent(ctx, JarvisBackgroundVoiceService::class.java).apply {
                action = JarvisBackgroundVoiceService.ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(svc)
            } else {
                ctx.startService(svc)
            }
            try {
                val pm = ctx.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
                if (!pm.isIgnoringBatteryOptimizations(packageName)) {
                    requestIgnoreBatteryOptimizations()
                }
            } catch (_: Exception) {}
            return true
        }

        @JavascriptInterface
        fun stopBackgroundVoiceService(): Boolean {
            val prefs = ctx.getSharedPreferences(JarvisBackgroundVoiceService.PREFS, Context.MODE_PRIVATE)
            prefs.edit().putBoolean(JarvisBackgroundVoiceService.KEY_ENABLED, false).apply()
            val svc = Intent(ctx, JarvisBackgroundVoiceService::class.java).apply {
                action = JarvisBackgroundVoiceService.ACTION_STOP
            }
            ctx.startService(svc)
            return true
        }

        @JavascriptInterface
        fun isBackgroundVoiceRunning(): Boolean = JarvisBackgroundVoiceService.isRunning
    }
}
