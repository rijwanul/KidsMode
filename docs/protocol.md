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

## Messages

**Phone to TV (commands)**

| Message | Meaning |
|---|---|
| `{"t":"sync"}` | send me a fresh `state` (sent on every connect) |
| `{"t":"play","id":"<11-char id>","title":"…"}` | play a video (refused during time's up) |
| `{"t":"pause"}` / `{"t":"resume"}` / `{"t":"stop"}` | control the video |
| `{"t":"timer","op":"start","sec":90}` | start a timer (1 second to 480 minutes; `min` is still accepted) |
| `{"t":"timer","op":"extend","sec":900}` | add time; also lifts time's up |
| `{"t":"timer","op":"cancel"}` | remove the timer |
| `{"t":"timer","op":"stopnow"}` | end screen time immediately (time's up) |
| `{"t":"timer","op":"dismiss"}` | clear the time's up screen (only a phone can) |
| `{"t":"break","sec":900}` / `{"t":"break","op":"end"}` | Take a break: the Android app steps aside for that long (kids can use other apps), a playing video is paused, then KidsMode returns. Ignored while Sticky is off |
| `{"t":"config","mode":"timer"}` | choose the mode: `timer` (timer only) or `youtube` (full player). Used by the first-run setup too |
| `{"t":"config","defaultSec":1800}` | default timer that starts after the TV has been fully powered off (`0` = none) |
| `{"t":"config","sticky":false}` | Sticky on or off (default on). Off: no watchdog and no lock, the app can be closed or uninstalled |
| `{"t":"kiosk","op":"release"}` | Android app only: hand back strict mode so the app can be uninstalled |

**TV to phones**

```json
{"t":"state","screen":"setup|home|playing|timesup","mode":"timer|youtube|null","defaultSec":0,"sticky":true,"video":{"id":"…","title":"…"}|null,"paused":false,
 "timer":{"leftMs":1800000,"totalMs":1800000}|null,"brk":{"leftMs":600000,"totalMs":900000}|null,"error":{"code":101,"id":"…"}|null,"app":true}
```

`app` is true when the TV page runs inside the Android app (the phone then shows the kiosk buttons).

The timer is sent as time left, not an end time, so phone and TV clocks never have to agree. A phone counts down locally from the moment it received the message.
`screen` is `setup` until a mode has been chosen (first run). `error.code` is a YouTube player error (`2`, `5`, `100`, `101`, `150`, `153`) or ours: `timesup`, `network`, `timermode` (a video was sent in Timer-only mode). `101`/`150` mean the video's owner blocks embedding.

**Room (from the server)**

`{"t":"room","tv":true,"parents":2,"expiresAt":<ms>}` when someone joins or leaves.

## Saved on the TV

`km_tvstate` in the TV page's local storage holds `{timer:{endsAt,totalMs}, brk, timesUp, settings:{mode,defaultSec,sticky}}`. A restart restores the timer, the break and the settings, and "time's up" stays on until a phone clears it.

## TV page and Android app

The app loads the TV page with `?boot=<number of TV starts>` (Android 7+). A number the page has not seen before means the TV was fully powered off, so the default timer starts (unless a timer is running or time's up is showing). The page tells the app what to do through a small bridge: `pause:<seconds>` (step aside), `resume`, `sticky:on`, `sticky:off`, `release`.

## Close codes

`4001` code taken by another TV, `4002` this TV connection was replaced, `4003` bad TV key, `4004` no TV with this code, `4009` 8 parents already, `4010` the 24 hours are over.
