// The TV's brain: what is playing, the timer, and the "time's up" lock. No DOM, so Node can test it.
// Phones send commands, this decides, then publishes one `state` message. The timer lives HERE (saved on the TV),
// so a dropped connection or a restart does not reset it.

export const MAX_MIN = 480;

const clampMin = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_MIN) : null;
};

// deps: now() ms clock, loadSaved() -> {timer,timesUp}|null, save(obj), send(stateMsg), player {load(id), stop(), pause(), resume()},
// isApp() true inside the Android TV app, kiosk(op) asks that app to 'exit' kiosk for a while, 'resume' it, or 'release' strict mode
export function createController({ now = Date.now, loadSaved = () => null, save = () => {}, send = () => {}, player, isApp = () => false, kiosk = () => {} }) {
  const saved = loadSaved() || {};
  let timer = saved.timer && Number(saved.timer.endsAt) > 0 ? { endsAt: Number(saved.timer.endsAt), totalMs: Number(saved.timer.totalMs) || 0 } : null;
  let timesUp = !!saved.timesUp;
  let video = null;
  let paused = false;
  let error = null;
  checkTimer(); // the timer may have run out while the TV was off

  function endVideo() {
    if (video) { video = null; paused = false; player.stop(); }
  }
  function checkTimer() {
    if (timer && now() >= timer.endsAt) { timer = null; timesUp = true; endVideo(); return true; }
    return false;
  }
  function snapshot() {
    return {
      t: 'state',
      screen: timesUp ? 'timesup' : video ? 'playing' : 'home',
      video: video ? { id: video.id, title: video.title } : null,
      paused,
      timer: timer ? { leftMs: Math.max(0, timer.endsAt - now()), totalMs: timer.totalMs } : null,
      error,
      app: !!isApp(),
    };
  }
  function publish() {
    save({ timer, timesUp });
    send(snapshot());
  }
  function startTimer(min) {
    timer = { endsAt: now() + min * 60000, totalMs: min * 60000 };
    timesUp = false;
  }

  const commands = {
    sync() {},
    play(m) {
      if (timesUp) { error = { code: 'timesup', id: m.id }; return; }
      if (typeof m.id !== 'string' || !/^[\w-]{11}$/.test(m.id)) { error = { code: 2, id: String(m.id).slice(0, 20) }; return; }
      video = { id: m.id, title: String(m.title || '').slice(0, 100) };
      paused = false;
      error = null;
      player.load(m.id);
    },
    stop() { endVideo(); },
    kiosk(m) { if (isApp() && (m.op === 'exit' || m.op === 'resume' || m.op === 'release')) kiosk(m.op); },
    pause() { if (video && !paused) { paused = true; player.pause(); } },
    resume() { if (video && paused) { paused = false; player.resume(); } },
    timer(m) {
      const min = clampMin(m.min);
      switch (m.op) {
        case 'start': if (min) startTimer(min); break;
        case 'extend':
          if (!min) break;
          if (timer) { timer.endsAt += min * 60000; timer.totalMs += min * 60000; } else startTimer(min); // also resumes after time's up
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
      checkTimer();
      commands[m.t](m);
      checkTimer();
      publish();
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
    // call about once a second: ends the session when the time is up
    tick() { if (checkTimer()) publish(); },
    publish,
    snapshot,
  };
}
