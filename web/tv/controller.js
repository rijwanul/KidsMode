// The TV's brain: mode, what is playing, the timer, the daily limit, "take a break", the parental code and the "time's up" lock.
// No DOM, so Node can test it. Phones send commands, this decides, then publishes one `state` message. Everything that matters
// lives HERE (saved on the TV), so a dropped connection or a restart does not reset it.
//
// Modes: 'youtube' = the full player plus a timer inside the kiosk. 'timer' = timer only: while it runs the Android app
// steps aside so the TV can be used freely, and when it ends the kiosk comes back with the "time's up" screen.
// A break steps the kiosk aside for a while in either mode and then the kiosk simply returns.
// Daily limit: time granted by timers and breaks is added up per day (and given back if a timer or break ends early).
// Only the automatic start-up timer is capped by what is left; a parent may always add more.
// Unlock (needs the parental code): no timer, no limit, Sticky off. Lock puts everything back (Sticky on).

import { sha256 } from '../shared/sha256.js';

export const MAX_SEC = 480 * 60;
export const MODES = ['timer', 'youtube'];
export const POINTS = [10, 20, 50];
const MAX_NAMES = 20, NAME_LEN = 16, MSG_LEN = 140;

const clampSec = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_SEC) : null;
};
// new phones send seconds (`sec`); an old cached phone page may still send minutes (`min`)
const secOf = (m) => (m.sec !== undefined ? clampSec(m.sec) : m.min !== undefined ? clampSec(Number(m.min) * 60) : null);
const cleanName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_LEN);

// deps: now() ms clock, loadSaved() -> saved object|null, save(obj), send(msg), player {load(id), stop(), pause(), resume()},
// isApp() true inside the Android TV app, kiosk(op) tells that app: 'pause:<seconds>' step aside, 'resume', 'sticky:on|off', 'release',
// onEvent(ev) local TV events (extended, reward, general), dayKey() text that changes at local midnight, salt() random text
export function createController({
  now = Date.now, loadSaved = () => null, save = () => {}, send = () => {}, player, isApp = () => false, kiosk = () => {}, onEvent = () => {},
  dayKey = () => { const d = new Date(now()); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); },
  salt = () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2),
}) {
  const saved = loadSaved() || {};
  const ss = saved.settings || {};
  const settings = {
    mode: MODES.includes(ss.mode) ? ss.mode : null, // null until someone picks one (first-run setup)
    defaultSec: clampSec(ss.defaultSec) || 0, // 0 = no default timer
    dailySec: Math.min(Math.max(0, Math.round(Number(ss.dailySec)) || 0), 86400), // 0 = no daily limit
    sticky: ss.sticky !== false, // on unless a parent turned it off
    names: Array.isArray(ss.names) ? ss.names.map(cleanName).filter(Boolean).slice(0, MAX_NAMES) : [],
    pin: ss.pin && typeof ss.pin.salt === 'string' && typeof ss.pin.hash === 'string' ? { salt: ss.pin.salt, hash: ss.pin.hash } : null,
  };
  const pair = (o) => (o && Number(o.endsAt) > 0 ? { endsAt: Number(o.endsAt), totalMs: Number(o.totalMs) || 0 } : null);
  let timer = pair(saved.timer);
  let brk = pair(saved.brk);
  let usage = saved.usage && typeof saved.usage.day === 'string' ? { day: saved.usage.day, usedMs: Math.max(0, Number(saved.usage.usedMs) || 0) } : { day: dayKey(), usedMs: 0 };
  let timesUp = !!saved.timesUp;
  let unlocked = !!saved.unlocked;
  let video = null;
  let paused = false;
  let error = null;
  let lastAway = null; // what the Android app was last told about stepping aside
  let lastSticky = null;
  let fails = 0, lockedUntil = 0; // wrong parental codes in a row
  checkClocks(); // the timer may have run out while the TV was off

  function endVideo() {
    if (video) { video = null; paused = false; player.stop(); }
  }
  function holdVideo() { // a video must not keep playing behind other apps
    if (video && !paused) { paused = true; player.pause(); }
  }
  // time given back when a timer or break is cut short
  function release(o) { if (o) usage.usedMs = Math.max(0, usage.usedMs - Math.max(0, o.endsAt - now())); }
  const charge = (ms) => { usage.usedMs += ms; };
  function checkClocks() {
    let changed = false;
    const day = dayKey();
    if (usage.day !== day) { usage = { day, usedMs: 0 }; changed = true; }
    if (timer && now() >= timer.endsAt) { timer = null; timesUp = true; endVideo(); changed = true; }
    if (brk && now() >= brk.endsAt) { brk = null; changed = true; }
    return changed;
  }
  const setup = () => !settings.mode;
  function screen() {
    return setup() ? 'setup' : timesUp && !unlocked ? 'timesup' : video ? 'playing' : 'home';
  }
  // what is still unused today: the limit minus everything granted, plus granted time not yet used up
  function remainingMs() {
    if (!settings.dailySec) return null;
    const unused = (timer ? Math.max(0, timer.endsAt - now()) : 0) + (brk ? Math.max(0, brk.endsAt - now()) : 0);
    return Math.max(0, settings.dailySec * 1000 - (usage.usedMs - unused));
  }
  function snapshot() {
    const rem = remainingMs();
    return {
      t: 'state',
      screen: screen(),
      mode: settings.mode,
      defaultSec: settings.defaultSec,
      dailySec: settings.dailySec,
      remainingSec: rem === null ? null : Math.floor(rem / 1000),
      sticky: settings.sticky,
      unlocked,
      pinSet: !!settings.pin,
      names: settings.names,
      video: video ? { id: video.id, title: video.title } : null,
      paused,
      timer: timer ? { leftMs: Math.max(0, timer.endsAt - now()), totalMs: timer.totalMs } : null,
      brk: brk ? { leftMs: Math.max(0, brk.endsAt - now()), totalMs: brk.totalMs } : null,
      error,
      app: !!isApp(),
    };
  }
  // when the Android app should step aside until (ms since epoch), or 0 to stay
  function awayUntil() {
    if (!settings.sticky) return 0;
    let t = brk ? brk.endsAt : 0;
    if (settings.mode === 'timer' && timer) t = Math.max(t, timer.endsAt);
    return t;
  }
  function syncApp() {
    if (!isApp()) return;
    if (lastSticky !== settings.sticky) { lastSticky = settings.sticky; kiosk(settings.sticky ? 'sticky:on' : 'sticky:off'); }
    const until = awayUntil();
    const key = until ? Math.round(until / 1000) : 0;
    if (key === lastAway) return;
    lastAway = key;
    kiosk(until ? 'pause:' + Math.max(1, Math.ceil((until - now()) / 1000)) : 'resume');
  }
  function publish() {
    save({ timer, timesUp, brk, usage, unlocked, settings: { ...settings } });
    syncApp();
    send(snapshot());
  }
  function startTimer(sec) {
    release(timer);
    timer = { endsAt: now() + sec * 1000, totalMs: sec * 1000 };
    charge(sec * 1000);
    timesUp = false;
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
  const live = () => !setup() && !unlocked; // timers and breaks only exist while the TV is locked and set up

  const commands = {
    sync() {},
    play(m) {
      if (setup()) return;
      if (settings.mode === 'timer') { error = { code: 'timermode', id: String(m.id).slice(0, 20) }; return; }
      if (timesUp && !unlocked) { error = { code: 'timesup', id: m.id }; return; }
      if (typeof m.id !== 'string' || !/^[\w-]{11}$/.test(m.id)) { error = { code: 2, id: String(m.id).slice(0, 20) }; return; }
      video = { id: m.id, title: String(m.title || '').slice(0, 100) };
      paused = false;
      error = null;
      player.load(m.id);
    },
    stop() { endVideo(); },
    kiosk(m) { if (isApp() && m.op === 'release') kiosk('release'); },
    pause() { if (video && !paused) { paused = true; player.pause(); } },
    resume() { if (video && paused) { paused = false; player.resume(); } },
    config(m) {
      if (MODES.includes(m.mode) && m.mode !== settings.mode) {
        settings.mode = m.mode;
        if (m.mode === 'timer') endVideo();
        error = null;
      }
      if (m.defaultSec !== undefined) settings.defaultSec = Number(m.defaultSec) === 0 ? 0 : clampSec(m.defaultSec) || settings.defaultSec;
      if (m.dailySec !== undefined) {
        const d = Math.round(Number(m.dailySec));
        if (Number.isFinite(d) && d >= 0 && d <= 86400) settings.dailySec = d;
      }
      if (typeof m.sticky === 'boolean' && m.sticky !== settings.sticky && !unlocked) { // while unlocked, Sticky stays off
        settings.sticky = m.sticky;
        if (!m.sticky) holdVideo(); // kids may now leave the app: do not keep playing behind it
      }
      if (typeof m.removeName === 'string') settings.names = settings.names.filter((n) => n !== m.removeName);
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
    verify(m) { // only checks the code (used by the phone's idle lock); changes nothing
      const r = checkPin(m.pin);
      reply('verify', r.ok, r.ok ? undefined : r);
    },
    unlock(m) {
      const r = checkPin(m.pin);
      if (!r.ok) return reply('unlock', false, r);
      release(timer); release(brk);
      timer = null; brk = null; timesUp = false; unlocked = true;
      if (settings.sticky) settings.sticky = false;
      reply('unlock', true);
    },
    lock() {
      if (!unlocked) return;
      unlocked = false;
      settings.sticky = true;
    },
    break(m) {
      if (!live() || !settings.sticky) return; // with Sticky off the kids are free anyway
      if (m.op === 'end') { release(brk); brk = null; return; }
      const sec = secOf(m);
      if (!sec) return;
      release(brk);
      brk = { endsAt: now() + sec * 1000, totalMs: sec * 1000 }; // counts toward the day, but is allowed even when the limit is used up
      charge(sec * 1000);
      holdVideo();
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
        case 'cancel': release(timer); timer = null; break;
        case 'stopnow': release(timer); timer = null; timesUp = true; endVideo(); break;
      }
      if (!timesUp && error && error.code === 'timesup') error = null; // the lock is gone, so is its warning
    },
    // message board: a reward for a name (or everyone), or a plain message
    board(m) {
      if (setup()) return;
      if (m.kind === 'reward') {
        const name = m.name === 'All' ? 'All' : cleanName(m.name);
        if (!name || !POINTS.includes(Number(m.points))) return;
        if (name !== 'All' && !settings.names.includes(name) && settings.names.length < MAX_NAMES) settings.names.push(name);
        pendingEvent = { type: 'reward', name, points: Number(m.points) };
      } else if (m.kind === 'general') {
        const text = String(m.text ?? '').trim().slice(0, MSG_LEN);
        if (text) pendingEvent = { type: 'general', text };
      }
    },
  };
  let pendingEvent = null;

  return {
    // a message from a phone
    handle(m) {
      if (!m || typeof m.t !== 'string' || !Object.hasOwn(commands, m.t)) return;
      checkClocks();
      pendingEvent = null;
      commands[m.t](m);
      checkClocks();
      publish();
      if (pendingEvent) {
        const ev = pendingEvent;
        pendingEvent = null;
        if (ev.type === 'extended') { const r = remainingMs(); ev.remainingSec = r === null ? null : Math.floor(r / 1000); }
        onEvent(ev);
      }
    },
    // salt + hash of the parental code, for the room (it checks account sign-ups with it). Never sent to phones.
    authInfo() { return settings.pin ? { salt: settings.pin.salt, hash: settings.pin.hash } : null; },
    // what the TV would do after a full power-off, without doing it yet: {sessionSec, remainingSec} or {rest:true} or null
    bootPlan() {
      checkClocks();
      if (setup() || unlocked || timer || timesUp || !settings.defaultSec) return null;
      const rem = remainingMs();
      if (rem !== null && rem <= 0) return { rest: true };
      const sessionSec = rem === null ? settings.defaultSec : Math.min(settings.defaultSec, Math.floor(rem / 1000));
      return { sessionSec, remainingSec: rem === null ? null : Math.floor(rem / 1000), capped: rem !== null && Math.floor(rem / 1000) < settings.defaultSec };
    },
    // the TV just started from a full power-off: begin the default timer (capped by what is left today)
    bootStart() {
      const plan = this.bootPlan();
      if (!plan) return false;
      if (plan.rest) { timesUp = true; publish(); return true; }
      startTimer(plan.sessionSec);
      publish();
      return true;
    },
    // the player reports a problem: tell the parents, show the neutral home screen on the TV
    playerError(code) {
      const id = video && video.id;
      endVideo();
      error = { code, id };
      publish();
    },
    playerState(s) { // 'playing' | 'paused' | 'ended'
      if (!video) return;
      if (s === 'ended') { endVideo(); publish(); }
      else if (s === 'paused' && !paused) { paused = true; publish(); }
      else if (s === 'playing' && paused) { paused = false; publish(); }
    },
    // call about once a second: ends the timer or break when it is over
    tick() { if (checkClocks()) publish(); },
    publish,
    snapshot,
  };
}
