package com.rijwanul.kidsmode

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Starts the watchdog and the app when the TV boots. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Kiosk.startWatchdog(context)
        if (!Kiosk.isSticky(context)) return // a parent turned Sticky off: the TV starts normally
        try {
            context.startActivity(Kiosk.launchIntent(context))
        } catch (_: Exception) {
            // blocked on some Android versions; the watchdog tries again every few seconds
        }
    }
}
