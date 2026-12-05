package com.rijwanul.kidsmode

import android.app.admin.DeviceAdminReceiver

/**
 * Only needed for the optional strict mode: a one-time `adb shell dpm set-device-owner` makes KidsMode the device owner,
 * which allows Android's lock task mode (no Home, no recents, no status bar). See docs/kiosk.md. It does nothing otherwise.
 */
class KidsAdminReceiver : DeviceAdminReceiver()
