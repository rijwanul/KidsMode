package com.rijwanul.kidsmode

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

/**
 * Watchdog: every few seconds, if the screen is on and KidsMode is not the app in front (and Sticky is on and no break or timer window is running), bring it back. Android 10+ only lets a background app do that if it may "display over other apps"
 * (or is the default Home app), so the launch is best effort.
 */
class KioskService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() {
            check()
            handler.postDelayed(this, INTERVAL_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundCompat()
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, INTERVAL_MS)
        return START_STICKY // the system restarts the service if it is killed
    }

    override fun onDestroy() {
        handler.removeCallbacks(tick)
        super.onDestroy()
    }

    private fun check() {
        if (!Kiosk.isSticky(this) || Kiosk.isPaused(this)) return
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!power.isInteractive) return // TV in standby: leave it alone
        if (inFront()) return
        try {
            startActivity(Kiosk.launchIntent(this))
        } catch (_: Exception) {
            // not allowed right now; try again next tick
        }
    }

    private fun inFront(): Boolean {
        val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val me = am.runningAppProcesses?.firstOrNull { it.processName == packageName } ?: return false
        return me.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }

    private fun startForegroundCompat() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "KidsMode", NotificationManager.IMPORTANCE_MIN))
        }
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
        val n = builder.setContentTitle("KidsMode is running").setSmallIcon(android.R.drawable.ic_media_play).build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE) else startForeground(1, n)
    }

    companion object {
        private const val CHANNEL = "kiosk"
        private const val INTERVAL_MS = 3000L
    }
}
