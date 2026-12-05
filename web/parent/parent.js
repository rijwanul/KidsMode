import { normalizeCode, validCode, formatCode, store, connect, timeLeft } from '../shared/km.js';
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
function clock(ms) {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0');
}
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
  for (const b of document.querySelectorAll('#paired button:not(#forgetBtn)')) b.disabled = !online;

  const s = online ? st : null;
  const timesUp = s && s.screen === 'timesup';
  const running = s && s.timer;
  $('now').textContent = !s ? (online ? 'Waiting for the TV…' : 'TV not connected') : s.video ? (s.paused ? 'Paused: ' : 'Playing: ') + (s.video.title || 'Video ' + s.video.id) : 'Nothing playing';
  $('clock').textContent = !s ? '-' : timesUp ? "Time's up" : running ? clock(leftMs()) : 'No timer';
  $('running').classList.toggle('hide', !running);
  $('appCard').classList.toggle('hide', !(s && s.app));
  setPause(s && s.paused);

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
    row.innerHTML = "<button id='dismissBtn'>Dismiss</button><button class='ghost' data-extend='15'>+15 min</button>";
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
function startTimer(min) { send({ t: 'timer', op: 'start', min }); }

$('playBtn').onclick = playVideo;
$('urlInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') playVideo(); });
$('pauseBtn').onclick = () => send({ t: st && st.paused ? 'resume' : 'pause' });
$('stopBtn').onclick = () => send({ t: 'stop' });
$('startBtn').onclick = () => { const m = parseInt($('minInput').value, 10); if (m >= 1) { startTimer(m); $('minInput').value = ''; } };
$('cancelBtn').onclick = () => send({ t: 'timer', op: 'cancel' });
$('exitKioskBtn').onclick = () => { if (confirm('Leave kiosk mode on the TV for 10 minutes?')) send({ t: 'kiosk', op: 'exit' }); };
$('releaseLink').onclick = (e) => { e.preventDefault(); if (confirm('Remove the strict lock? The TV app will no longer be locked in.')) send({ t: 'kiosk', op: 'release' }); };
$('resumeKioskBtn').onclick = () => send({ t: 'kiosk', op: 'resume' });
$('stopNowBtn').onclick = () => { if (confirm('End screen time on the TV now?')) send({ t: 'timer', op: 'stopnow' }); };
$('paired').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.start) startTimer(+b.dataset.start);
  else if (b.dataset.extend) send({ t: 'timer', op: 'extend', min: +b.dataset.extend });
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
