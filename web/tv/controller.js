// The TV's brain: the timer, the daily limit, the parental code and the "time's up" lock.
// No DOM, so Node can test it. Phones send commands, this decides, then publishes one `state` message. Everything that matters
// lives HERE (saved on the TV), so a dropped connection or a restart does not reset it.
//
// While a timer runs, the Android app steps aside so the TV can be used freely; when it ends the kiosk comes back with the
// "time's up" screen. (The old YouTube player mode was removed; see docs/protocol.md.)
// Daily limit: time granted by timers is added up per day (and given back if a timer ends early).
// Only the automatic start-up timer is capped by what is left; a parent may always add more.
// Power-off rules: a TV switched off while locked stays locked when it comes back, unless a parent chose "Allow power off".
// A timer that was running resumes with the time it had left (time spent off is not counted). Otherwise the default timer starts.
// Unlock (needs the parental code): no timer, no limit, Sticky off. Lock puts everything back (Sticky on).

import { sha256 } from '../shared/sha256.js';
import { cleanLedger, emptyLedger, apply as applyLedger } from '../shared/ledger.js';

export const MAX_SEC = 480 * 60;
export const POINTS = [10, 20, 50];
const FX = ['none', 'confetti', 'balloons', 'cakes', 'emoji'];
// "🎉, ⭐" -> ['🎉','⭐'] (comma separated, at most 8, each at most 8 characters)
const cleanEmojis = (v) => String(v ?? '').split(',').map((x) => x.trim()).filter((x) => x && x.length <= 8).slice(0, 8);
export const UNLIMITED = -1; // default timer value: no time cap (free use until the daily limit, or free with no limit)
const MAX_NAMES = 20, NAME_LEN = 16, MSG_LEN = 140;
// Nudge Time: a reminder window that comes back every `everySec` for `forSec` seconds, for `durSec` in all (meal times and the like)
const PING_TEXT = 'Assalamualaikum, this is a test ping. It is working!';
const NUDGE_MSG = 'Time to eat. Please come to the table.', NUDGE_MSG_LEN = 120;
const NUDGE_DEFAULT = { everySec: 300, forSec: 15, msg: NUDGE_MSG, durSec: 1800 };
const inRange = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
function cleanNudge(o, base = NUDGE_DEFAULT) { // -> {values} or {err}
  const everySec = o.everySec === undefined ? base.everySec : inRange(o.everySec, 10, 86400);
  const forSec = o.forSec === undefined ? base.forSec : inRange(o.forSec, 5, 99);
  const durSec = o.durSec === undefined ? base.durSec : inRange(o.durSec, 60, MAX_SEC);
  const msg = o.msg === undefined ? base.msg : String(o.msg).replace(/\s+/g, ' ').trim().slice(0, NUDGE_MSG_LEN);
  if (everySec === null) return { err: 'every' };
  if (forSec === null) return { err: 'for' };
  if (durSec === null) return { err: 'dur' };
  if (!msg) return { err: 'msg' };
  if (forSec >= everySec) return { err: 'longer' };
  return { values: { everySec, forSec, msg, durSec } };
}

const clampSec = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_SEC) : null;
};
// new phones send seconds (`sec`); an old cached phone page may still send minutes (`min`)
const secOf = (m) => (m.sec !== undefined ? clampSec(m.sec) : m.min !== undefined ? clampSec(Number(m.min) * 60) : null);
const cleanName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_LEN);

// deps: now() ms clock, loadSaved() -> saved object|null, save(obj), send(msg), boot (true when the TV just started from a full
// power-off), isApp() true inside the Android TV app, kiosk(op) tells that app: 'pause:<seconds>' step aside, 'resume', 'sticky:on|off', 'release',
// onEvent(ev) local TV events (extended, reward, general), dayKey() text that changes at local midnight, salt() random text
// the link of the background sound: empty, or an http(s) link of at most 200 characters
function cleanBg(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length <= 200 && /^https?:\/\/[^\s]+$/i.test(s) ? s : '';
}
export function createController({
  now = Date.now, loadSaved = () => null, save = () => {}, send = () => {}, boot = false, isApp = () => false, kiosk = () => {}, onEvent = () => {},
  newCode = () => null, reload = () => {}, dayKey = () => { const d = new Date(now()); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); },
  salt = () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2),
}) {
  const saved = loadSaved() || {};
  const ss = saved.settings || {};
  const settings = {
    ready: !!ss.ready || !!ss.mode, // false until first-run setup is finished (an old save with a mode counts as finished)
    defaultSec: ss.defaultSec === UNLIMITED ? UNLIMITED : clampSec(ss.defaultSec) || 0, // 0 = no default timer, -1 = unlimited
    dailySec: Math.min(Math.max(0, Math.round(Number(ss.dailySec)) || 0), 86400), // 0 = no daily limit
    sticky: ss.sticky !== false, // on unless a parent turned it off
    idleFree: !!ss.idleFree, // with no timer running: false = KidsMode stays in front (locked), true = the kids may use the TV
    // fresh start after a break (power-off at the wall or standby): after this many seconds off, a new default session begins
    fresh: { on: ss.fresh ? ss.fresh.on !== false : true, afterSec: ss.fresh && Number.isFinite(Number(ss.fresh.afterSec)) ? Math.min(Math.max(0, Math.round(Number(ss.fresh.afterSec))), 86400 * 2) : 600 },
    // fresh start after the screensaver (standby): same idea, its own switch and length
    saver: { on: ss.saver ? ss.saver.on !== false : true, afterSec: ss.saver && Number.isFinite(Number(ss.saver.afterSec)) ? Math.min(Math.max(0, Math.round(Number(ss.saver.afterSec))), 86400 * 2) : 600 },
    bgSound: cleanBg(ss.bgSound),
    nudge: cleanNudge(ss.nudge || {}).values || { ...NUDGE_DEFAULT },
    pin: ss.pin && typeof ss.pin.salt === 'string' && typeof ss.pin.hash === 'string' ? { salt: ss.pin.salt, hash: ss.pin.hash } : null,
  };
  // the kids, their points and the activity log (shared/ledger.js). An old save only has a list of names: they become kids.
  let ledger = saved.ledger ? cleanLedger(saved.ledger) : emptyLedger();
  if (!saved.ledger && Array.isArray(ss.names)) {
    for (const n of ss.names.map(cleanName).filter(Boolean)) ledger = applyLedger(ledger, { op: 'add', name: n }, now()).ledger;
  }
  let lbShowUntil = 0; // "show the leaderboard now" ends at this time (not kept over a restart)
  const pair = (o) => (o && Number(o.endsAt) > 0 ? { endsAt: Number(o.endsAt), totalMs: Number(o.totalMs) || 0, free: o.free === true } : null);
  let timer = pair(saved.timer);
  let usage = saved.usage && typeof saved.usage.day === 'string' ? { day: saved.usage.day, usedMs: Math.max(0, Number(saved.usage.usedMs) || 0) } : { day: dayKey(), usedMs: 0 };
  // a running nudge period: {endsAt, nextAt, showUntil}. A power-off at the wall (boot) cancels it.
  let nudgeRun = !boot && saved.nudgeRun && Number(saved.nudgeRun.endsAt) > now()
    ? { endsAt: Number(saved.nudgeRun.endsAt), nextAt: Number(saved.nudgeRun.nextAt) || 0, showUntil: Number(saved.nudgeRun.showUntil) || 0 } : null;
  // usage figures kept for 30 days: per day {on: seconds the TV was on, off: seconds it was off (wall power-off or sleep), sv: seconds of screensaver, lk: times it was locked}
  const keyOf = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
  const stats = {};
  if (saved.stats && typeof saved.stats === 'object') {
    for (const [k, v] of Object.entries(saved.stats)) if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(k) && v && typeof v === 'object') stats[k] = { on: Math.max(0, Number(v.on) || 0), off: Math.max(0, Number(v.off ?? v.sb) || 0), sv: Math.max(0, Number(v.sv) || 0), lk: Math.max(0, Math.round(Number(v.lk)) || 0) };
  }
  const bump = (key, v) => { const k = keyOf(now()); const o = stats[k] || (stats[k] = { on: 0, off: 0, sv: 0, lk: 0 }); o[key] += v; };
  function statSum(days) {
    const t = now(), sum = { on: 0, off: 0, sv: 0, lk: 0 };
    for (let i = 0; i < days; i++) { const o = stats[keyOf(t - i * 86400000)]; if (o) { sum.on += o.on; sum.off += o.off; sum.sv += o.sv; sum.lk += o.lk; } }
    return { on: Math.round(sum.on), off: Math.round(sum.off), sv: Math.round(sum.sv), lk: sum.lk };
  }
  let lastTickAt = now(), screenIsOff = false, saverIsOn = false;
  let timesUp = !!saved.timesUp;
  let unlocked = !!saved.unlocked;
  let quiet = !!saved.quiet; // Lock was pressed while unlocked: the lock applies in the background, no KidsMode window until a timer is used
  let offOk = !!saved.offOk; // a parent allowed switching the TV off: the next start is a fresh one
  let lastSaved = 0;
  let error = null;
  let lastAway = null; // what the Android app was last told about stepping aside
  let lastSticky = null;
  let fails = 0, lockedUntil = 0; // wrong parental codes in a row
  if (boot) quiet = false; // a restart is a fresh start
  if (boot && saved.seenAt) {
    const seen = Number(saved.seenAt), off = now() - seen;
    if (off > 0 && off < 31 * 86400000) bump('off', off / 1000); // the time the TV was off (at the wall)
    if (settings.ready && !unlocked && settings.fresh.on && off >= settings.fresh.afterSec * 1000) {
      // off for long enough: a new session. What the old timer had left is given back to the day; even "Time to rest" is cleared.
      if (timer) usage.usedMs = Math.max(0, usage.usedMs - Math.max(0, timer.endsAt - seen));
      timer = null; timesUp = false; offOk = false;
    } else if (timer) { // a short power-off: the time spent off does not count, the timer resumes with what it had left
      timer.endsAt = now() + Math.max(0, timer.endsAt - seen);
    }
  }
  checkClocks(); // the timer may have run out (page reloaded without a power-off)

  // time given back when a timer is cut short
  function release(o) { if (o) usage.usedMs = Math.max(0, usage.usedMs - Math.max(0, o.endsAt - now())); }
  const charge = (ms) => { usage.usedMs += ms; };
  function checkClocks() {
    let changed = false;
    const day = dayKey();
    if (usage.day !== day) { usage = { day, usedMs: 0 }; changed = true; }
    if (lbShowUntil && now() >= lbShowUntil) { lbShowUntil = 0; changed = true; }
    if (timer && now() >= timer.endsAt) { timer = null; timesUp = true; offOk = false; changed = true; bump('lk', 1); }
    if (nudgeRun) {
      const n = settings.nudge, t = now();
      if (nudgeRun.showUntil) {
        if (t >= nudgeRun.showUntil) { nudgeRun.showUntil = 0; changed = true; }
      } else if (t >= nudgeRun.endsAt) { nudgeRun = null; changed = true; }
      else if (t >= nudgeRun.nextAt) {
        if (screen() === 'home' && !unlocked) nudgeRun.showUntil = t + n.forSec * 1000; // not over the setup or time's up screens
        while (nudgeRun.nextAt <= t) nudgeRun.nextAt += n.everySec * 1000;
        changed = true;
      }
    }
    return changed;
  }
  const setup = () => !settings.ready;
  function screen() {
    return setup() ? 'setup' : timesUp && !unlocked ? 'timesup' : 'home';
  }
  // what is still unused today: the limit minus everything granted, plus granted time not yet used up
  function remainingMs() {
    if (!settings.dailySec) return null;
    const unused = timer ? Math.max(0, timer.endsAt - now()) : 0;
    return Math.max(0, settings.dailySec * 1000 - (usage.usedMs - unused));
  }
  function snapshot() {
    const rem = remainingMs();
    return {
      t: 'state',
      v: 11,
      screen: screen(),
      defaultSec: settings.defaultSec,
      dailySec: settings.dailySec,
      remainingSec: rem === null ? null : Math.floor(rem / 1000),
      sticky: settings.sticky,
      idleFree: settings.idleFree,
      unlocked,
      quiet: quiet && !timer && !timesUp,
      pinSet: !!settings.pin,
      names: ledger.kids.map((k) => k.name), // old phone pages still read this
      board: { keep: ledger.lb.keep, leftMs: lbShowUntil ? Math.max(0, lbShowUntil - now()) : null },
      offOk: timesUp && !unlocked && offOk,
      nudge: {
        on: !!nudgeRun, ...settings.nudge,
        nextInMs: nudgeRun && nudgeRun.nextAt < nudgeRun.endsAt ? Math.max(0, nudgeRun.nextAt - now()) : null,
        leftMs: nudgeRun ? Math.max(0, nudgeRun.endsAt - now()) : null,
        showLeftMs: nudgeRun && nudgeRun.showUntil ? Math.max(0, nudgeRun.showUntil - now()) : null,
      },
      fresh: { ...settings.fresh },
      saver: { ...settings.saver },
      bg: settings.bgSound,
      stats: { today: statSum(1), d7: statSum(7), d30: statSum(30) },
      timer: timer ? { leftMs: Math.max(0, timer.endsAt - now()), totalMs: timer.totalMs, free: !!timer.free } : null,
      error,
      app: !!isApp(),
    };
  }
  // when the Android app should step aside until (ms since epoch), or 0 to stay
  const FREE_STEP_MS = 3600000; // while the TV is free with no timer, the app is told to step aside one hour at a time
  function awayUntil() {
    if (nudgeRun && nudgeRun.showUntil) return 0; // a nudge is on: KidsMode comes to the front
    if (unlocked) return now() + FREE_STEP_MS; // unlocked: the TV is free, no KidsMode window in the way
    if (quiet && !timer && !timesUp && !setup()) return now() + FREE_STEP_MS; // locked quietly: stay out of the way until a timer is used
    if (!settings.sticky) return 0;
    if (timer) return timer.endsAt;
    const rem = remainingMs();
    if (settings.idleFree && !timesUp && !unlocked && !setup() && (rem === null || rem > 0)) return now() + FREE_STEP_MS; // free: no timer, not locked, day not used up
    return 0;
  }
  function syncApp() {
    if (!isApp()) return;
    if (lastSticky !== settings.sticky) { lastSticky = settings.sticky; kiosk(settings.sticky ? 'sticky:on' : 'sticky:off'); }
    const until = awayUntil();
    const free = !timer && until > 0;
    const key = !until ? 0 : free ? 'free' + Math.floor(now() / FREE_STEP_MS) : Math.round(until / 1000); // 'free' is sent again every hour
    if (key === lastAway) return;
    lastAway = key;
    kiosk(until ? 'pause:' + Math.max(1, Math.ceil((until - now()) / 1000)) : 'resume');
  }
  function persist() {
    lastSaved = now();
    for (const k of Object.keys(stats)) { const [y, m, d] = k.split('-').map(Number); if (now() - new Date(y, m - 1, d).getTime() > 31 * 86400000) delete stats[k]; }
    save({ stats, timer, nudgeRun, quiet, timesUp, offOk, usage, unlocked, ledger, settings: { ...settings }, seenAt: lastSaved });
  }
  function publish() {
    persist();
    syncApp();
    send(snapshot());
  }
  function startTimer(sec) {
    quiet = false;
    release(timer);
    timer = { endsAt: now() + sec * 1000, totalMs: sec * 1000, free: false };
    charge(sec * 1000);
    timesUp = false;
    offOk = false;
  }
  const reply = (cmd, ok, extra = {}) => send({ t: 'reply', cmd, ok, ...extra });
  // checks a parental code, with a pause after 5 wrong tries in a row (for the whole TV)
  function checkPin(code) {
    if (now() < lockedUntil) return { ok: false, err: 'wait', wait: Math.ceil((lockedUntil - now()) / 1000) };
    if (!settings.pin) return { ok: false, err: 'nopin' };
    if (sha256(settings.pin.salt + ':' + String(code)) === settings.pin.hash) { fails = 0; return { ok: true }; }
    if (++fails >= 5) { fails = 0; lockedUntil = now() + 60000; return { ok: false, err: 'wait', wait: 60 }; }
    return { ok: false, err: 'bad', left: 5 - fails };
  }
  function setPin(code) {
    const s = salt();
    settings.pin = { salt: s, hash: sha256(s + ':' + code) };
  }
  // begin the default session. A number: a timer of the default length (capped by what is left of the day when `capped`).
  // Unlimited: free use until the day's limit (a free timer), or with no daily limit no timer at all. -> {ok} or {ok:false, err}
  function beginDefault(capped) {
    const d = settings.defaultSec;
    if (!d) return { ok: false, err: 'nodefault' };
    const rem = remainingMs();
    if (d === UNLIMITED) {
      if (rem === null) { release(timer); timer = null; timesUp = false; offOk = false; quiet = true; return { ok: true }; }
      if (rem < 1000) return { ok: false, err: 'used' };
      startTimer(Math.floor(rem / 1000));
      timer.free = true;
      return { ok: true };
    }
    if (capped && rem !== null) {
      if (rem < 1000) return { ok: false, err: 'used' };
      startTimer(Math.min(d, Math.floor(rem / 1000)));
    } else startTimer(d);
    return { ok: true };
  }
  const live = () => !setup() && !unlocked; // timers only exist while the TV is locked and set up

  const commands = {
    sync() {},
    kiosk(m) { if (isApp() && m.op === 'release') kiosk('release'); },
    config(m) {
      if (m.done === true && !settings.ready) { settings.ready = true; pendingEvent = { type: 'setupdone' }; } // first-run setup is finished: the TV starts its default timer
      if (m.defaultSec !== undefined) settings.defaultSec = Number(m.defaultSec) === 0 ? 0 : Number(m.defaultSec) === UNLIMITED ? UNLIMITED : clampSec(m.defaultSec) || settings.defaultSec;
      if (m.dailySec !== undefined) {
        const d = Math.round(Number(m.dailySec));
        if (Number.isFinite(d) && d >= 0 && d <= 86400) settings.dailySec = d;
      }
      if (typeof m.idleFree === 'boolean') settings.idleFree = m.idleFree;
      if (typeof m.sticky === 'boolean' && m.sticky !== settings.sticky && !unlocked) { // while unlocked, Sticky stays off
        settings.sticky = m.sticky;
      }
      if (typeof m.saverOn === 'boolean') settings.saver.on = m.saverOn;
      if (m.saverSec !== undefined) { const f = Math.round(Number(m.saverSec)); if (Number.isFinite(f) && f >= 0 && f <= 86400 * 2) settings.saver.afterSec = f; }
      if (typeof m.freshOn === 'boolean') settings.fresh.on = m.freshOn;
      if (m.freshSec !== undefined) { const f = Math.round(Number(m.freshSec)); if (Number.isFinite(f) && f >= 0 && f <= 86400 * 2) settings.fresh.afterSec = f; }
      if (typeof m.bgSound === 'string') settings.bgSound = cleanBg(m.bgSound);
      if (typeof m.removeName === 'string') { // an old phone page (or a queued change) removes a name: it is a kid now
        const k = ledger.kids.find((x) => x.name === m.removeName);
        if (k) { ledger = applyLedger(ledger, { op: 'remove', id: k.id }, now()).ledger; pendingLedger = true; }
      }
    },
    // set or change the parental code (changing needs the old one)
    pin(m) {
      const code = String(m.pin ?? '');
      if (!/^\d{4}$/.test(code)) return reply('pin', false, { err: 'format' });
      if (settings.pin) {
        const r = checkPin(m.old);
        if (!r.ok) return reply('pin', false, r);
      }
      setPin(code);
      reply('pin', true);
    },
    // a changed parental code, handed over by the room after a phone changed it while the TV was off (the room never relays this from a phone)
    setpin(m) {
      if (typeof m.salt === 'string' && m.salt.length <= 64 && typeof m.hash === 'string' && /^[0-9a-f]{64}$/.test(m.hash)) settings.pin = { salt: m.salt, hash: m.hash };
    },
    // forget the usage figures (needs the parental code)
    clearstats(m) {
      const r = checkPin(m.pin);
      if (!r.ok) return reply('clearstats', false, r);
      for (const k of Object.keys(stats)) delete stats[k];
      reply('clearstats', true);
    },
    verify(m) { // only checks the code (used by the phone's idle lock); changes nothing
      const r = checkPin(m.pin);
      reply('verify', r.ok, r.ok ? undefined : r);
    },
    unlock(m) {
      const r = checkPin(m.pin);
      if (!r.ok) return reply('unlock', false, r);
      release(timer);
      timer = null; timesUp = false; offOk = false; unlocked = true; quiet = false; nudgeRun = null; // no timers and no nudging while unlocked
      if (settings.sticky) settings.sticky = false;
      reply('unlock', true);
    },
    lock() {
      if (!unlocked) return;
      unlocked = false;
      settings.sticky = true;
      bump('lk', 1);
      // locking starts the default session (no window opens); with no default set it just locks and the phone says so
      const r = beginDefault(true);
      if (r.err === 'used') { timesUp = true; offOk = false; } else if (r.err === 'nodefault') quiet = true;
      reply('lock', true, r.err === 'nodefault' ? { nodefault: true } : undefined);
    },
    // a phone asks for a new pairing code (needs the parental code, if one is set); the TV page switches rooms
    newcode(m) {
      if (settings.pin) {
        const r = checkPin(m.pin);
        if (!r.ok) return reply('newcode', false, r);
      }
      const code = newCode();
      if (!code) return reply('newcode', false, { err: 'failed' });
      reply('newcode', true, { code });
    },
    reload() { reload(); },
    // a parent says the kids may switch the TV off now: the next power-on is a fresh start with the default timer
    allowoff(m) {
      if (timesUp && !unlocked) offOk = m.on !== false;
    },
    // a fresh timer after the time's up lock (the default length unless a length is given); it counts toward the day
    newsession(m) {
      if (!live()) return;
      const sec = secOf(m);
      if (sec) startTimer(sec);
      else {
        const r = beginDefault(false); // the default session (a parent asked for it, so a daily limit does not cap a timer)
        if (!r.ok) return reply('newsession', false, { err: r.err }); // 'nodefault': the phone offers to set one
      }
      reply('newsession', true);
    },
    timer(m) {
      if (!live()) return;
      const sec = secOf(m);
      switch (m.op) {
        case 'start': if (sec) startTimer(sec); break;
        case 'extend':
          if (!sec) break;
          if (timer) { timer.endsAt += sec * 1000; timer.totalMs += sec * 1000; charge(sec * 1000); } else startTimer(sec); // also resumes after time's up
          pendingEvent = { type: 'extended', sec };
          break;
        case 'untilLimit': { // free use (no countdown on the TV) until the daily limit is used up
          const r = remainingMs();
          if (!settings.dailySec || r === null || r < 1000) { reply('untilLimit', false, { err: settings.dailySec ? 'used' : 'nolimit' }); break; }
          startTimer(Math.floor(r / 1000));
          timer.free = true;
          break;
        }
        case 'cancel': release(timer); timer = null; break;
        case 'stopnow': release(timer); timer = null; timesUp = true; offOk = false; bump('lk', 1); break;
      }
      if (!timesUp && error && error.code === 'timesup') error = null; // the lock is gone, so is its warning
    },
    // Nudge Time: op 'on' starts a period with the saved values, 'off' cancels it, 'save' stores new values (and restarts a running period)
    nudge(m) {
      if (setup()) return;
      const start = () => {
        const t = now(); nudgeRun = { endsAt: t + settings.nudge.durSec * 1000, nextAt: t + settings.nudge.everySec * 1000, showUntil: 0 };
        // the TV timer is stretched to the nudge period when that is longer (capped by what is left of the day); a longer timer stays
        if (timesUp) return;
        const want = settings.nudge.durSec * 1000, left = timer ? Math.max(0, timer.endsAt - t) : 0, rem = remainingMs();
        const target = rem === null ? want : Math.min(want, rem);
        if (target - left < 1000) return;
        if (timer) { const add = target - left; timer.endsAt += add; timer.totalMs += add; charge(add); } else startTimer(Math.floor(target / 1000));
      };
      if (m.op === 'on') { if (unlocked) return reply('nudge', false, { err: 'unlocked' }); start(); }
      else if (m.op === 'off') nudgeRun = null;
      else if (m.op === 'save') {
        const r = cleanNudge(m, settings.nudge);
        if (!r.values) return reply('nudge', false, { err: r.err });
        settings.nudge = r.values;
        if (nudgeRun && !unlocked) start();
        reply('nudge', true);
      }
    },
    // the kids and their points: add, edit, remove, award (also a deduction), undo, reset, lb (leaderboard settings)
    kids(m) {
      const r = applyLedger(ledger, m, now());
      if (r.err) return reply('kids', false, { err: r.err });
      ledger = r.ledger;
      pendingLedger = true;
      if (r.event) pendingEvent = { ...r.event, show: r.event.show && m.queued !== true && !setup(), keep: m.keep === true, sound: ledger.lb.sound };
      reply('kids', true);
    },
    // show the leaderboard on the TV for a while (the phone's "Show now")
    lbshow(m) {
      if (setup()) return;
      const sec = Math.round(Number(m.sec));
      lbShowUntil = now() + (Number.isFinite(sec) && sec >= 1 ? Math.min(sec, 600) : ledger.lb.showSec) * 1000;
    },
    lbstop() { lbShowUntil = 0; },
    // play or pause the video beside the leaderboard
    lbvideo(m) { pendingEvent = { type: 'video', op: m.op === 'pause' ? 'pause' : 'play' }; },
    // message board: a reward for a name (or everyone), or a plain message
    board(m) {
      if (setup()) return;
      if (m.kind === 'reward') {
        const name = m.name === 'All' ? 'All' : cleanName(m.name);
        if (!name || !POINTS.includes(Number(m.points))) return;
        // an old phone page rewards by name: find the kid (or make one), then it is the same as an award
        let id = 'all';
        if (name !== 'All') {
          let k = ledger.kids.find((x) => x.name.toLowerCase() === name.toLowerCase());
          if (!k) { ledger = applyLedger(ledger, { op: 'add', name }, now()).ledger; k = ledger.kids.find((x) => x.name.toLowerCase() === name.toLowerCase()); }
          if (!k) return;
          id = k.id;
        }
        const r = applyLedger(ledger, { op: 'award', id, delta: Number(m.points) }, now());
        if (r.err) return;
        ledger = r.ledger;
        pendingEvent = { ...r.event, keep: m.keep === true, sound: ledger.lb.sound };
        pendingLedger = true;
      } else if (m.kind === 'ping') { // a test message; the TV answers so the phone knows it arrived
        pendingEvent = { type: 'general', text: PING_TEXT, keep: false, random: false, effect: 'none', emojis: [] };
        reply('ping', true);
      } else if (m.kind === 'general') {
        const text = String(m.text ?? '').trim().slice(0, MSG_LEN);
        if (text) {
          const effect = FX.includes(m.effect) ? m.effect : 'none';
          pendingEvent = { type: 'general', text, keep: m.keep === true, random: m.random === true, effect, emojis: effect === 'emoji' ? cleanEmojis(m.emojis) : [] };
        }
      }
    },
  };
  let pendingEvent = null, pendingLedger = false;

  return {
    // a message from a phone
    handle(m) {
      if (!m || typeof m.t !== 'string' || !Object.hasOwn(commands, m.t)) return;
      checkClocks();
      pendingEvent = null;
      commands[m.t](m);
      checkClocks();
      publish();
      if (pendingLedger) { pendingLedger = false; send({ t: 'ledger', ...ledger }); }
      if (pendingEvent) {
        const ev = pendingEvent;
        pendingEvent = null;
        if (ev.type === 'extended') { const r = remainingMs(); ev.remainingSec = r === null ? null : Math.floor(r / 1000); }
        onEvent(ev);
      }
    },
    // the kids, points and log, as the phones need them (sent after every change and when the TV connects)
    publishLedger() { send({ t: 'ledger', ...ledger }); },
    // salt + hash of the parental code, for the room (it checks account sign-ups with it). Never sent to phones.
    authInfo() { return settings.pin ? { salt: settings.pin.salt, hash: settings.pin.hash } : null; },
    // what the TV would do after a full power-off, without doing it yet: {sessionSec, remainingSec, capped} or {rest:true} or null
    bootPlan() {
      checkClocks();
      if (setup() || unlocked || timer || !settings.defaultSec) return null;
      if (timesUp && !offOk) return null; // switched off while locked: it stays locked
      const rem = remainingMs();
      if (rem !== null && rem <= 0) return { rest: true };
      if (settings.defaultSec === UNLIMITED) return { unlimited: true, sessionSec: null, remainingSec: rem === null ? null : Math.floor(rem / 1000), capped: false };
      const sessionSec = rem === null ? settings.defaultSec : Math.min(settings.defaultSec, Math.floor(rem / 1000));
      return { sessionSec, remainingSec: rem === null ? null : Math.floor(rem / 1000), capped: rem !== null && Math.floor(rem / 1000) < settings.defaultSec };
    },
    // the TV just started from a full power-off: begin the default timer (capped by what is left today)
    bootStart() {
      checkClocks();
      if (setup() || unlocked || timer) return false;
      if (timesUp && !offOk) return false;
      const plan = this.bootPlan();
      offOk = false;
      if (!plan) { timesUp = false; publish(); return false; }
      if (plan.rest) { timesUp = true; publish(); return true; }
      if (plan.unlimited) beginDefault(true); else startTimer(plan.sessionSec);
      publish();
      return true;
    },
    // the screen came back after standby of `offMs`: standby counted toward a running timer; after a long enough break a new session begins.
    // Returns true when the page should greet and start the default timer (like after a power-off).
    afterBreak(offMs, kind = 'off') { // kind 'off': sleep (the remote's power button); 'saver': the screensaver
      const rule = kind === 'saver' ? settings.saver : settings.fresh;
      bump(kind === 'saver' ? 'sv' : 'off', Math.max(0, offMs) / 1000);
      checkClocks();
      if (setup() || unlocked || !rule.on || offMs < rule.afterSec * 1000) { publish(); return false; }
      release(timer); timer = null; timesUp = false; offOk = false; nudgeRun = null;
      publish();
      return true;
    },
    // call about once a second: ends the timer when it is over
    // the app says the screen went off (or came back): the TV is not "on" while the screen is off
    screenOff(off) { screenIsOff = !!off; lastTickAt = now(); },
    screensaver(on) { saverIsOn = !!on; lastTickAt = now(); },
    tick() { const t = now(); const dt = Math.min(Math.max(0, t - lastTickAt), 5000); lastTickAt = t; if (!screenIsOff && !saverIsOn) bump('on', dt / 1000); if (checkClocks()) publish(); else { if (now() - lastSaved >= 10000) persist(); syncApp(); } }, // also notes the time, for power-offs
    publish,
    snapshot,
  };
}
