// The TV's brain: mode, what is playing, the timer, "take a break" and the "time's up" lock. No DOM, so Node can test it.
// Phones send commands, this decides, then publishes one `state` message. Everything that matters lives HERE
// (saved on the TV), so a dropped connection or a restart does not reset it.
//
// Modes: 'youtube' = the full player plus a timer inside the kiosk. 'timer' = timer only: while it runs the Android app
// steps aside so the TV can be used freely, and when it ends the kiosk comes back with the "time's up" screen.
// A break steps the kiosk aside for a while in either mode and then the kiosk simply returns.

export const MAX_SEC = 480 * 60;
export const MODES = ['timer', 'youtube'];

const clampSec = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_SEC) : null;
};
// new phones send seconds (`sec`); an old cached phone page may still send minutes (`min`)
const secOf = (m) => (m.sec !== undefined ? clampSec(m.sec) : m.min !== undefined ? clampSec(Number(m.min) * 60) : null);

// deps: now() ms clock, loadSaved() -> saved object|null, save(obj), send(stateMsg), player {load(id), stop(), pause(), resume()},
// isApp() true inside the Android TV app, kiosk(op) tells that app: 'pause:<seconds>' step aside, 'resume', 'sticky:on|off', 'release'
export function createController({ now = Date.now, loadSaved = () => null, save = () => {}, send = () => {}, player, isApp = () => false, kiosk = () => {} }) {
  const saved = loadSaved() || {};
  const ss = saved.settings || {};
  const settings = {
    mode: MODES.includes(ss.mode) ? ss.mode : null, // null until someone picks one (first-run setup)
    defaultSec: clampSec(ss.defaultSec) || 0, // 0 = no default timer
    sticky: ss.sticky !== false, // on unless a parent turned it off
  };
  let timer = saved.timer && Number(saved.timer.endsAt) > 0 ? { endsAt: Number(saved.timer.endsAt), totalMs: Number(saved.timer.totalMs) || 0 } : null;
  let brk = saved.brk && Number(saved.brk.endsAt) > 0 ? { endsAt: Number(saved.brk.endsAt), totalMs: Number(saved.brk.totalMs) || 0 } : null;
  let timesUp = !!saved.timesUp;
  let video = null;
  let paused = false;
  let error = null;
  let lastAway = null; // what the Android app was last told about stepping aside
  let lastSticky = null;
  checkClocks(); // the timer may have run out while the TV was off

  function endVideo() {
    if (video) { video = null; paused = false; player.stop(); }
  }
  function holdVideo() { // a video must not keep playing behind other apps
    if (video && !paused) { paused = true; player.pause(); }
  }
  function checkClocks() {
    let changed = false;
    if (timer && now() >= timer.endsAt) { timer = null; timesUp = true; endVideo(); changed = true; }
    if (brk && now() >= brk.endsAt) { brk = null; changed = true; }
    return changed;
  }
  const setup = () => !settings.mode;
  function screen() {
    return setup() ? 'setup' : timesUp ? 'timesup' : video ? 'playing' : 'home';
  }
  function snapshot() {
    return {
      t: 'state',
      screen: screen(),
      mode: settings.mode,
      defaultSec: settings.defaultSec,
      sticky: settings.sticky,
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
    save({ timer, timesUp, brk, settings: { ...settings } });
    syncApp();
    send(snapshot());
  }
  function startTimer(sec) {
    timer = { endsAt: now() + sec * 1000, totalMs: sec * 1000 };
    timesUp = false;
  }

  const commands = {
    sync() {},
    play(m) {
      if (setup()) return;
      if (settings.mode === 'timer') { error = { code: 'timermode', id: String(m.id).slice(0, 20) }; return; }
      if (timesUp) { error = { code: 'timesup', id: m.id }; return; }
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
      if (typeof m.sticky === 'boolean' && m.sticky !== settings.sticky) {
        settings.sticky = m.sticky;
        if (!m.sticky) holdVideo(); // kids may now leave the app: do not keep playing behind it
      }
    },
    break(m) {
      if (setup() || !settings.sticky) return; // with Sticky off the kids are free anyway
      if (m.op === 'end') { brk = null; return; }
      const sec = secOf(m);
      if (!sec) return;
      brk = { endsAt: now() + sec * 1000, totalMs: sec * 1000 };
      holdVideo();
    },
    timer(m) {
      if (setup()) return;
      const sec = secOf(m);
      switch (m.op) {
        case 'start': if (sec) startTimer(sec); break;
        case 'extend':
          if (!sec) break;
          if (timer) { timer.endsAt += sec * 1000; timer.totalMs += sec * 1000; } else startTimer(sec); // also resumes after time's up
          break;
        case 'cancel': timer = null; break;
        case 'stopnow': timer = null; timesUp = true; endVideo(); break;
        case 'dismiss': timesUp = false; timer = null; break;
      }
      if (!timesUp && error && error.code === 'timesup') error = null; // the lock is gone, so is its warning
    },
  };

  return {
    // a message from a phone
    handle(m) {
      if (!m || typeof m.t !== 'string' || !Object.hasOwn(commands, m.t)) return;
      checkClocks();
      commands[m.t](m);
      checkClocks();
      publish();
    },
    // the TV just started from a full power-off: begin the default timer unless one is already running or time's up is showing
    bootStart() {
      checkClocks();
      if (settings.mode && settings.defaultSec && !timer && !timesUp) { startTimer(settings.defaultSec); publish(); return true; }
      return false;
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
