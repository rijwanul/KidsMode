import { normalizeCode, validCode, formatCode, store, connect, timeLeft, clockText } from '../shared/km.js';
import { parseVideoId, describeError, checkEmbeddable } from '../shared/yt.js';

const $ = (id) => document.getElementById(id);
let conn = null, room = { tv: false, parents: 0, expiresAt: null };
let st = null; // the TV's latest state, with the time we received it
let connState = 'connecting';
let bannerKey = null;

function show(paired) { $('join').classList.toggle('hide', paired); $('paired').classList.toggle('hide', !paired); }
function forget(message) {
  if (conn) conn.close();
  conn = null; st = null;
  store.del('parent');
  show(false);
  $('err').textContent = message || '';
}
const send = (m) => conn && conn.send(m);

// ---- drawing -------------------------------------------------------------------------------
function leftMs() { return st && st.timer ? Math.max(0, st.timer.leftMs - (performance.now() - st.rx)) : 0; }
const clock = clockText;
function breakLeftMs() { return st && st.brk ? Math.max(0, st.brk.leftMs - (performance.now() - st.rx)) : 0; }
const icons = () => { if (window.lucide) window.lucide.createIcons(); };
let pauseShown = null;
function setPause(paused) {
  paused = !!paused;
  if (paused === pauseShown) return;
  pauseShown = paused;
  $('pauseLbl').innerHTML = '<i data-lucide="' + (paused ? 'play' : 'pause') + '"></i> ' + (paused ? 'Resume' : 'Pause');
  icons();
}
function render() {
  const online = room.tv && connState === 'open';
  $('tvPill').textContent = connState !== 'open' ? (connState === 'connecting' ? 'Connecting…' : 'Reconnecting…') : room.tv ? 'TV online' : 'TV offline';
  $('tvPill').className = 'pill ' + (online ? 'ok' : 'bad');
  $('parentsPill').textContent = room.parents + (room.parents === 1 ? ' parent' : ' parents');
  if (room.expiresAt) $('meta').textContent = 'Paired for another ' + timeLeft(room.expiresAt - Date.now());
  for (const b of document.querySelectorAll('#paired button:not(#forgetBtn), #paired select, #paired #stickyBox')) b.disabled = !online;

  const s = online ? st : null;
  const timesUp = s && s.screen === 'timesup';
  const running = s && s.timer;
  $('now').textContent = !s ? (online ? 'Waiting for the TV…' : 'TV not connected') : s.video ? (s.paused ? 'Paused: ' : 'Playing: ') + (s.video.title || 'Video ' + s.video.id) : 'Nothing playing';
  $('clock').textContent = !s ? '-' : timesUp ? "Time's up" : running ? clock(leftMs()) : 'No timer';
  $('running').classList.toggle('hide', !running);
  setPause(s && s.paused);

  const setupNow = !!(s && s.screen === 'setup');
  $('settingsTitle').textContent = setupNow ? 'Set up this TV' : 'TV settings';
  $('setupHint').classList.toggle('hide', !setupNow);
  for (const b of document.querySelectorAll('#modeSeg button')) b.classList.toggle('sel', !!s && b.dataset.mode === s.mode);
  if (s && document.activeElement !== $('defSelect')) $('defSelect').value = String(s.defaultSec || 0);
  $('stickyRow').classList.toggle('hide', !(s && s.app));
  if (s && document.activeElement !== $('stickyBox')) $('stickyBox').checked = s.sticky !== false;
  $('videoCard').classList.toggle('hide', !!s && (setupNow || s.mode !== 'youtube'));
  $('timerCard').classList.toggle('hide', setupNow);
  $('timerHint').classList.toggle('hide', !(s && s.mode === 'timer'));
  $('breakCard').classList.toggle('hide', !(s && s.app && s.sticky !== false && !setupNow));
  const onBreak = !!(s && s.brk);
  $('breakLeft').classList.toggle('hide', !onBreak);
  $('endBreakBtn').classList.toggle('hide', !onBreak);
  if (onBreak) $('breakLeft').textContent = 'On break: ' + clock(breakLeftMs());

  const banner = $('banner');
  const key = timesUp ? 'timesup' : s && s.error ? 'err:' + s.error.code + ':' + s.error.id : '';
  if (key === bannerKey) return; // redraw only on change, so a tap is never lost to a refresh
  bannerKey = key;
  banner.className = 'card banner' + (timesUp ? ' timesup-banner' : '') + (key ? '' : ' hide');
  banner.innerHTML = '';
  if (timesUp) {
    const b = document.createElement('b');
    b.innerHTML = '<i data-lucide="alarm-clock"></i> ';
    b.append("Time's up on the TV.");
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = "<button id='dismissBtn'>Dismiss</button><button class='ghost' data-extend='900'>+15 min</button>";
    banner.append(b, row);
    icons();
  } else if (s && s.error) {
    const b = document.createElement('b');
    b.innerHTML = '<i data-lucide="triangle-alert"></i> ';
    b.append(describeError(s.error.code));
    banner.append(b);
    icons();
    if (s.error.id && /^\d+$/.test(String(s.error.code))) {
      const a = document.createElement('a');
      a.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(s.error.id); a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Open on YouTube';
      a.style.cssText = 'display:block;margin-top:8px;color:var(--accent)';
      banner.append(a);
    }
  }
}

// ---- actions -------------------------------------------------------------------------------
async function playVideo() {
  const id = parseVideoId($('urlInput').value);
  $('vmsg').textContent = '';
  if (!id) { $('vmsg').textContent = 'That is not a YouTube video link.'; return; }
  $('playBtn').disabled = true;
  const info = await checkEmbeddable(id); // catches "owner blocks embedding" before the TV even tries
  $('playBtn').disabled = false;
  if (info.ok === false) {
    $('vmsg').textContent = info.reason === 'noembed' ? describeError(101) : describeError(100);
    return;
  }
  send({ t: 'play', id, title: info.title || '' });
  $('urlInput').value = '';
}
function startTimer(sec) { send({ t: 'timer', op: 'start', sec }); }
const secsFrom = (minId, secId) => (parseInt($(minId).value, 10) || 0) * 60 + (parseInt($(secId).value, 10) || 0);

$('playBtn').onclick = playVideo;
$('urlInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') playVideo(); });
$('pauseBtn').onclick = () => send({ t: st && st.paused ? 'resume' : 'pause' });
$('stopBtn').onclick = () => send({ t: 'stop' });
$('startBtn').onclick = () => { const t = secsFrom('minInput', 'secInput'); if (t >= 1) { startTimer(t); $('minInput').value = ''; $('secInput').value = ''; } };
$('breakBtn').onclick = () => { const t = secsFrom('bMinInput', 'bSecInput'); if (t >= 1) { send({ t: 'break', sec: t }); $('bMinInput').value = ''; $('bSecInput').value = ''; } };
$('endBreakBtn').onclick = () => send({ t: 'break', op: 'end' });
$('defSelect').onchange = () => send({ t: 'config', defaultSec: +$('defSelect').value });
$('stickyBox').onchange = () => {
  if (!$('stickyBox').checked && !confirm('Turn Sticky off? The TV will no longer be locked to KidsMode, and the app can be closed.')) { $('stickyBox').checked = true; return; }
  send({ t: 'config', sticky: $('stickyBox').checked });
};
$('cancelBtn').onclick = () => send({ t: 'timer', op: 'cancel' });
$('releaseLink').onclick = (e) => { e.preventDefault(); if (confirm('Remove the strict lock? The TV app will no longer be locked in.')) send({ t: 'kiosk', op: 'release' }); };
$('stopNowBtn').onclick = () => { if (confirm('End screen time on the TV now?')) send({ t: 'timer', op: 'stopnow' }); };
$('paired').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.start) startTimer(+b.dataset.start);
  else if (b.dataset.extend) send({ t: 'timer', op: 'extend', sec: +b.dataset.extend });
  else if (b.dataset.break) send({ t: 'break', sec: +b.dataset.break });
  else if (b.dataset.mode) send({ t: 'config', mode: b.dataset.mode });
  else if (b.id === 'dismissBtn') send({ t: 'timer', op: 'dismiss' });
});

// ---- pairing -------------------------------------------------------------------------------
function join(code, firstTime) {
  if (conn) conn.close();
  $('codeShown').textContent = formatCode(code);
  conn = connect({ code, role: 'parent' }, {
    onState(s) { connState = s; if (s === 'open') send({ t: 'sync' }); render(); },
    onMessage(m) {
      if (m.t === 'room') {
        if (firstTime) { store.set('parent', { code, pairedAt: Date.now(), expiresAt: m.expiresAt }); firstTime = false; }
        room = m; show(true);
      } else if (m.t === 'state') st = { ...m, rx: performance.now() };
      render();
    },
    onFatal(c, reason) {
      const text = { no_tv: 'No TV is using this code. Check the code on the TV.', room_full: 'This TV already has 8 parents connected.', expired: 'This code has expired. Enter the new code from the TV.', code_taken: 'Something went wrong with this code.', bad_key: 'Something went wrong with this code.', replaced: 'Disconnected.' }[reason];
      forget(text);
    },
  });
}

$('connectBtn').onclick = () => {
  const code = normalizeCode($('codeInput').value);
  if (!validCode(code)) { $('err').textContent = 'The code is 6 letters and numbers, like K7M 2QX.'; return; }
  $('err').textContent = '';
  join(code, true);
};
$('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('connectBtn').click(); });
$('forgetBtn').onclick = () => forget('');
setInterval(render, 1000);

// opened from the TV's QR code: ?code=ABC123 pairs at once
const params = new URLSearchParams(location.search);
const fromLink = normalizeCode(params.get('code'));
if (params.has('code')) { // keep the code out of the address bar and history (other parameters stay)
  params.delete('code');
  const rest = params.toString();
  history.replaceState(null, '', location.pathname + (rest ? '?' + rest : ''));
}

// pairing lasts up to 24 hours: come back without typing the code again
const saved = store.get('parent');
if (validCode(fromLink)) { $('codeInput').value = fromLink; join(fromLink, true); }
else if (saved && validCode(saved.code) && saved.expiresAt > Date.now()) join(saved.code, false);
else if (saved) store.del('parent');
icons();
