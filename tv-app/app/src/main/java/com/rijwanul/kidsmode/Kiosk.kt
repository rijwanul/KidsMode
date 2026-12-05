package com.rijwanul.kidsmode

import android.content.Context
import android.content.Intent
import android.os.Build

/** Shared kiosk helpers: the "parent is away from kiosk" pause window and starting the watchdog. */
object Kiosk {
    private const val PREFS = "kiosk"
    private const val PAUSED_UNTIL = "pausedUntil"
    const val PAUSE_MINUTES = 10L

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isPaused(c: Context): Boolean = System.currentTimeMillis() < prefs(c).getLong(PAUSED_UNTIL, 0L)

    /** A parent asked to leave kiosk (to change TV settings or update the app). The watchdog stays quiet for a while. */
    fun pauseFor(c: Context, minutes: Long = PAUSE_MINUTES) {
        prefs(c).edit().putLong(PAUSED_UNTIL, System.currentTimeMillis() + minutes * 60_000L).apply()
    }

    fun resume(c: Context) = prefs(c).edit().putLong(PAUSED_UNTIL, 0L).apply()

    fun startWatchdog(c: Context) {
        val i = Intent(c, KioskService::class.java)
        try {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i) else c.startService(i)
        } catch (_: Exception) {
            // the system refused (background limits); the next launch of the app starts it again
        }
    }

    fun launchIntent(c: Context): Intent =
        Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
}
