# Protocol

WebSocket: `wss://<worker>/km/ws/<CODE>?role=tv&k=<key>` for the TV, `?role=parent` for a phone.

- `CODE`: 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no `0 O 1 I`).
- `k`: the TV's secret key (16-64 chars of `A-Za-z0-9_-`). Only the first key used with a code can return as that TV.
- All messages are JSON objects with a string field `t` (max 32 chars), at most 2048 characters in total.
- Plain text `ping` gets `pong` (keep-alive; answered by the runtime). No `pong` within 8 s means reconnect.

## Direction

| From | To | Notes |
|---|---|---|
| Phone | TV only | commands |
| TV | all phones | state and replies |
| Room | everyone | `{"t":"room","tv":true,"parents":2,"expiresAt":<ms>}` when someone joins or leaves |

The TV's latest `{"t":"state",...}` is stored and sent to each phone that joins.

> **Deprecated: YouTube mode.** The messages `play`, `pause`, `resume`, `stop`, `break` and `config.mode`, and the state fields `mode`, `video`, `paused`, `brk`, were removed together with the YouTube player mode and the separate break. The TV now ignores them. A save from the old version that has a `mode` counts as finished setup.

## Messages

**Phone to TV (commands)**

| Message | Meaning |
|---|---|
| `{"t":"sync"}` | send me a fresh `state` (sent on every connect) |
| `{"t":"timer","op":"start","sec":90}` | start a timer (1 second to 480 minutes; `min` is still accepted) |
| `{"t":"timer","op":"extend","sec":900}` | add time; also lifts time's up |
| `{"t":"timer","op":"cancel"}` | remove the timer |
| `{"t":"timer","op":"stopnow"}` | end screen time immediately (time's up) |
| `{"t":"timer","op":"untilLimit"}` | a timer of what is left of the daily limit; the TV shows no countdown (`timer.free` is true). Replies `{"t":"reply","cmd":"untilLimit","ok":false,"err":"nolimit"|"used"}` when it cannot start |
| `{"t":"board","kind":"ping"}` | a test message ("Assalamualaikum, this is a test ping. It is working!"); the TV answers `{"t":"reply","cmd":"ping","ok":true}` |
| `{"t":"config","freshOn":true,"freshSec":600}` | "Fresh start after a break": on by default; after this many seconds off (power-off at the wall or standby) the next turn-on starts a new default session (0 to 172800 seconds) |
| `{"t":"config","defaultSec":-1}` | the default timer "Unlimited": a new session is free use until the daily limit (a free timer; no countdown), or with no daily limit no timer at all |
| `{"t":"config","saverOn":true,"saverSec":600}` | "Fresh start after the screensaver": its own switch and length (on and 10 minutes by default); a screensaver of at least this long starts a new default session when it ends. The app reports it with `window.kmSaver('start')` and `window.kmSaver('stop', ms)` |
| `{"t":"lock"}` | Lock (after Unlock): starts the default session without opening any window. With no default time set it replies `{"cmd":"lock","ok":true,"nodefault":true}`; with the day used up it shows "Time to rest" |
| `{"t":"clearstats","pin":"1234"}` | forget the usage figures (parental code needed); the state has `stats`: `today`, `d7`, `d30`, each `{on, off, sv, lk}` (seconds on, seconds off at the wall or asleep, seconds of screensaver, locks applied), kept 30 days on the TV |
| `{"t":"setpin","salt","hash"}` | sent by the room only (never by a phone): a parental code changed while the TV was off |
| `{"t":"config","done":true}` | finish the first-run setup (the TV remote does this too). The TV then greets and starts the default timer, as after a power-off |
| `{"t":"nudge","op":"on"}` / `"off"` / `{"op":"save","everySec":300,"forSec":15,"msg":"...","durSec":1800}` | Nudge Time: `on` starts a period (nudge every `everySec` for `forSec` seconds, for `durSec` in all) with the saved values; `off` cancels; `save` checks and stores values (replies `{"t":"reply","cmd":"nudge","ok":true}` or `err`: `every`, `for`, `dur`, `msg`, `longer`) and restarts a running period. Starting a period also stretches the TV timer to `durSec` when that is longer (or starts one if none runs, unless it is "Time to rest"); it is capped by what is left of the daily limit and a longer timer is never shortened. Not allowed while unlocked (`err: unlocked`); unlocking cancels it. `forSec` is 5 to 99 and shorter than `everySec`. The state has a `nudge` object: `on`, the saved values, `nextInMs`, `leftMs`, `showLeftMs` (set while a window is on the TV). The window cannot be closed from the remote and is skipped over the setup and "Time to rest" screens. A power-off at the wall cancels a period. In the Android app KidsMode steps to the front while a window is up |
| `{"t":"allowoff","on":true}` | only while "Time to rest" is shown: the kids may switch the TV off. The next power-on is a fresh start with the default timer (greeting included). `on:false` withdraws it |
| `{"t":"newsession"}` / `{"t":"newsession","sec":900}` | after the lock: start a new timer (the default timer; with no default set and no `sec` it replies `err:"nodefault"`); counts toward the day |
| `{"t":"newcode","pin":"1234"}` | the TV makes a new pairing code (needs the parental code if one is set). Answered with `{"t":"reply","cmd":"newcode","ok":true,"code":"ABC234"}` to every phone; the TV moves to the new room about 0.4 s later, the phones follow. Accounts are moved with `POST /km/auth/recode` (all accounts of the TV) |
| `{"t":"reload"}` | reload the TV page (a phone sends it when the TV page is out of date) |
| `{"t":"verify","pin":"1234"}` | only checks the parental code (used by the phone's idle lock); answered with a `reply` |
| `{"t":"config","defaultSec":1800}` | default timer that starts after the TV has been fully powered off (`0` = none). Any number of seconds from 1 to 28800; the phone offers a list plus "Custom..." with minutes and seconds |
| `{"t":"config","idleFree":true}` | when no timer is running: `false` (default) keeps KidsMode in front (locked), `true` lets the kids use the TV. Time's up and a used-up daily limit always lock; it needs Sticky on. The Android app is told to step aside one hour at a time |
| `{"t":"config","dailySec":7200}` | daily limit in seconds (`0` = none, at most 86400; the phone also offers "Custom..."). Time granted by timers is added up per day (local midnight) and given back if cut short |
| `{"t":"config","removeName":"Aisha"}` | forget a saved name |
| `{"t":"pin","pin":"1234","old":"0000"}` | set the parental code (4 digits; changing needs `old`). Answered with a `reply` |
| `{"t":"unlock","pin":"1234"}` / `{"t":"lock"}` | Unlock: no timer, no limit, Sticky off (needs the code; 5 wrong tries pause everyone for a minute). Lock: back to normal, Sticky on, no code needed |
| `{"t":"board","kind":"reward","name":"Aisha","points":20,"keep":true}` | message board: reward from an older phone page; it becomes an award to a kid (`name` or `All`, points 10/20/50, with sound and confetti; its font and colour are random each time). `keep`: stays until a remote button is pressed (at most 1 hour) |
| `{"t":"kids","op":"add","name":"Aisha","emoji":"🦁"}` | the kids and their points (up to 10; the TV owns them and keeps them). `op`: `add` (`emoji` optional, else a free random one), `edit` (`id`, `name`, `emoji`, `praise`), `remove` (`id`), `award` (`id` or `all`, `delta` from -9999 to 9999 except 0, `reason` up to 60 characters, `show:false` for no TV screen, `keep`), `undo` (`logId`: adds a reversing log line), `reset` (`id` or `all`), `lb` (leaderboard settings: `look` ranked/cards/praise, `keep`, `video`, `praise` list, `sound`, `hidden` kid ids, `showSec`). Points may go below zero. The TV answers `{"t":"reply","cmd":"kids","ok":true}` or `err`. While the TV is off the room keeps up to 40 of these and hands them over when the TV connects (they show no celebration) |
| `{"t":"lbvideo","op":"play"}` | play or pause (`op`: `play`, `pause`) the YouTube video shown beside the leaderboard (set with the `video` leaderboard setting; playlist links work, it loops) |
| `{"t":"lbshow","sec":30}`, `{"t":"lbstop"}` | show the leaderboard on the TV for a while, or stop showing it (the state carries `board: {keep, leftMs}`) |
| `{"t":"board","kind":"general","text":"Dinner time","keep":false,"random":false,"effect":"none","emojis":""}` | message board: plain message on the TV, no sound. `random`: random colour and font (Bengali fonts for Bengali-only text); `effect`: `none`, `confetti`, `balloons`, `cakes` or `emoji` (then `emojis` is a comma separated list, at most 8). Bengali-only text (Bengali letters, no English letters) is shown in Noto Serif Bengali |
| `{"t":"config","sticky":false}` | Sticky on or off (default on). Off: no watchdog and no lock, the app can be closed or uninstalled |
| `{"t":"kiosk","op":"release"}` | Android app only: hand back strict mode so the app can be uninstalled |

**TV to phones**

```json
{"t":"state","v":5,"screen":"setup|home|timesup","defaultSec":0,"dailySec":7200,"remainingSec":5400,"sticky":true,"unlocked":false,"pinSet":true,"names":["Aisha"],"offOk":false,
 "timer":{"leftMs":1800000,"totalMs":1800000}|null,"error":null,"app":true}
```

`app` is true when the TV page runs inside the Android app (the phone then shows the kiosk buttons).

The timer is sent as time left, not an end time, so phone and TV clocks never have to agree. A phone counts down locally from the moment it received the message.
`remainingSec` is what is left of the daily limit (`null` without one). There is no dismiss for "Time to rest": it ends when a parent adds time (`extend` or `start`), unlocks, or on the next day's timer. Replies to `pin` and `unlock` come as `{"t":"reply","cmd":"unlock","ok":false,"err":"bad|wait|nopin|format","left":3,"wait":60}`.

`screen` is `setup` until the first-run setup is finished. `offOk` is true while a parent has allowed power-off during "Time to rest".

Power-off rules (after the Android app reports a full power-off): with "Fresh start after the TV was off" on (the default), a break of at least `fresh.afterSec` (10 minutes by default) starts a new default session, even from "Time to rest", and gives the unused time of the old timer back to the day; a shorter break resumes the timer with the time it had left (time spent off is not counted). With it off, a TV switched off while locked stays locked unless `allowoff` was sent (the phone hides that button while the setting is on).

Standby (the remote's power button): the Android app calls `window.kmScreen('off')` and `window.kmScreen('on', offMs)` in the page. Standby counts toward a running timer. A standby of at least `fresh.afterSec` starts a new default session on wake. Without the app's report (a browser, an older app) the page treats a gap of more than 20 seconds between its own ticks as standby.

While the TV is off, a phone can still change a few settings and the parental code; the room keeps them and sends them to the TV when it connects (see the project README in generalCloudflare). Unlock sends the app the same "step aside" message a timer does, so no KidsMode window opens.

**Room (from the server)**

`{"t":"room","tv":true,"parents":2,"expiresAt":<ms>}` when someone joins or leaves.

## The ledger (kids, points, log)

The TV owns it and sends `{"t":"ledger","kids":[{id,name,emoji,color,points,praise}],"log":[{i,t,k,n,e,d,r,u,x}],"lb":{...},"nextId","nextLog"}` to the room after every change and when it connects. It is the one TV message allowed to be larger than 2048 characters (up to 60000). The room keeps the latest one and replays it to a phone that joins, so phones see the points while the TV is off. A phone can never send a `ledger`. Log lines: `i` number, `t` time, `k` kid id, `n` name and `e` emoji at that time, `d` points (negative for a deduction), `r` reason, `u` set on an undo line (the line it undoes), `x` set on a line that was undone. The log keeps 300 lines or 90 days. `web/shared/ledger.js` holds the rules (used by the TV, and by the phone to show a change while the TV is off).

## Saved on the TV

`km_tvstate` in the TV page's local storage holds `{timer:{endsAt,totalMs}, timesUp, offOk, seenAt, settings:{ready,defaultSec,sticky}}`. A restart restores the timer and the settings, and "time's up" stays on until a phone clears it.

## TV page and Android app

The app loads the TV page with `?boot=<number of TV starts>` (Android 7+). A number the page has not seen before means the TV was fully powered off, so the default timer starts (unless a timer is running or time's up is showing). The page tells the app what to do through a small bridge: `pause:<seconds>` (step aside), `resume`, `sticky:on`, `sticky:off`, `release`, and `update:<apk url>` (download that release APK and open the installer), `front`, `front:keys` and `back` (a message, reward or nudge is on screen while the app is stepped aside: come to the front, then return; `front:keys` is for a "keep open" message, which must also receive the remote's buttons so any of them closes it; best effort, Android may refuse unless the app may display over other apps or is the Home app). When someone opens the app from the TV's app drawer, the app calls `window.kmOpened(<installed version>)`; the page then checks the latest GitHub release and, if it is newer, shows an Update button. The app reports `window.kmUpdate('downloading'|'ready'|'allow'|'failed')`. Android still asks the person to tap Install.

## Close codes

`4001` code taken by another TV, `4002` this TV connection was replaced, `4003` bad TV key, `4004` no TV with this code, `4005` login required (the TV has accounts and this phone has no valid login), `4009` 8 parents already, `4010` the 24 hours are over.

## Accounts (optional)

A TV that has accounts keeps its pairing for 30 days (renewed whenever the TV connects; the TV reconnects every 6 hours). Phones then join with a login: `new WebSocket(url + '&u=<username>', ['km.v1', 'tok.<token>'])`. The TV sends `{"t":"auth","salt","hash"}` (its parental code hash, never relayed) so the server can check the parental code when an account is created or removed. HTTP endpoints under `/km/auth/`: `register`, `login`, `logout`, `remove`, `list`, `pin` (checks the parental code without the TV: `{code, pin}` -> `{ok:true}`, same 5-tries pause; the phone idle lock uses it while the TV is off) (see the project README in generalCloudflare).

When the TV is offline the phone shows the last state the server kept, read-only: a "TV is off" banner, controls disabled, settings viewable but not changeable. Up to 8 accounts per TV, one TV per account. No email and no password reset: create a new account with the TV code and parental code.

## Versions

The state carries `v`, the version of the TV page. The phone knows the version it needs (`APP_V` in `web/shared/km.js`); if `v` is missing or lower it shows "The TV page is out of date" and sends `reload`. The TV page also checks `web/version.json` after start and every 10 minutes and reloads itself when the file shows a higher number than its own `APP_V`. **Bump `APP_V` and `version.json` together whenever the TV page and phone page must change together.**

## Start-up speed

Right after a power-on the TV's Wi-Fi often needs a while, and the page used to wait for it. The TV page now registers a service worker (`web/tv/sw.js`) that keeps a copy of the page: it asks the network first (3 seconds at most) and falls back to the copy, so the greeting and the default timer start without the network. The first visit must be online. The icon script no longer blocks the page, and the scripts are preloaded in parallel.

### Background sound

`{"t":"config","bgSound":"https://..."}` sets (or with an empty string removes) a link that plays on the "Time to rest" screen. The state carries it as `bg`. A YouTube link shows a small 240 x 240 player in the corner (their rules do not allow hiding it); any other http(s) link is played as an audio file with no picture. It goes to 30% volume while a message, reward or nudge is on screen and stops when the Time's up screen ends or the app is hidden.
