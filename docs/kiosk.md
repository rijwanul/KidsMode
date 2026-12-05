# Kiosk mode on the TV

> **Status:** the app builds, installs and its manifest is checked, but it has **not been run on a real TV yet**. The notes below say what each part is meant to do and what depends on the TV model.

## What the app does

- It shows the TV page (`/tv/`) full screen in a WebView. Back, Menu and every remote key do nothing; the page ignores keys too.
- **It can be the TV's Home app** (it declares the Home category). When it is chosen as Home, pressing Home, or closing the app, brings you back to KidsMode.
- **A watchdog service** checks every 3 seconds. If the screen is on and KidsMode is not in front, it brings it back.
- **It starts when the TV boots.**
- The timer and "time's up" lock are saved on the TV, so closing the app or power-cycling the TV does not reset them.
- A parent can leave kiosk from the phone ("Leave kiosk for 10 min"): the app opens the TV's Settings and the watchdog stays quiet for 10 minutes. This button exists only for pages shown inside the app, and only for the KidsMode site, never for other sites such as YouTube.

## Set it up (no computer needed)

1. Install **Downloader** from the TV's store. Open `github.com/rijwanul/KidsMode/releases/latest/download/KidsMode-TV.apk` (the repo must be public for this link to work) and install the APK. Allow "Install unknown apps" for Downloader when asked.
2. Open **KidsMode**. It shows a code; enter it on the phone's parent page.
3. **Make it the Home app.** Press Home on the remote. If the TV asks which Home app to use, choose KidsMode and "Always". Some Android TV and Google TV versions don't offer this; then rely on step 4.
4. **Allow "Display over other apps"** for KidsMode (Settings → Apps → Special app access, wording varies). This is what lets the watchdog bring the app back from the background on Android 10 and later. Some TVs hide this screen; see below.

## Optional: if the TV hides those settings

Both can be set from a computer with one-time `adb` commands (TV and computer on the same Wi-Fi, "USB/network debugging" turned on in the TV's developer options):

```
adb connect <tv-ip>:5555
adb shell appops set com.rijwanul.kidsmode SYSTEM_ALERT_WINDOW allow
adb shell cmd package set-home-activity com.rijwanul.kidsmode/.MainActivity
```

## Optional: strict mode (lock task)

For a tighter lock, make KidsMode the **device owner**. Then Android's lock task mode hides the Home button, recents and status bar and keeps the TV on the app. It needs a one-time `adb` step on a TV that has **no accounts added** (remove the Google account first, or factory-reset):

```
adb shell dpm set-device-owner com.rijwanul.kidsmode/.KidsAdminReceiver
```

Open KidsMode again and it locks itself in. Notes:

- "Leave kiosk for 10 min" on the phone unlocks it for a while (and opens Settings); the lock comes back afterwards.
- A device-owner app cannot be uninstalled until it gives the role back. Use **Remove strict lock** on the phone's parent page first (under TV app), then uninstall normally.
- If you never run that command, nothing changes: the app just uses the normal kiosk behavior above.

## Known limits

- The TV's own power button and standby cannot be blocked.
- A very determined child with a remote can still try other routes (for example the TV's input or settings buttons on some models). Strict mode above closes most of these routes, but it needs the one-time `adb` step.
- Whether the watchdog may bring the app back depends on the Android version and the overlay permission above.
