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
| `{"t":"timer","op":"start","min":30}` | start a timer (1-480 minutes) |
| `{"t":"timer","op":"extend","min":15}` | add time; also lifts time's up |
| `{"t":"timer","op":"cancel"}` | remove the timer |
| `{"t":"timer","op":"stopnow"}` | end screen time immediately (time's up) |
| `{"t":"timer","op":"dismiss"}` | clear the time's up screen (only a phone can) |
| `{"t":"kiosk","op":"exit"}` / `"resume"` / `"release"` | Android app only: leave kiosk for 10 minutes (opens TV Settings) / come back / hand back strict mode so the app can be uninstalled |

**TV to phones**

```json
{"t":"state","screen":"home|playing|timesup","video":{"id":"…","title":"…"}|null,"paused":false,
 "timer":{"leftMs":1800000,"totalMs":1800000}|null,"error":{"code":101,"id":"…"}|null,"app":true}
```

`app` is true when the TV page runs inside the Android app (the phone then shows the kiosk buttons).

The timer is sent as time left, not an end time, so phone and TV clocks never have to agree. A phone counts down locally from the moment it received the message.
`error.code` is a YouTube player error (`2`, `5`, `100`, `101`, `150`, `153`) or ours: `timesup`, `network`. `101`/`150` mean the video's owner blocks embedding.

**Room (from the server)**

`{"t":"room","tv":true,"parents":2,"expiresAt":<ms>}` when someone joins or leaves.

## Saved on the TV

`km_tvstate` in the TV page's local storage holds `{timer:{endsAt,totalMs}, timesUp}`. A restart restores the timer, and "time's up" stays on until a phone clears it.

## Close codes

`4001` code taken by another TV, `4002` this TV connection was replaced, `4003` bad TV key, `4004` no TV with this code, `4009` 8 parents already, `4010` the 24 hours are over.
