<div align="center">

<img src="docs/assets/icon.svg" width="120" alt="KidsMode logo">

# KidsMode

**Set the timer. Keep the TV in your hands.**
A parent's phone controls a kids' Android TV: set a screen-time timer and a daily limit, and the TV shows a "time's up" screen that only the parent can clear.

> **Deprecated: YouTube mode.** The built-in YouTube player mode (send a video link to play on the TV) has been removed. KidsMode now has one mode, the timer: while it runs the kids use the TV's own apps (such as YouTube), and when it ends KidsMode comes back with "Time to rest". The same goes for the separate "Take a break" feature, which was the same as starting a timer. Both may return later.

![Status](https://img.shields.io/badge/status-in%20development-orange)
![Platform](https://img.shields.io/badge/platform-Android%20TV-3DDC84?logo=android&logoColor=white)
![Kotlin](https://img.shields.io/badge/Kotlin-TV%20shell-7F52FF?logo=kotlin&logoColor=white)
![Web](https://img.shields.io/badge/controller-web%20%2F%20PWA-4285F4?logo=googlechrome&logoColor=white)
![Cloudflare](https://img.shields.io/badge/relay-Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white)
![Views](https://hits.sh/github.com/rijwanul/KidsMode.svg?label=views&color=blue)

</div>

---

## <img src="https://unpkg.com/lucide-static@1.88.0/icons/sparkles.svg" width="18" height="18" alt=""> What it does

| | Feature | Status |
|---|---|---|
| <img src="https://unpkg.com/lucide-static@1.88.0/icons/link.svg" width="18" height="18" alt=""> | **Pair with a code or a QR scan.** The TV shows a 6-character code and a QR code; the parent types the code or scans the QR on their phone. No app to install on the phone. | <img src="https://unpkg.com/lucide-static@1.88.0/icons/check.svg" width="18" height="18" alt=""> done |
| <img src="https://unpkg.com/lucide-static@1.88.0/icons/users.svg" width="18" height="18" alt=""> | **Several parents, one TV.** Up to 8 phones can share the same code and see the same state. | <img src="https://unpkg.com/lucide-static@1.88.0/icons/check.svg" width="18" height="18" alt=""> done |
| <img src="https://unpkg.com/lucide-static@1.88.0/icons/clock.svg" width="18" height="18" alt=""> | **24-hour pairing.** The phone remembers the TV for 24 hours, then the code expires and a new one is shown. With a parent account (user icon on the phone) it lasts 30 days. | <img src="https://unpkg.com/lucide-static@1.88.0/icons/check.svg" width="18" height="18" alt=""> done |
| <img src="https://unpkg.com/lucide-static@1.88.0/icons/timer.svg" width="18" height="18" alt=""> | **Timer** with extend, cancel and "stop now". Runs on the TV, so it survives a dropped connection. After a power-off it resumes with the time it had left. | <img src="https://unpkg.com/lucide-static@1.88.0/icons/check.svg" width="18" height="18" alt=""> done |
| <img src="https://unpkg.com/lucide-static@1.88.0/icons/octagon-x.svg" width="18" height="18" alt=""> | **"Time to rest" screen** with no dismiss button. It ends when a parent adds time, starts a new session or unlocks. If the TV is switched off while locked it stays locked, unless the parent taps "Ok, Allow power off". A daily limit, a 3-2-1 greeting after power-off, an Unlock with a parental code, and a message board with rewards are included. | <img src="https://unpkg.com/lucide-static@1.88.0/icons/check.svg" width="18" height="18" alt=""> done |
| <img src="https://unpkg.com/lucide-static@1.88.0/icons/lock.svg" width="18" height="18" alt=""> | **Kiosk mode.** The app is the TV's Home app, reopens itself if it is closed and starts on boot. Optional strict lock-task mode. A **Sticky** switch on the phone turns it off. Built, not yet tried on a real TV. | <img src="https://unpkg.com/lucide-static@1.88.0/icons/circle-dot.svg" width="18" height="18" alt="">  built |

### More features

- **Parent accounts (optional).** Create a username and password on the phone to keep a TV paired for 30 days instead of 24 hours. Up to 8 accounts per TV. There is no email and no password reset: a new account needs the TV's code and parental code.
- **Parental code.** A 4-digit code, set on first use, is needed to unlock the TV or change settings. Changing it needs the old code. A forgotten code is reset by reinstalling the TV app.
- **Phone idle lock.** The controller asks for the parental code again after the phone has been idle for a while (2 minutes by default, changeable in Settings). It works even while the TV is off.
- **While the TV is off.** The controller shows what the TV last reported with a "TV is off" banner. Settings (default timer, daily limit, fresh start, and so on) and the parental code can still be changed: they wait on the server and apply when the TV is back on. Timers, messages and Unlock need the TV on.
- **Default timer and daily limit.** Both accept custom minutes and seconds. The default timer starts after a power-on, with a 10 second greeting. A new session needs a default time to be set. "Change limit" sits next to the daily-limit line under the timer.
- **Fresh start after the TV was off.** On by default. If the TV was off (switched off at the wall, or put to sleep with the remote's power button) for at least a chosen time (0, 10, 15, 30 minutes, 1, 2 or 5 hours, or custom; 10 minutes by default), the next turn-on starts a new default session, even after "Time to rest". A shorter break resumes the running timer, and sleep counts toward it. Set a daily limit so this cannot be used to get extra time. Turn it off to keep the old rule (a locked TV stays locked until a parent presses "Ok, Allow power off").
- **Fresh start after the screensaver.** A separate switch and length with the same choices (on, 10 minutes by default). The screensaver counts as standby and toward a running timer; a long enough one starts a new default session when it ends. Needs the latest TV app to detect the screensaver.
- **Timer buttons.** 15, 30, 45 and 60 minutes, **Until daily limit** (free use with no countdown on the TV until the day's limit is used) and **Unlock fully**. While Sticky is on there is no Cancel, only **Stop TV now**. Unlock and Lock do not open a KidsMode window on the TV.
- **Unlimited default.** Choose "Unlimited" in the default timer list: a new session is free use until the daily limit (no countdown), or with no daily limit no timer at all.
- **Lock starts a session.** Pressing Lock after Unlock starts the default session without opening a window on the TV.
- **Usage.** Settings > Usage opens a page that shows how long the TV was on, how long it was off (at the wall or asleep), how long the screensaver ran and how many times it was locked, for today, 7 days and 30 days. It is kept on the TV and can be cleared with the parental code.
- **Test ping.** A button under the message board sends a test message to the TV and tells you whether the TV received it.
- **When no timer is running.** Choose between keeping the TV locked to KidsMode (default) and letting the kids use the TV freely between timers.
- **Rewards and kids.** A page below Nudge Time with three tabs. **Kids**: up to 10 kids with an emoji each; tap a kid (or Everyone) and press -10, +10, +20 or +50 (or a custom amount), with an optional reason and 5 seconds to undo. Points can go below zero. Awards and deductions both show on the TV (a calm screen for lost points). **Leaderboard**: choose Ranked (medals, rows slide when ranks change), Cards or Praise (kind words, no numbers); keep it on the TV home screen, or show it now for 30 seconds. Points count up with a floating +N when they change. A YouTube link (playlists work) plays below a strip with the title and the kids (emoji, name, points), looping, with Play and Pause on the phone. **Activity**: every change, by day, with undo. The TV keeps the points.
- **Background sound.** In Settings, a link (YouTube, or a direct mp3 link) that plays on the "Time to rest" screen, quieter under messages, and stops when KidsMode steps aside. A YouTube link shows a small video window in the corner because YouTube does not allow hidden players.
- **Message board.** Send a plain message. Options: **Keep open** (stays until a remote button is pressed, at most 1 hour), **Randomness** (random colour and font, with Bengali fonts for Bengali text) and an **Effect** (confetti, balloons, cakes or your own emoji).
- **Nudge Time.** For meal times and the like. A switch under the message board, off by default. When on, the TV shows your message with a countdown at a set interval, for a set period, and it cannot be closed with the remote. You choose how often ("Nudge every"), how long each nudge stays ("Nudge continues for", 5 to 99 seconds), the message, and the total period ("For"). Starting a nudge period also extends the TV timer to that length if the timer is shorter, within the daily limit. Nudging is not available while the TV is unlocked, and a power-off cancels it.
- **Change TV or pair code.** **Settings > Connect to a different TV** moves a phone (and its account) to another TV. **Settings > New pair code** gives the TV a new code; phones follow by themselves.
- **Automatic updates.** The TV page keeps an offline copy so it starts quickly after a power-on, and it updates itself within minutes of a new release. The phone warns if the TV page is too old.

## <img src="https://unpkg.com/lucide-static@1.88.0/icons/images.svg" width="18" height="18" alt=""> Screens

<table>
<tr>
<td align="center"><img src="docs/assets/tv-screen.png" width="400" alt="TV pairing screen"><br><sub><img src="https://unpkg.com/lucide-static@1.88.0/icons/tv.svg" width="18" height="18" alt=""> TV: the pairing code</sub></td>
<td align="center"><img src="docs/assets/tv-timesup.png" width="400" alt="TV time's up screen"><br><sub><img src="https://unpkg.com/lucide-static@1.88.0/icons/alarm-clock.svg" width="18" height="18" alt=""> TV: time's up, no way to dismiss it</sub></td>
<td align="center"><img src="docs/assets/parent-controls.png" width="170" alt="Parent phone controls"><br><sub><img src="https://unpkg.com/lucide-static@1.88.0/icons/smartphone.svg" width="18" height="18" alt=""> Phone: timer and message controls</sub></td>
</tr>
</table>

## <img src="https://unpkg.com/lucide-static@1.88.0/icons/puzzle.svg" width="18" height="18" alt=""> How it fits together

```mermaid
flowchart LR
  P1["Parent phone<br/>(web page / PWA)"] <-->|WebSocket| W
  P2["Second parent"] <-->|WebSocket| W
  W["Cloudflare Worker<br/>pairing room (Durable Object)"] <-->|WebSocket| T
  T["Android TV app<br/>Kotlin shell + WebView"]
  GH["GitHub Pages<br/>serves the web pages"] -.loads.-> P1
  GH -.loads.-> T
```

```mermaid
sequenceDiagram
  participant TV as TV
  participant W as Room
  participant P as Parent
  TV->>W: connect as TV (code K7M2QX + secret key)
  W-->>TV: room: 0 parents
  P->>W: connect with code K7M2QX
  W-->>P: room: TV online, 1 parent (+ last TV state)
  W-->>TV: room: 1 parent
  P->>W: command (timer, message…)
  W->>TV: command
  TV-->>W: state (what is on screen)
  W-->>P: state
```

- The **TV page and the TV app are the same web page.** The Android app is a thin shell that opens it, so most updates arrive through GitHub Pages with no re-installing.
- The **timer runs on the TV**, not the phone. The Worker only carries commands and status.
- The **code is the password**, valid for 24 hours (30 days once the TV has accounts), shown only on the TV. A TV's secret key stops anyone else from taking over its room.

## <img src="https://unpkg.com/lucide-static@1.88.0/icons/folder-tree.svg" width="18" height="18" alt=""> Repository layout

```
KidsMode/
├── web/                 static site (GitHub Pages)
│   ├── index.html       landing: "I'm a parent" / "This is the TV"
│   ├── tv/              TV page: pairing code, timer, time's up screen
│   ├── parent/          phone page (installable PWA)
│   ├── shared/          WebSocket client, styles
│   └── vendor/          QR code generator (MIT)
├── tv-app/              Android TV shell (Kotlin, Gradle)
├── docs/                plan, protocol, screenshots
└── .github/workflows/   Pages deploy, tests, signed APK build
```

The relay lives in the shared Cloudflare worker as project `KidsMode_km` (route `/km/*`), not in this repo.

## <img src="https://unpkg.com/lucide-static@1.88.0/icons/rocket.svg" width="18" height="18" alt=""> Try it

1. Open the **TV page** on a screen: `…/tv/`. It shows a code and a QR code.
2. On a phone, scan the QR code (or open `…/parent/`, enter the code and tap **Connect**).
3. Tap a timer preset. The phone shows *TV online* and how many parents are connected.

Run it locally: serve `web/` (`python3 -m http.server 8080`) and open `http://localhost:8080/tv/?api=ws://localhost:8787` with the Worker running locally. The `?api=` override only works on `localhost`.

## <img src="https://unpkg.com/lucide-static@1.88.0/icons/download.svg" width="18" height="18" alt=""> Install on the TV

1. On the TV, install **Downloader** and open `github.com/rijwanul/KidsMode/releases/latest/download/KidsMode-TV.apk`.
2. Open KidsMode, then enter the code it shows on the phone's parent page.
3. Make KidsMode the Home app and allow "Display over other apps". Steps and limits are in [`docs/kiosk.md`](docs/kiosk.md); how the APK is signed is in [`docs/signing.md`](docs/signing.md).
4. **Updating.** Open KidsMode from the TV's app drawer. If a newer release exists, an "Update app" button appears on the pairing screen; press OK, wait for the download, and choose Install. The first time, Android asks you to allow KidsMode to install apps. (This needs a version that already has the button, so the first update with it is installed the usual way.)

## <img src="https://unpkg.com/lucide-static@1.88.0/icons/route.svg" width="18" height="18" alt=""> Roadmap

- [x] **Phase 1: pairing.** Code on the TV, parents join, up to 8 parents, 24 hour lifetime, auto-reconnect.
- [x] **Phase 2: timer.** Timer controls, "time's up" screen. (YouTube playback was part of this phase and has been removed.)
- [x] **Phase 3: Android TV app.** WebView shell, Home app, relaunch on close, start on boot, signed APK built by GitHub Actions. *(Builds and is checked; the on-TV test is still to do.)*
- [x] **Phase 4: polish.** QR pairing, optional strict kiosk (device owner), docs and screenshots.
- [ ] **Next:** try it on the real TV and fix what that shows. Make the repo public and turn on Pages.

## <img src="https://unpkg.com/lucide-static@1.88.0/icons/book-open.svg" width="18" height="18" alt=""> More

- [`docs/plan.md`](docs/plan.md): decisions and the kiosk approach
- [`docs/protocol.md`](docs/protocol.md): messages between the TV, the Worker and the phones
- [`docs/kiosk.md`](docs/kiosk.md): how kiosk mode works and its limits
- [`docs/signing.md`](docs/signing.md): signing keys and GitHub secrets

---

<div align="center"><sub>Built for one family's living room. Parent-controlled, no tracking, accounts optional.</sub></div>
