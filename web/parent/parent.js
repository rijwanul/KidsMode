import { normalizeCode, validCode, formatCode, store, connect, timeLeft, clockText, brief } from '../shared/km.js';
import { parseVideoId, describeError, checkEmbeddable } from '../shared/yt.js';

const $ = (id) => document.getElementById(id);
const icons = () => { if (window.lucide) window.lucide.createIcons(); };
let conn = null, room = { tv: false, parents: 0, expiresAt: null };
let st = null; // the TV's latest state, with the time we received it
let connState = 'connecting';
let bannerKey = null;
let view = 'main'; // 'main' | 'settings'
let kind = 'reward';
let pendingUnlock = null; // a code typed in the unlock window, kept while we create the parental code first

function show(paired) { $('join').classList.toggle('hide', paired); $('app').classList.toggle('hide', !paired); }
function forget(message) {
  if (conn) conn.close();
  conn = null; st = null; view = 'main';
  store.del('parent');
  show(false);
  $('err').textContent = message || '';
}
const send = (m) => conn && conn.send(m);

// ---- small helpers ---------------------------------------------------------------------------
const leftMs = () => (st && st.timer ? Math.max(0, st.timer.leftMs - (performance.now() - st.rx)) : 0);
const breakLeftMs = () => (st && st.brk ? Math.max(0, st.brk.leftMs - (performance.now() - st.rx)) : 0);
const secsFrom = (minId, secId) => (parseInt($(minId).value, 10) || 0) * 60 + (parseInt($(secId).value, 10) || 0);
function setIcon(el, name, label) { // swaps a Lucide icon only when it changes, so nothing flickers each second
  if (el.dataset.icon === name) return;
  el.dataset.icon = name;
  el.innerHTML = '<i data-lucide="' + name + '"></i>' + (label ? ' ' + label : '');
  icons();
}
let pauseShown = null;
function setPause(paused) {
  paused = !!paused;
  if (paused === pauseShown) return;
  pauseShown = paused;
  $('pauseLbl').innerHTML = '<i data-lucide="' + (paused ? 'play' : 'pause') + '"></i> ' + (paused ? 'Resume' : 'Pause');
  icons();
}
function setSelect(el, value) { if (document.activeElement !== el && el.value !== String(value)) el.value = String(value); }

// ---- drawing ---------------------------------------------------------------------------------
function render() {
  const online = room.tv && connState === 'open';
  $('tvPill').textContent = connState !== 'open' ? (connState === 'connecting' ? 'Connecting...' : 'Reconnecting...') : room.tv ? 'TV online' : 'TV offline';
  $('tvPill').className = 'pill ' + (online ? 'ok' : 'bad');
  $('parentsPill').textContent = room.parents + (room.parents === 1 ? ' parent' : ' parents');
  if (room.expiresAt) $('meta').textContent = 'Paired for another ' + timeLeft(room.expiresAt - Date.now());
  for (const b of document.querySelectorAll('#app button, #app select, #app input:not(#pinInput)')) {
    if (b.closest('#pinModal') || b.id === 'backBtn' || b.id === 'forgetBtn') continue;
    b.disabled = !online;
  }

  const s = online ? st : null;
  const setupNow = !!(s && s.screen === 'setup');
  const unlocked = !!(s && s.unlocked);
  const timesUp = !!(s && s.screen === 'timesup');
  const running = !!(s && s.timer);
  $('app').classList.toggle('unlocked', unlocked);
  const showView = setupNow ? 'settings' : view;
  $('mainView').classList.toggle('hide', showView !== 'main');
  $('settingsView').classList.toggle('hide', showView !== 'settings');
  $('backBtn').classList.toggle('hide', setupNow);
  $('settingsTitle').textContent = setupNow ? 'Set up this TV' : 'Settings';
  $('setupHint').classList.toggle('hide', !setupNow);

  // lock button
  setIcon($('lockIcon'), unlocked ? 'lock' : 'lock-open');
  $('lockLbl').textContent = unlocked ? 'Lock' : 'Unlock';
  $('lockBtn').setAttribute('aria-label', unlocked ? 'Lock' : 'Unlock');

  // timer card
  const clock = $('clock');
  clock.textContent = !s ? '-' : unlocked ? 'Unlocked' : timesUp ? 'Time to rest' : running ? clockText(leftMs()) : 'No timer';
  clock.classList.toggle('up', unlocked || timesUp);
  $('tmode').textContent = !s ? '' : s.mode === 'timer' ? 'Timer-only mode' : 'YouTube mode';
  $('daily').textContent = !s ? '' : unlocked ? 'No limits while unlocked' : s.dailySec ? 'Today: ' + brief(s.remainingSec) + ' left of ' + brief(s.dailySec) : 'No daily limit';
  $('startRow').classList.toggle('hide', running || timesUp);
  $('plusRow').classList.toggle('hide', !(running || timesUp));
  $('customStart').classList.toggle('hide', running || timesUp);
  $('customAdd').classList.toggle('hide', !(running || timesUp));
  $('timerOps').classList.toggle('hide', !running);
  $('restRow').classList.toggle('hide', !(timesUp && s && s.app && s.sticky !== false));

  // break
  const canBreak = !!(s && s.app && s.sticky !== false && !setupNow);
  $('breakCard').classList.toggle('hide', !canBreak);
  const onBreak = !!(s && s.brk);
  $('breakLeft').classList.toggle('hide', !onBreak);
  $('endBreakBtn').classList.toggle('hide', !onBreak);
  if (onBreak) $('breakLeft').textContent = 'On break: ' + clockText(breakLeftMs());

  // video + board
  $('videoCard').classList.toggle('hide', !!s && (setupNow || s.mode !== 'youtube'));
  $('boardCard').classList.toggle('hide', setupNow);
  $('now').textContent = !s ? (online ? 'Waiting for the TV...' : 'TV not connected') : s.video ? (s.paused ? 'Paused: ' : 'Playing: ') + (s.video.title || 'Video ' + s.video.id) : 'Nothing playing';
  setPause(s && s.paused);
  if (s) fillNames(s.names || []);

  // settings
  for (const b of document.querySelectorAll('#modeSeg button')) b.classList.toggle('on', !!s && b.dataset.mode === s.mode);
  if (s) { setSelect($('defSelect'), s.defaultSec || 0); setSelect($('daySelect'), s.dailySec || 0); }
  $('stickyRow').classList.toggle('hide', !(s && s.app));
  $('releaseP').classList.toggle('hide', !(s && s.app));
  if (s && document.activeElement !== $('stickyBox')) $('stickyBox').checked = s.sticky !== false;
  if (s) $('stickyBox').disabled = unlocked || !online;
  $('pinState').textContent = !s ? '' : s.pinSet ? 'A code is set. Enter the current code to change it.' : 'No code yet. Set one to use Unlock.';
  $('pinOld').classList.toggle('hide', !(s && s.pinSet));
  const names = (s && s.names) || [];
  $('nameList').innerHTML = '';
  if (!names.length) $('nameList').textContent = 'None yet. Names are added when you send a reward.';
  for (const n of names) {
    const b = document.createElement('button');
    b.className = 'chip'; b.dataset.removeName = n; b.setAttribute('aria-label', 'Remove ' + n);
    b.textContent = n + ' x';
    $('nameList').append(b);
  }

  renderBanner(s, timesUp);
}
let namesKey = null;
function fillNames(names) {
  const key = names.join('|');
  if (key === namesKey) return;
  namesKey = key;
  const sel = $('nameSel'), cur = sel.value;
  sel.innerHTML = '';
  const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.append(o); };
  for (const n of names) add(n, n);
  add('All', 'All');
  add('__new', '+ Add new name...');
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
}
function renderBanner(s, timesUp) {
  const banner = $('banner');
  const key = s && s.error && !timesUp ? 'err:' + s.error.code + ':' + s.error.id : '';
  if (key === bannerKey) return; // redraw only on change, so a tap is never lost to a refresh
  bannerKey = key;
  banner.className = 'banner' + (key ? '' : ' hide');
  banner.innerHTML = '';
  if (!key) return;
  const b = document.createElement('b');
  b.innerHTML = '<i data-lucide="triangle-alert"></i> ';
  b.append(describeError(s.error.code));
  banner.append(b);
  if (s.error.id && /^\d+$/.test(String(s.error.code))) {
    const a = document.createElement('a');
    a.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(s.error.id); a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Open on YouTube';
    banner.append(a);
  }
  icons();
}

// ---- unlock / parental code --------------------------------------------------------------------
function openPin(mode) { // 'unlock' | 'create'
  $('pinModal').dataset.mode = mode;
  $('pinTitle').textContent = mode === 'create' ? 'Create a parental code' : 'Enter the parental code';
  $('pinHelp').textContent = mode === 'create' ? 'The TV has no code yet. Choose 4 digits. You will need them to unlock.' : 'Unlocking stops the timer, ignores the daily limit and turns Sticky off.';
  $('pinInput').value = ''; $('pinErr').textContent = '';
  $('pinModal').classList.remove('hide');
  $('pinInput').focus();
}
function closePin() { $('pinModal').classList.add('hide'); pendingUnlock = null; }
$('lockBtn').onclick = () => {
  if (st && st.unlocked) { send({ t: 'lock' }); return; }
  openPin(st && st.pinSet === false ? 'create' : 'unlock');
};
$('pinCancel').onclick = closePin;
$('pinOk').onclick = () => {
  const code = $('pinInput').value;
  if (!/^\d{4}$/.test(code)) { $('pinErr').textContent = 'The code is 4 digits.'; return; }
  if ($('pinModal').dataset.mode === 'create') { pendingUnlock = code; send({ t: 'pin', pin: code }); }
  else send({ t: 'unlock', pin: code });
};
$('pinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('pinOk').click(); });
const waitText = (r) => 'Too many tries. Wait ' + r.wait + ' seconds.';
function onReply(r) {
  if (r.cmd === 'unlock') {
    if (r.ok) closePin();
    else $('pinErr').textContent = r.err === 'wait' ? waitText(r) : r.err === 'nopin' ? 'No code is set yet.' : 'Wrong code.' + (r.left ? ' ' + r.left + ' tries left.' : '');
  } else if (r.cmd === 'pin') {
    if (!$('pinModal').classList.contains('hide') && $('pinModal').dataset.mode === 'create') {
      if (r.ok && pendingUnlock) { const c = pendingUnlock; closePin(); send({ t: 'unlock', pin: c }); } else $('pinErr').textContent = 'Could not save the code.';
    } else {
      $('pinMsg').textContent = r.ok ? 'Code saved.' : r.err === 'wait' ? waitText(r) : r.err === 'bad' ? 'The current code is wrong.' : 'Enter 4 digits.';
      if (r.ok) { $('pinOld').value = ''; $('pinNew').value = ''; }
    }
  }
}
$('pinSave').onclick = () => {
  $('pinMsg').textContent = '';
  send({ t: 'pin', old: $('pinOld').value, pin: $('pinNew').value });
};

// ---- actions ---------------------------------------------------------------------------------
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
$('playBtn').onclick = playVideo;
$('urlInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') playVideo(); });
$('pauseBtn').onclick = () => send({ t: st && st.paused ? 'resume' : 'pause' });
$('stopBtn').onclick = () => send({ t: 'stop' });
$('breakJump').onclick = () => $('breakCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
$('customToggle').onclick = () => $('customRow').classList.toggle('hide');
$('customStart').onclick = () => { const t = secsFrom('minInput', 'secInput'); if (t >= 1) { send({ t: 'timer', op: 'start', sec: t }); $('minInput').value = ''; $('secInput').value = ''; } };
$('customAdd').onclick = () => { const t = secsFrom('minInput', 'secInput'); if (t >= 1) { send({ t: 'timer', op: 'extend', sec: t }); $('minInput').value = ''; $('secInput').value = ''; } };
$('cancelBtn').onclick = () => send({ t: 'timer', op: 'cancel' });
$('stopNowBtn').onclick = () => { if (confirm('End screen time on the TV now?')) send({ t: 'timer', op: 'stopnow' }); };
$('breakBtn').onclick = () => { const t = secsFrom('bMinInput', 'bSecInput'); if (t >= 1) { send({ t: 'break', sec: t }); $('bMinInput').value = ''; $('bSecInput').value = ''; } };
$('endBreakBtn').onclick = () => send({ t: 'break', op: 'end' });
$('settingsBtn').onclick = () => { view = 'settings'; render(); window.scrollTo(0, 0); };
$('backBtn').onclick = () => { view = 'main'; render(); };
$('modeSeg').onclick = (e) => { const b = e.target.closest('button'); if (b) send({ t: 'config', mode: b.dataset.mode }); };
$('defSelect').onchange = () => send({ t: 'config', defaultSec: +$('defSelect').value });
$('daySelect').onchange = () => send({ t: 'config', dailySec: +$('daySelect').value });
$('stickyBox').onchange = () => {
  if (!$('stickyBox').checked && !confirm('Turn Sticky off? The TV will no longer be locked to KidsMode, and the app can be closed.')) { $('stickyBox').checked = true; return; }
  send({ t: 'config', sticky: $('stickyBox').checked });
};
$('nameList').onclick = (e) => { const b = e.target.closest('button'); if (b && b.dataset.removeName) send({ t: 'config', removeName: b.dataset.removeName }); };
$('forgetBtn').onclick = () => { view = 'main'; forget(''); };
$('releaseLink').onclick = (e) => { e.preventDefault(); if (confirm('Remove the strict lock? The TV app will no longer be locked in.')) send({ t: 'kiosk', op: 'release' }); };
$('kindSeg').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  kind = b.dataset.kind;
  for (const x of $('kindSeg').children) x.classList.toggle('on', x === b);
  $('rewardFields').classList.toggle('hide', kind !== 'reward');
  $('generalFields').classList.toggle('hide', kind !== 'general');
};
$('nameSel').onchange = () => { $('newName').classList.toggle('hide', $('nameSel').value !== '__new'); if ($('nameSel').value === '__new') $('newName').focus(); };
$('sendBtn').onclick = () => {
  $('boardMsg').textContent = '';
  if (kind === 'general') {
    const text = $('msgInput').value.trim();
    if (!text) { $('boardMsg').textContent = 'Type a message first.'; return; }
    send({ t: 'board', kind: 'general', text });
    $('msgInput').value = '';
  } else {
    const name = $('nameSel').value === '__new' ? $('newName').value.trim() : $('nameSel').value;
    if (!name) { $('boardMsg').textContent = 'Choose or type a name.'; return; }
    send({ t: 'board', kind: 'reward', name, points: +$('pointSel').value });
    if ($('nameSel').value === '__new') { $('newName').value = ''; $('newName').classList.add('hide'); }
  }
  $('boardMsg').textContent = 'Sent.';
};
$('app').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.start) send({ t: 'timer', op: 'start', sec: +b.dataset.start });
  else if (b.dataset.extend) send({ t: 'timer', op: 'extend', sec: +b.dataset.extend });
  else if (b.dataset.break) send({ t: 'break', sec: +b.dataset.break });
});

// ---- pairing ---------------------------------------------------------------------------------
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
      else if (m.t === 'reply') onReply(m);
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
