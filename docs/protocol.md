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

## Messages so far (Phase 1)

| `t` | From | Meaning |
|---|---|---|
| `room` | room | who is connected, and when the code expires |
| `state` | TV | `{"screen":"home"}`; will grow in Phase 2 (playing, timer left, time's up) |
| `poke` / `poked` | phone / TV | connectivity test |

## Close codes

`4001` code taken by another TV, `4002` this TV connection was replaced, `4003` bad TV key, `4004` no TV with this code, `4009` 8 parents already, `4010` the 24 hours are over.
