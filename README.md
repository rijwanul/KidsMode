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

Also on the phone: changing the parental code needs the old code; **Settings > Connect to a different TV** moves the phone (and a logged-in account, with the new TV's parental code) to another TV or to one whose code was reset. The message board has **Keep open** (until a remote button is pressed), **Randomness** (random colour and font, Bengali fonts for Bengali text) and an **Effect** (confetti, balloons, cakes or your own emoji). **Nudge Time** (a switch under the message board, off by default) shows a message with a countdown on the TV every few minutes for a set time, for meal times and the like; it cannot be closed from the remote. The TV page keeps an offline copy so it starts quickly after a power-on. **Settings > When no timer is running** chooses between keeping the TV locked (default) and letting the kids use it freely between timers; the default timer and the daily limit accept custom minutes and seconds. **Settings > New pair code** makes a new code for the TV (needs the parental code); phones and accounts follow by themselves. A forgotten TV parental code is reset by reinstalling the TV app. The TV page updates itself within minutes after a new version is published (a TV page that is too old is flagged on the phone).

## <img src="https://unpkg.com/lucide-static@1.88.0/icons/images.svg" width="18" height="18" alt=""> Screens

<table>
<tr>
<td align="center"><img src="docs/assets/tv-screen.png" width="400" alt="TV pairing screen"><br><sub><img src="https://unpkg.com/lucide-static@1.88.0/icons/tv.svg" width="18" height="18" alt=""> TV: the pairing code</sub></td>
<td align="center"><img src="docs/assets/tv-timesup.png" width="400" alt="TV time's up screen"><br><sub><img src="https://unpkg.com/lucide-static@1.88.0/icons/alarm-clock.svg" width="18" height="18" alt=""> TV: time's up, no way to dismiss it</sub></td>
<td align="center"><img src="docs/assets/parent-controls.png" width="170" alt="Parent phone controls"><br><sub><img src="https://unpkg.com/lucide-static@1.88.0/icons/smartphone.svg" width="18" height="18" alt=""> Phone: video and timer controls</sub></td>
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
  P->>W: command (play, timer…)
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

<div align="center"><sub>Built for one family's living room. Parent-controlled, no accounts, no tracking.</sub></div>
