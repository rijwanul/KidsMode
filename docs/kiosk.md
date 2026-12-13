# Kiosk mode on the TV

> **Status:** the app builds, installs and its manifest is checked, but it has **not been run on a real TV yet**. The notes below say what each part is meant to do and what depends on the TV model.

## What the app does

- It shows the TV page (`/tv/`) full screen in a WebView. Back, Menu and every remote key do nothing; the page ignores keys too.
- **It can be the TV's Home app** (it declares the Home category). When it is chosen as Home, pressing Home, or closing the app, brings you back to KidsMode.
- **A watchdog service** checks every 3 seconds. If the screen is on and KidsMode is not in front, it brings it back.
- **It starts when the TV boots.**
- The timer and "time's up" lock are saved on the TV, so closing the app or power-cycling the TV does not reset them.
- **Sticky** (on by default, a switch on the phone): on = everything above. Off = no watchdog, no strict lock, the Home button goes to the TV's normal Home screen, and the app can be closed or uninstalled. The setting is saved on the TV.
- **One mode: the timer.** While the timer runs the app steps aside so the kids can use the TV's other apps; when it ends KidsMode returns with the "Time to rest" screen. *(YouTube mode and Take a break are deprecated and removed.)*
- **When no timer is running** (phone Settings): *Locked* (default) keeps KidsMode in front; *Free* lets the kids use the TV between timers. Time's up and a used-up daily limit always lock. The greeting after a power-off counts down from 10.
- **Power-off:** a TV switched off while locked stays locked when it comes back, unless the parent tapped "Ok, Allow power off". A running timer resumes with the time it had left. In every other case the default timer starts. "Start a New Session" (phone) starts a fresh timer after the lock.
- **Default timer and greeting**: after the TV has been fully powered off (not just standby), the TV says "Assalamualaikum" with a 3, 2, 1 countdown and tells how long the child can watch now and how much is left today. Then the default timer starts by itself, capped by what is left of the daily limit. A timer already running, or a "Time to rest" lock, is left alone.
- **Daily limit** (30 min, 1, 2, 3, 5 hours): time granted by timers and extra time is counted per day. A parent may always add more; only the start-up timer is capped.
- **Time to rest** has no dismiss button: it ends when a parent adds time (+10, +15, +30 or custom), starts a new session, or unlocks.
- **Unlock** (top right on the phone, needs the 4-digit parental code shared by all parents of the TV): stops the timer, ignores the daily limit and turns Sticky off, so the TV works normally. **Lock** puts everything back, with no code. Unlock steps the app aside to the TV's own Home screen (no KidsMode window to close); Lock applies in the background and does not bring KidsMode forward: it starts the default session (a timer, or unlimited), and the normal lock ("Time to rest") returns when that ends. With no default time set it only locks, and nothing stops the TV until a timer is started.
- **Message board**: a general message shows silently. Points, kids and the activity log are kept on the TV (see Rewards and kids in the README); an award shows a congratulation with applause and confetti, a deduction a calm blue screen.
- These buttons exist only for pages shown inside the app, and only for the KidsMode site, never for other sites such as YouTube.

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

- A running timer, or Sticky off lifts it for a while; the lock comes back afterwards (or when Sticky is switched on).
- A device-owner app cannot be uninstalled until it gives the role back. Use **Remove strict lock** on the phone's parent page first (under TV settings), then uninstall normally.
- If you never run that command, nothing changes: the app just uses the normal kiosk behavior above.

## Known limits

- While a timer runs, the page keeps running in the background so the phone can still reach it. This is built to work, but it has not been tried on a real TV yet.
- The default timer after a full power-off needs Android 7 or newer (it uses the TV's start counter).
- The TV's own power button and standby cannot be blocked.
- A very determined child with a remote can still try other routes (for example the TV's input or settings buttons on some models). Strict mode above closes most of these routes, but it needs the one-time `adb` step.
- Whether the watchdog may bring the app back depends on the Android version and the overlay permission above.

## Staying alive behind another app

When another app (YouTube, say) is on screen, the TV app moves its page into a 1 pixel window drawn over it. This needs "Display over other apps" for KidsMode (Settings > Apps > Special access). Android rarely removes an app that has a visible window, so the page keeps counting, the nudge fires and the phone sees the TV online. For a message, reward or nudge the window grows to the full screen, without taking focus or touches: the other app keeps playing, and its remote keeps working while the message is up. Without the permission the app falls back to coming to the front for a message, which pauses the other app. A "keep open" message is the one exception: its window takes the remote's keys, so any button closes it and gives the keys back.
