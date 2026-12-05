# Plan and decisions

**Goal.** A parent's phone (a plain web page) pairs with an Android TV app through a short code, sends a YouTube video, and sets a timer that ends in a "time's up" screen. The TV runs in kiosk mode.

## Decisions

- **One web app for both sides.** The TV app is a thin Kotlin shell around the `web/tv/` page, so updates ship through GitHub Pages.
- **Relay:** a Durable Object room in the shared Cloudflare worker (project `km`). No LAN discovery: browsers cannot find devices on the Wi-Fi, and an https page cannot call an http TV.
- **Pairing:** 6-character code, valid 24 hours, up to 8 parents per TV, TV secret key protects the room.
- **Timer lives on the TV.** The end time is saved there, so a restart does not reset it. Parents can extend, cancel or stop it. The "time's up" screen has no dismiss on the TV.
- **Embed-blocked videos:** the TV reports the YouTube player error; the phone tells the parent. The TV shows a neutral screen.
- **No content filtering** for now: only parents can send videos.
- **Power-off is not assumed.** The "time's up" screen comes first.

## Kiosk approach

1. **Soft kiosk (planned):** the app is the Home (launcher) app, reopens itself, starts on boot, ignores Back. No computer or ADB needed.
2. **Strict kiosk (optional later):** device-owner lock task mode. Needs a one-time `adb` command on a TV with no accounts added.

## Signing the TV app

Release APKs are signed in GitHub Actions from four repository secrets: `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`. The keystore is never committed.

## Not yet decided

Nearby-TV list (same public IP, like Snapdrop) as an extra on top of the code.
