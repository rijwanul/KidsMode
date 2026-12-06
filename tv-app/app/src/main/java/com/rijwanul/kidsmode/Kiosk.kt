package com.rijwanul.kidsmode

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings

/** Shared kiosk helpers: the Sticky switch, the "step aside" window (a break, or a running timer in Timer-only mode) and the watchdog. */
object Kiosk {
    private const val PREFS = "kiosk"
    private const val PAUSED_UNTIL = "pausedUntil"
    private const val STICKY = "sticky"
    const val MAX_PAUSE_SECONDS = 480L * 60L

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isPaused(c: Context): Boolean = System.currentTimeMillis() < prefs(c).getLong(PAUSED_UNTIL, 0L)

    /** May KidsMode draw over other apps? (Settings > Apps > Special access > Display over other apps) */
    fun canOverlay(c: Context): Boolean = Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(c)

    /** Sticky is on unless a parent turned it off from the phone. Off: no watchdog, no lock, the app can be closed. */
    fun isSticky(c: Context): Boolean = prefs(c).getBoolean(STICKY, true)

    fun setSticky(c: Context, on: Boolean) = prefs(c).edit().putBoolean(STICKY, on).apply()

    /** Step aside: the watchdog stays quiet for this long (a break, or a timer running in Timer-only mode). */
    fun pauseForSeconds(c: Context, seconds: Long) {
        val s = seconds.coerceIn(1L, MAX_PAUSE_SECONDS)
        prefs(c).edit().putLong(PAUSED_UNTIL, System.currentTimeMillis() + s * 1000L).apply()
    }

    /** The TV's normal Home screen (the launcher that is not KidsMode), so the kids can open other apps during a break. */
    fun otherHome(c: Context): Intent? {
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val other = c.packageManager.queryIntentActivities(home, 0).firstOrNull { it.activityInfo.packageName != c.packageName } ?: return null
        return Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            .setClassName(other.activityInfo.packageName, other.activityInfo.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    /** How many times the TV has started (Android 7+). The page uses a new number to know the TV was fully powered off. */
    fun bootCount(c: Context): Int? =
        if (Build.VERSION.SDK_INT >= 24) Settings.Global.getInt(c.contentResolver, Settings.Global.BOOT_COUNT, -1).takeIf { it >= 0 } else null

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

    private fun dpm(c: Context) = c.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    /** True only after the optional one-time `adb shell dpm set-device-owner` step. */
    fun isDeviceOwner(c: Context): Boolean = dpm(c).isDeviceOwnerApp(c.packageName)

    /** Strict mode: allow KidsMode to lock the TV to itself (no Home, no recents, no status bar). */
    fun allowLockTask(c: Context) {
        val admin = ComponentName(c, KidsAdminReceiver::class.java)
        dpm(c).setLockTaskPackages(admin, arrayOf(c.packageName))
        if (Build.VERSION.SDK_INT >= 28) dpm(c).setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
    }

    /** Hands the device-owner role back, so the app can be uninstalled. Only does anything in strict mode. */
    fun releaseDeviceOwner(c: Context) {
        if (isDeviceOwner(c)) dpm(c).clearDeviceOwnerApp(c.packageName)
    }
}
