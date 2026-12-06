import { APP_V, exact, normalizeCode, validCode, formatCode, store, connect, authCall, timeLeft, clockText, brief } from '../shared/km.js';

const $ = (id) => document.getElementById(id);
const icons = () => { if (window.lucide) window.lucide.createIcons(); };
let conn = null, room = { tv: false, parents: 0, expiresAt: null };
let st = null; // the TV's latest state, with the time we received it
let connState = 'connecting';
let view = 'main'; // 'main' | 'settings' | 'usage'
let kind = 'reward';
let pendingUnlock = null; // a code typed in the unlock window, kept while we create the parental code first
let account = store.get('account'); // {username, token, code} when logged in on this phone
let currentCode = null, authTried = false, registering = false, acctMode = 'login', removeTarget = null;
const credsFor = (code) => (account && account.code === code ? { user: account.username, token: account.token } : {});

// these only touch this phone or the account, so they work while the TV is off
const LOCAL_CONTROLS = ['settingsBtn', 'idleSelect', 'newCode', 'newCodePin', 'newCodeBtn'];
function show(paired) { $('join').classList.toggle('hide', paired); $('app').classList.toggle('hide', !paired); }
function forget(message) {
  if (conn) conn.close();
  conn = null; st = null; view = 'main';
  store.del('parent');
  show(false);
  $('err').textContent = message || '';
}
// settings that can still be changed while the TV is off: the room keeps them for the TV (and the screen shows them at once)
const QUEUEABLE = ['defSelect', 'daySelect', 'idleSelect2', 'freshOn', 'freshSelect', 'saverOn', 'saverSelect', 'saverMin', 'saverSecIn', 'saverSet', 'defMin', 'defSec', 'defSet', 'dayMin', 'daySec', 'daySet', 'freshMin', 'freshSecIn', 'freshSet', 'pinOld', 'pinNew', 'pinSave', 'stickyBox', 'changeLimit'];
function applyLocal(m) {
  if (!st || m.t !== 'config') return;
  if (m.defaultSec !== undefined) st.defaultSec = m.defaultSec;
  if (m.dailySec !== undefined) st.dailySec = m.dailySec;
  if (typeof m.idleFree === 'boolean') st.idleFree = m.idleFree;
  if (typeof m.sticky === 'boolean') st.sticky = m.sticky;
  if (typeof m.freshOn === 'boolean') st.fresh = { ...st.fresh, on: m.freshOn };
  if (typeof m.saverOn === 'boolean') st.saver = { ...st.saver, on: m.saverOn };
  if (m.saverSec !== undefined) st.saver = { ...st.saver, afterSec: m.saverSec };
  if (m.freshSec !== undefined) st.fresh = { ...st.fresh, afterSec: m.freshSec };
  if (typeof m.removeName === 'string') st.names = (st.names || []).filter((n) => n !== m.removeName);
}
const send = (m) => { const ok = conn && conn.send(m); if (ok && !room.tv) applyLocal(m); return ok; };

// ---- small helpers ---------------------------------------------------------------------------
const leftMs = () => (st && st.timer ? Math.max(0, st.timer.leftMs - (performance.now() - st.rx)) : 0);
const secsFrom = (minId, secId) => (parseInt($(minId).value, 10) || 0) * 60 + (parseInt($(secId).value, 10) || 0);
function setIcon(el, name, label) { // swaps a Lucide icon only when it changes, so nothing flickers each second
  if (el.dataset.icon === name) return;
  el.dataset.icon = name;
  el.innerHTML = '<i data-lucide="' + name + '"></i>' + (label ? ' ' + label : '');
  icons();
}
// a saved value that is not in the list (a custom time) gets its own entry, so the box always shows the truth
function paintSel(el, value) {
  if (document.activeElement === el || el.value === 'custom') return;
  for (const o of [...el.options]) if (o.dataset.dyn) o.remove();
  if (![...el.options].some((o) => o.value === String(value))) {
    const o = document.createElement('option');
    o.value = String(value); o.dataset.dyn = '1'; o.textContent = 'Custom: ' + exact(value);
    el.insertBefore(o, el.querySelector('option[value=custom]'));
  }
  el.value = String(value);
}
function setSelect(el, value) { if (document.activeElement !== el && el.value !== String(value)) el.value = String(value); }

// ---- drawing ---------------------------------------------------------------------------------
let untilErrUntil = 0;
function render() {
  const online = room.tv && connState === 'open';
  $('tvPill').textContent = connState !== 'open' ? (connState === 'connecting' ? 'Connecting...' : 'Reconnecting...') : room.tv ? 'TV online' : 'TV offline';
  $('tvPill').className = 'pill ' + (online ? 'ok' : 'bad');
  $('parentsPill').textContent = room.parents + (room.parents === 1 ? ' parent' : ' parents');
  if (room.expiresAt) $('meta').textContent = 'Paired for another ' + timeLeft(room.expiresAt - Date.now());
  for (const b of document.querySelectorAll('#app button, #app select, #app input:not(#pinInput)')) {
    if (b.closest('#pinModal') || b.closest('#gateModal') || b.id === 'backBtn' || b.id === 'forgetBtn' || b.id === 'userBtn' || LOCAL_CONTROLS.includes(b.id)) continue;
    b.disabled = !(online || (connState === 'open' && (QUEUEABLE.includes(b.id) || b.dataset.removeName)));
  }

  const s = st; // while the TV is off this is what it last reported (read-only: every control is disabled)
  const offline = !online && !!st;
  const setupNow = !!(s && s.screen === 'setup');
  const unlocked = !!(s && s.unlocked);
  const timesUp = !!(s && s.screen === 'timesup');
  const running = !!(s && s.timer);
  $('app').classList.toggle('unlocked', unlocked);
  const showView = setupNow ? 'settings' : view;
  $('mainView').classList.toggle('hide', showView !== 'main');
  $('settingsView').classList.toggle('hide', showView !== 'settings');
  $('usageView').classList.toggle('hide', showView !== 'usage');
  $('backBtn').classList.toggle('hide', setupNow);
  $('settingsTitle').textContent = setupNow ? 'Set up this TV' : 'Settings';
  $('setupHint').classList.toggle('hide', !setupNow);

  // lock button
  setIcon($('lockIcon'), unlocked ? 'lock' : 'lock-open');
  $('lockLbl').textContent = unlocked ? 'Lock' : 'Unlock';
  $('lockBtn').setAttribute('aria-label', unlocked ? 'Lock' : 'Unlock');

  // timer card
  const clock = $('clock');
  clock.textContent = !s ? '-' : offline ? 'TV is off' : unlocked ? 'Unlocked' : timesUp ? 'Time to rest' : running ? clockText(leftMs()) : 'No timer';
  clock.classList.toggle('up', unlocked || timesUp);
  $('daily').textContent = !s ? '' : offline ? (s.dailySec ? 'Last reported: ' + brief(s.remainingSec) + ' left of ' + brief(s.dailySec) : 'Last reported: no daily limit') : unlocked ? 'No limits while unlocked' : s.dailySec ? 'Today: ' + brief(s.remainingSec) + ' left of ' + brief(s.dailySec) : 'No daily limit';
  $('startRow').classList.toggle('hide', running || timesUp);
  $('untilBtn').classList.toggle('hide', unlocked);
  $('unlockFullBtn').classList.toggle('hide', unlocked);
  const noLimit = !!(s && !s.dailySec);
  $('untilBtn').disabled = !online || noLimit;
  $('untilHint').classList.toggle('hide', !(noLimit && !running && !timesUp && !unlocked) && Date.now() > untilErrUntil);
  if (noLimit) $('untilHint').textContent = 'Set a daily limit first to use "Until daily limit".';
  $('changeLimit').classList.toggle('hide', !s || unlocked || setupNow);
  // what the card says when nothing is running
  const stuck = !!(s && s.sticky !== false && !s.idleFree && !s.quiet);
  $('idleNote').textContent = !s || offline ? '' : running && s.timer.free ? 'Free use until the daily limit. The TV shows no countdown.'
    : !running && !unlocked && !timesUp && !setupNow ? (stuck ? 'The screen is stuck now. Set a timer to release it.' : s.quiet ? (s.defaultSec === -1 ? 'Unlimited: the TV is free to use until a timer is started.' : 'Locked. No default time is set, so no session started. Set one in Settings.') : 'The TV is free to use.') : '';
  $('idleNote').classList.toggle('hide', !$('idleNote').textContent);
  $('cancelBtn').classList.toggle('hide', !!(s && s.sticky !== false)); // with Sticky on a timer can only be stopped, not cancelled
  const nodef = !!(timesUp && s && !s.defaultSec);
  $('noDefault').classList.toggle('hide', !nodef);
  $('newSessionBtn').disabled = !online || nodef;
  $('plusRow').classList.toggle('hide', !(running || timesUp));
  $('customStart').classList.toggle('hide', running || timesUp);
  $('customAdd').classList.toggle('hide', !(running || timesUp));
  $('timerOps').classList.toggle('hide', !running);
  const stale = !!(online && st && (st.v || 0) < APP_V);
  $('staleBanner').classList.toggle('hide', !stale);
  $('offBanner').classList.toggle('hide', !offline);
  $('pendingNote').classList.toggle('hide', !room.pending);
  if (stale && !staleSent) { staleSent = true; send({ t: 'reload' }); } // a new TV page reloads itself
  $('lockedRow').classList.toggle('hide', !timesUp);
  const freshOn = !!(s && s.fresh && s.fresh.on);
  $('offHint').classList.toggle('hide', !(timesUp && s && s.offOk && !freshOn));
  $('allowOffBtn').classList.toggle('hide', !!(s && (s.offOk || freshOn))); // with a fresh start after a break, the allowance is not needed
  $('setupDoneRow').classList.toggle('hide', !setupNow);

  // usage
  if (s && s.stats) {
    const dur = (sec) => (sec < 60 ? Math.round(sec) + 's' : brief(Math.floor(sec / 60) * 60));
    for (const [n, k] of [[1, 'today'], [7, 'd7'], [30, 'd30']]) {
      const u = s.stats[k];
      $('uOn' + n).textContent = dur(u.on); $('uOff' + n).textContent = dur(u.off || 0); $('uSv' + n).textContent = dur(u.sv || 0); $('uLk' + n).textContent = u.lk;
    }
    $('usageSummary').textContent = 'Today: on ' + dur(s.stats.today.on) + ', off ' + dur(s.stats.today.off || 0) + ', standby ' + dur(s.stats.today.sv || 0) + ', locked ' + s.stats.today.lk + 'x';
  }
  // nudge
  renderNudge(s, online);

  // board
  $('boardCard').classList.toggle('hide', setupNow);
  if (s) fillNames(s.names || []);

  // settings
  if (s && s.saver) { if (document.activeElement !== $('saverOn')) $('saverOn').checked = !!s.saver.on; paintSel($('saverSelect'), s.saver.afterSec); $('saverFields').classList.toggle('hide', !s.saver.on); }
  if (s && s.fresh) { if (document.activeElement !== $('freshOn')) $('freshOn').checked = !!s.fresh.on; paintSel($('freshSelect'), s.fresh.afterSec); $('freshFields').classList.toggle('hide', !s.fresh.on); }
  if (s) { paintSel($('defSelect'), s.defaultSec || 0); paintSel($('daySelect'), s.dailySec || 0); setSelect($('idleSelect2'), s.idleFree ? 'free' : 'locked'); }
  $('stickyRow').classList.toggle('hide', !(s && s.app));
  $('releaseP').classList.toggle('hide', !(s && s.app));
  if (s && document.activeElement !== $('stickyBox')) $('stickyBox').checked = s.sticky !== false;
  if (s) $('stickyBox').disabled = unlocked || connState !== 'open';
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

}
// ---- Nudge Time -------------------------------------------------------------------------------
let nudgeDirty = false;
const nudgeSay = (text, cls = '') => { $('nudgeMsg').textContent = text; $('nudgeMsg').className = 'small center nmsg ' + cls; };
function renderNudge(s, online) {
  const n = s && s.nudge;
  $('nudgeCard').classList.toggle('hide', !!(s && s.screen === 'setup'));
  const note = $('nudgeNote');
  if (!n) { note.classList.add('hide'); return; }
  if (document.activeElement !== $('nudgeSw')) $('nudgeSw').checked = !!n.on;
  $('nudgeFields').classList.toggle('hide', !n.on);
  $('nudgeSw').disabled = !online || !!s.unlocked;
  if (s.unlocked && !nudgeDirty) nudgeSay('Nudging needs the TV to be locked. Lock it first.');
  if (!nudgeDirty) {
    const set = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
    set('nEveryM', Math.floor(n.everySec / 60)); set('nEveryS', n.everySec % 60); set('nForS', n.forSec); set('nMsg', n.msg); set('nDurM', Math.round(n.durSec / 60));
  }
  const gone = (performance.now() - st.rx);
  if (!online || !n.on) { note.classList.add('hide'); return; }
  const left = Math.max(0, Math.ceil((n.leftMs - gone) / 1000));
  const tail = brief(Math.ceil(left / 60) * 60) + ' left until nudging stops';
  note.textContent = n.showLeftMs !== null && n.showLeftMs - gone > 0 ? 'Nudge on the TV now. ' + tail
    : n.nextInMs === null ? 'No more nudges. Stops in ' + brief(left)
    : 'Nudging in ' + brief(Math.max(0, Math.ceil((n.nextInMs - gone) / 1000))) + '. ' + tail;
  note.classList.remove('hide');
}
$('nudgeSw').onchange = () => { nudgeDirty = false; nudgeSay(''); send({ t: 'nudge', op: $('nudgeSw').checked ? 'on' : 'off' }); };
for (const id of ['nEveryM', 'nEveryS', 'nForS', 'nMsg', 'nDurM']) $(id).oninput = () => { nudgeDirty = true; nudgeSay('Unsaved changes'); };
$('nudgeSave').onclick = () => {
  const num = (id) => Math.max(0, Math.round(Number($(id).value) || 0));
  nudgeSay('');
  if (!send({ t: 'nudge', op: 'save', everySec: num('nEveryM') * 60 + num('nEveryS'), forSec: num('nForS'), msg: $('nMsg').value, durSec: num('nDurM') * 60 })) nudgeSay('The TV is not connected.', 'bad');
};
function nudgeReply(r) {
  if (r.ok) { nudgeDirty = false; nudgeSay('Saved successfully', 'ok'); return; }
  nudgeSay(r.err === 'every' ? 'Nudge every: at least 10 seconds.' : r.err === 'for' ? 'Nudge continues for: 5 to 99 seconds.' : r.err === 'dur' ? 'For: at least 1 minute.'
    : r.err === 'msg' ? 'Type a nudge message.' : r.err === 'unlocked' ? 'Nudging needs the TV to be locked.' : r.err === 'longer' ? 'Nudge every must be longer than how long a nudge continues.' : 'Could not save.', 'bad');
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
// ---- unlock / parental code --------------------------------------------------------------------
function openPin(mode) { // 'unlock' | 'create' | 'newcode'
  $('pinModal').dataset.mode = mode;
  $('pinTitle').textContent = mode === 'create' ? 'Create a parental code' : mode === 'newcode' ? 'Parental code for a new pair code' : 'Enter the parental code';
  $('pinHelp').textContent = mode === 'create' ? 'The TV has no code yet. Choose 4 digits. You will need them to unlock.' : mode === 'newcode' ? 'The TV gets a new pair code and the old one stops working. Your phones follow by themselves.' : 'Unlocking stops the timer, ignores the daily limit and turns Sticky off.';
  $('pinInput').value = ''; $('pinErr').textContent = '';
  $('pinModal').classList.remove('hide');
  $('pinInput').focus();
}
function closePin() { $('pinModal').classList.add('hide'); pendingUnlock = null; }
let pendingNew = null, staleSent = false;
$('newPairBtn').onclick = () => {
  $('newPairMsg').textContent = '';
  if (st && st.pinSet === false) { if (confirm('Make a new pair code? The old code stops working.')) { pendingNew = {}; send({ t: 'newcode' }); } return; }
  openPin('newcode');
};
// the TV changed its code: follow it. A logged-in phone also moves its account (every account of that TV moves with it).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let following = null; // {code, until}: the TV is moving to this code, so "no TV yet" is expected for a moment
async function followNewCode(code, pin) {
  following = { code, until: Date.now() + 20000 };
  if (!account) { view = 'main'; await sleep(1200); join(code, true); return; }
  $('newPairMsg').textContent = 'Moving to the new code...';
  let done = false, msg = '';
  for (let i = 0; i < 12 && !done && !msg; i++) {
    const r = pin ? await authCall('recode', { username: account.username, token: account.token, code, pin })
      : await authCall('me', { username: account.username, token: account.token });
    if (r.ok && r.code === code) done = true;
    else if (r.status === 401 || ['bad_pin', 'wait', 'invalid_pin', 'too_many'].includes(r.error)) msg = authText(r);
    else await sleep(1500); // the TV may still be moving to its new room
  }
  if (!done) { $('newPairMsg').textContent = msg || 'Could not move to the new code. Log in again.'; return; }
  account = { ...account, code };
  store.set('account', account);
  authTried = false; view = 'main';
  join(code, true, { user: account.username, token: account.token });
}
$('lockBtn').onclick = () => {
  if (st && st.unlocked) { send({ t: 'lock' }); return; }
  openPin(st && st.pinSet === false ? 'create' : 'unlock');
};
$('pinCancel').onclick = closePin;
$('pinOk').onclick = () => {
  const code = $('pinInput').value;
  if (!/^\d{4}$/.test(code)) { $('pinErr').textContent = 'The code is 4 digits.'; return; }
  if ($('pinModal').dataset.mode === 'create') { pendingUnlock = code; send({ t: 'pin', pin: code }); }
  else if ($('pinModal').dataset.mode === 'newcode') { pendingNew = { pin: code }; send({ t: 'newcode', pin: code }); }
  else send({ t: 'unlock', pin: code });
};
$('pinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('pinOk').click(); });
const waitText = (r) => 'Too many tries. Wait ' + r.wait + ' seconds.';
function onReply(r) {
  if (r.cmd === 'nudge') { nudgeReply(r); return; }
  if (r.cmd === 'lock') { if (r.nodefault) alert('The TV is locked, but no default time is set, so no session started. Set a default time in Settings.'); return; }
  if (r.cmd === 'clearstats') { $('usageMsg').textContent = r.ok ? 'Usage cleared.' : r.err === 'wait' ? waitText(r) : 'Wrong code.'; return; }
  if (r.cmd === 'newsession' && !r.ok && r.err === 'used') { alert('Today\'s daily limit is already used up, so the unlimited default cannot start. Use +time or Custom time instead.'); return; }
  if (r.cmd === 'ping') { clearTimeout(pingTimer); $('pingMsg').textContent = 'The TV received the ping.'; return; }
  if (r.cmd === 'untilLimit') { $('untilHint').textContent = r.err === 'used' ? 'Today\'s daily limit is already used up.' : 'Set a daily limit first to use "Until daily limit".'; $('untilHint').classList.remove('hide'); untilErrUntil = Date.now() + 6000; return; }
  if (r.cmd === 'unlock') {
    if (r.ok) closePin();
    else $('pinErr').textContent = r.err === 'wait' ? waitText(r) : r.err === 'nopin' ? 'No code is set yet.' : 'Wrong code.' + (r.left ? ' ' + r.left + ' tries left.' : '');
  } else if (r.cmd === 'newcode') {
    const mine = pendingNew; pendingNew = null;
    if (!r.ok) {
      const text = r.err === 'wait' ? waitText(r) : r.err === 'bad' ? 'Wrong code.' + (r.left ? ' ' + r.left + ' tries left.' : '') : 'Could not make a new code.';
      if ($('pinModal').classList.contains('hide')) $('newPairMsg').textContent = text; else $('pinErr').textContent = text;
      return;
    }
    closePin();
    followNewCode(r.code, mine && mine.pin);
  } else if (r.cmd === 'verify') {
    if (r.ok) gateOpened();
    else { clearTimeout(gateTimer); $('gateOk').disabled = false; $('gateErr').textContent = r.err === 'wait' ? waitText(r) : 'Wrong code.' + (r.left ? ' ' + r.left + ' tries left.' : ''); }
  } else if (r.cmd === 'pin') {
    if (!$('pinModal').classList.contains('hide') && $('pinModal').dataset.mode === 'create') {
      if (r.ok && pendingUnlock) { const c = pendingUnlock; closePin(); send({ t: 'unlock', pin: c }); } else $('pinErr').textContent = 'Could not save the code.';
    } else {
      $('pinMsg').textContent = r.ok ? (r.queued ? 'Code saved. The TV gets it when it is back on.' : 'Code saved.') : r.err === 'wait' ? waitText(r) : r.err === 'bad' ? 'The current code is wrong.' : 'Enter 4 digits.';
      if (r.ok) { $('pinOld').value = ''; $('pinNew').value = ''; }
    }
  }
}
$('pinSave').onclick = () => {
  $('pinMsg').textContent = '';
  send({ t: 'pin', old: $('pinOld').value, pin: $('pinNew').value });
};

// ---- actions ---------------------------------------------------------------------------------
$('customToggle').onclick = () => $('customRow').classList.toggle('hide');
$('customStart').onclick = () => { const t = secsFrom('minInput', 'secInput'); if (t >= 1) { send({ t: 'timer', op: 'start', sec: t }); $('minInput').value = ''; $('secInput').value = ''; } };
$('customAdd').onclick = () => { const t = secsFrom('minInput', 'secInput'); if (t >= 1) { send({ t: 'timer', op: 'extend', sec: t }); $('minInput').value = ''; $('secInput').value = ''; } };
$('cancelBtn').onclick = () => send({ t: 'timer', op: 'cancel' });
$('stopNowBtn').onclick = () => { if (confirm('End screen time on the TV now?')) send({ t: 'timer', op: 'stopnow' }); };
$('clearUsage').onclick = () => { const code = prompt('Parental code, to clear the usage figures'); if (code) send({ t: 'clearstats', pin: code }); };
$('newSessionBtn').onclick = () => send({ t: 'newsession' });
$('untilBtn').onclick = () => send({ t: 'timer', op: 'untilLimit' });
$('unlockFullBtn').onclick = () => $('lockBtn').click();
const toSettings = (id) => { view = 'settings'; render(); window.scrollTo(0, 0); setTimeout(() => $(id).focus(), 50); };
$('changeLimit').onclick = () => toSettings('daySelect');
$('setDefaultBtn').onclick = () => toSettings('defSelect');
let pingTimer = 0;
$('pingBtn').onclick = () => {
  clearTimeout(pingTimer);
  if (!send({ t: 'board', kind: 'ping' })) { $('pingMsg').textContent = 'The TV is not connected.'; return; }
  $('pingMsg').textContent = 'Ping sent...';
  pingTimer = setTimeout(() => { $('pingMsg').textContent = 'No answer from the TV in 4 seconds. Its page may be old or asleep.'; }, 4000);
};
$('allowOffBtn').onclick = () => send({ t: 'allowoff', on: true });
$('setupFinish').onclick = () => send({ t: 'config', done: true });
$('settingsBtn').onclick = () => { view = 'settings'; render(); window.scrollTo(0, 0); };
$('backBtn').onclick = () => { view = 'main'; render(); };
$('usageBtn').onclick = () => { view = 'usage'; render(); window.scrollTo(0, 0); };
$('usageBack').onclick = () => { view = 'settings'; render(); window.scrollTo(0, 0); };
// default timer and daily limit: a list, or "Custom..." with minutes and seconds
function customPicker(sel, row, minId, secId, setBtn, key, maxSec, what) {
  $(sel).onchange = () => {
    $('custMsg').textContent = '';
    if ($(sel).value === 'custom') { $(row).classList.remove('hide'); $(minId).focus(); return; }
    $(row).classList.add('hide');
    send({ t: 'config', [key]: +$(sel).value });
  };
  $(setBtn).onclick = () => {
    const sec = secsFrom(minId, secId);
    if (sec < 1) { $('custMsg').textContent = 'Enter minutes and/or seconds.'; return; }
    if (sec > maxSec) { $('custMsg').textContent = what + ' can be at most ' + brief(maxSec) + '.'; return; }
    $('custMsg').textContent = '';
    send({ t: 'config', [key]: sec });
    $(minId).value = ''; $(secId).value = '';
    $(row).classList.add('hide');
    $(sel).selectedIndex = 0; // the next state message shows the saved value
  };
}
customPicker('defSelect', 'defCustom', 'defMin', 'defSec', 'defSet', 'defaultSec', 480 * 60, 'The default timer');
customPicker('saverSelect', 'saverCustom', 'saverMin', 'saverSecIn', 'saverSet', 'saverSec', 172800, 'The screensaver time');
$('saverOn').onchange = () => send({ t: 'config', saverOn: $('saverOn').checked });
customPicker('freshSelect', 'freshCustom', 'freshMin', 'freshSecIn', 'freshSet', 'freshSec', 172800, 'The break');
$('freshOn').onchange = () => send({ t: 'config', freshOn: $('freshOn').checked });
customPicker('daySelect', 'dayCustom', 'dayMin', 'daySec', 'daySet', 'dailySec', 86400, 'The daily limit');
$('idleSelect2').onchange = () => send({ t: 'config', idleFree: $('idleSelect2').value === 'free' });
$('stickyBox').onchange = () => {
  if (!$('stickyBox').checked && !confirm('Turn Sticky off? The TV will no longer be locked to KidsMode, and the app can be closed.')) { $('stickyBox').checked = true; return; }
  send({ t: 'config', sticky: $('stickyBox').checked });
};
$('nameList').onclick = (e) => { const b = e.target.closest('button'); if (b && b.dataset.removeName) send({ t: 'config', removeName: b.dataset.removeName }); };
// connect this phone to a different TV (or one whose parental code was reset). An account moves with it.
$('newCode').addEventListener('input', () => { $('newCodePin').classList.toggle('hide', !account); });
$('newCodeBtn').onclick = async () => {
  const code = normalizeCode($('newCode').value);
  $('newCodeMsg').textContent = '';
  if (!validCode(code)) { $('newCodeMsg').textContent = 'The TV code is 6 letters and numbers, like K7M 2QX.'; return; }
  if (!account) { view = 'main'; $('newCode').value = ''; join(code, true); return; }
  const pin = $('newCodePin').value;
  if (pin && !/^\d{4}$/.test(pin)) { $('newCodeMsg').textContent = 'The parental code is 4 digits.'; return; }
  $('newCodeBtn').disabled = true;
  // with no parental code typed, try the pair code alone: a TV that has no parental code yet accepts that
  const r = await authCall('relink', { username: account.username, token: account.token, code, ...(pin ? { pin } : {}) });
  $('newCodeBtn').disabled = false;
  if (!r.ok) {
    if (r.error === 'pin_needed') { $('newCodePin').classList.remove('hide'); $('newCodePin').focus(); $('newCodeMsg').textContent = 'Enter the parental code of the new TV (4 digits).'; } else $('newCodeMsg').textContent = authText(r);
    return;
  }
  if (!pin) $('newCodeMsg').textContent = '';
  account = { ...account, code: r.code };
  store.set('account', account);
  $('newCode').value = ''; $('newCodePin').value = '';
  view = 'main'; authTried = false;
  if (!pin) alert('This TV has no parental code yet, so anyone who sees its pair code can control it. Set one in Settings.');
  join(r.code, true, { user: account.username, token: account.token });
};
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
$('fxSel').onchange = () => { $('emojiInput').classList.toggle('hide', $('fxSel').value !== 'emoji'); if ($('fxSel').value === 'emoji') $('emojiInput').focus(); };
$('sendBtn').onclick = () => {
  $('boardMsg').textContent = '';
  if (kind === 'general') {
    const text = $('msgInput').value.trim();
    if (!text) { $('boardMsg').textContent = 'Type a message first.'; return; }
    const effect = $('fxSel').value;
    send({ t: 'board', kind: 'general', text, keep: $('keepBox').checked, random: $('randBox').checked, effect, emojis: effect === 'emoji' ? $('emojiInput').value : '' });
    $('msgInput').value = '';
  } else {
    const name = $('nameSel').value === '__new' ? $('newName').value.trim() : $('nameSel').value;
    if (!name) { $('boardMsg').textContent = 'Choose or type a name.'; return; }
    send({ t: 'board', kind: 'reward', name, points: +$('pointSel').value, keep: $('keepBox').checked });
    if ($('nameSel').value === '__new') { $('newName').value = ''; $('newName').classList.add('hide'); }
  }
  $('boardMsg').textContent = 'Sent.';
};
$('app').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.start) send({ t: 'timer', op: 'start', sec: +b.dataset.start });
  else if (b.dataset.extend) send({ t: 'timer', op: 'extend', sec: +b.dataset.extend });
});

// ---- idle lock: ask for the parental code again after the phone sat idle ----------------------
let idleSec = store.get('idle'); if (idleSec === null) idleSec = 120;
let gateOpen = false;
let lastActive = Math.min(Date.now(), +store.get('active') || Date.now());
function touch() { lastActive = Date.now(); store.set('active', lastActive); }
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => addEventListener(ev, () => { if (!gateOpen) touch(); }, true));
function checkIdle() {
  if (gateOpen || !idleSec || !st || st.pinSet !== true) return;
  if (Date.now() - lastActive < idleSec * 1000) return;
  gateOpen = true;
  $('gateInput').value = ''; $('gateErr').textContent = '';
  $('gateModal').classList.remove('hide');
  if (!$('pinModal').classList.contains('hide')) closePin();
  $('gateInput').focus();
}
setInterval(checkIdle, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });
let gateTimer = 0;
const gateText = (r) => r.error === 'wait' ? 'Too many tries. Wait ' + (r.wait || 60) + ' seconds.' : r.error === 'bad_pin' ? 'Wrong code.' : r.error === 'no_pin' ? 'This TV has no parental code yet.' : r.error === 'no_tv' ? 'This code is no longer active. Pair again.' : 'No connection. Try again.';
function gateOpened() { clearTimeout(gateTimer); $('gateOk').disabled = false; gateOpen = false; $('gateModal').classList.add('hide'); touch(); }
$('gateOk').onclick = async () => {
  const code = $('gateInput').value;
  if (!/^\d{4}$/.test(code)) { $('gateErr').textContent = 'The code is 4 digits.'; return; }
  $('gateErr').textContent = '';
  $('gateOk').disabled = true;
  // 1. the server holds a copy of the code's hash and answers whether the TV is on or off
  const r = await authCall('pin', { code: currentCode, pin: code });
  if (r.ok) { gateOpened(); return; }
  // 2. the TV is the authority (its page may be older than the server's copy): ask it, but never wait for ever
  if (r.error !== 'wait' && room.tv && connState === 'open' && send({ t: 'verify', pin: code })) {
    clearTimeout(gateTimer);
    gateTimer = setTimeout(() => { $('gateOk').disabled = false; $('gateErr').textContent = r.error === 'bad_pin' ? 'Wrong code.' : 'The TV did not answer. Try again.'; }, 4000);
    return;
  }
  $('gateOk').disabled = false;
  $('gateErr').textContent = gateText(r);
};
$('gateInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('gateOk').click(); });
$('idleSelect').value = String(idleSec);
$('idleSelect').onchange = () => { idleSec = +$('idleSelect').value; store.set('idle', idleSec); touch(); };

// ---- pairing ---------------------------------------------------------------------------------
function join(code, firstTime, creds = credsFor(code)) {
  if (conn) conn.close();
  currentCode = code;
  $('codeShown').textContent = formatCode(code);
  conn = connect({ code, role: 'parent', ...creds }, {
    onState(s) { connState = s; if (s === 'open') send({ t: 'sync' }); render(); },
    onMessage(m) {
      if (m.t === 'room') {
        if (firstTime) { store.set('parent', { code, pairedAt: Date.now(), expiresAt: m.expiresAt }); firstTime = false; }
        room = m; authTried = false; show(true);
      } else if (m.t === 'state') st = { ...m, rx: performance.now() };
      else if (m.t === 'reply') onReply(m);
      render();
    },
    onFatal(c, reason) {
      if (reason === 'no_tv' && following && following.code === code && Date.now() < following.until) { setTimeout(() => { if (following && currentCode === code) join(code, firstTime, creds); }, 1200); return; }
      if (reason === 'login_required') {
        if (registering) return; // we are signing up right now; the new login joins in a moment
        if (account && account.code === code && !authTried) { authTried = true; join(code, false); return; }
        forget('This TV belongs to accounts. Log in to continue.');
        openAcct('login');
        return;
      }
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

// ---- accounts ----------------------------------------------------------------------------------
const authText = (r) => ({
  username_taken: 'That username is taken.', invalid_username: 'Username: 3 to 24 letters, numbers, . _ or -.', invalid_password: 'Password: 4 to 128 characters.',
  bad_login: 'Wrong username or password.', bad_pin: 'Wrong parental code.', no_pin: 'This TV has no parental code yet. Set one first (Unlock, or Settings).', pin_needed: 'Enter the parental code of the new TV (4 digits).',
  no_tv: 'No TV is using this code.', too_many: 'This TV already has 8 accounts.', already: 'That account is already on this TV.', bad_code: 'The TV code is 6 letters and numbers.',
  invalid_pin: 'The parental code is 4 digits.', network: 'No connection. Try again.',
}[r.error] || (r.error === 'wait' ? 'Too many tries. Wait ' + (r.wait || 60) + ' seconds.' : 'Something went wrong.'));
function paintAcct() {
  const inn = !!account;
  $('acctOut').classList.toggle('hide', inn);
  $('acctIn').classList.toggle('hide', !inn);
  $('acctGo').classList.toggle('hide', inn);
  $('regFields').classList.toggle('hide', acctMode !== 'register');
  for (const b of document.querySelectorAll('#acctOut [data-acct]')) b.classList.toggle('on', b.dataset.acct === acctMode);
  $('acctTitle').textContent = inn ? 'Account' : acctMode === 'register' ? 'Create account' : 'Log in';
  $('acctGo').textContent = acctMode === 'register' ? 'Create account' : 'Log in';
  $('aPass').autocomplete = acctMode === 'register' ? 'new-password' : 'current-password';
  if (inn) $('aName').textContent = account.username;
}
async function loadAccounts() {
  if (!account) return;
  const r = await authCall('list', { username: account.username, token: account.token });
  $('aList').innerHTML = '';
  if (!r.ok) { $('aList').textContent = '-'; return; }
  for (const n of r.accounts) {
    const b = document.createElement('button');
    b.className = 'chip' + (n === account.username ? ' me' : '');
    b.dataset.remove = n;
    b.textContent = n + (n === account.username ? ' (you)' : '');
    $('aList').append(b);
  }
}
function openAcct(mode) {
  acctMode = mode || 'login';
  removeTarget = null;
  $('acctErr').textContent = ''; $('aRemPin').classList.add('hide'); $('aRemPin').value = '';
  if (acctMode === 'register' && currentCode && !$('aCode').value) $('aCode').value = formatCode(currentCode);
  paintAcct();
  $('acctModal').classList.remove('hide');
  if (account) loadAccounts();
}
const closeAcct = () => $('acctModal').classList.add('hide');
$('userBtn').onclick = () => openAcct('login');
$('loginLink').onclick = (e) => { e.preventDefault(); openAcct('login'); };
$('acctClose').onclick = closeAcct;
$('acctOut').addEventListener('click', (e) => { const b = e.target.closest('[data-acct]'); if (b) { acctMode = b.dataset.acct; $('acctErr').textContent = ''; if (acctMode === 'register' && currentCode && !$('aCode').value) $('aCode').value = formatCode(currentCode); paintAcct(); } });
function startSession(r) {
  account = { username: r.username, token: r.token, code: r.code };
  store.set('account', account);
  $('aPass').value = ''; $('aPin').value = '';
  closeAcct();
  authTried = false; registering = false;
  join(r.code, true, { user: r.username, token: r.token });
}
$('acctGo').onclick = async () => {
  $('acctErr').textContent = '';
  const username = $('aUser').value.trim().toLowerCase(), password = $('aPass').value;
  $('acctGo').disabled = true;
  let r;
  if (acctMode === 'register') {
    registering = true;
    r = await authCall('register', { username, password, code: normalizeCode($('aCode').value), pin: $('aPin').value });
  } else r = await authCall('login', { username, password });
  $('acctGo').disabled = false;
  if (r.ok) startSession(r); else { registering = false; $('acctErr').textContent = authText(r); }
};
$('aPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('acctGo').click(); });
$('aLogout').onclick = async () => {
  const a = account;
  account = null; store.del('account'); store.del('parent');
  if (a) authCall('logout', { username: a.username, token: a.token });
  closeAcct();
  forget('');
};
$('aList').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b || !b.dataset.remove) return;
  removeTarget = b.dataset.remove;
  $('aRemPin').placeholder = 'Parental code to remove ' + removeTarget;
  $('aRemPin').classList.remove('hide'); $('aRemPin').value = ''; $('aRemPin').focus();
};
$('aRemPin').addEventListener('input', async () => {
  const pin = $('aRemPin').value;
  if (!removeTarget || !/^\d{4}$/.test(pin) || !account) return;
  if (!confirm('Remove the account "' + removeTarget + '" from this TV?')) { $('aRemPin').value = ''; return; }
  const r = await authCall('remove', { code: account.code, pin, username: removeTarget });
  $('acctErr').textContent = r.ok ? '' : authText(r);
  $('aRemPin').value = '';
  if (r.ok) {
    const gone = removeTarget; removeTarget = null; $('aRemPin').classList.add('hide');
    if (gone === account.username) { account = null; store.del('account'); store.del('parent'); closeAcct(); forget(''); } else loadAccounts();
  }
});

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
else if (account && validCode(account.code)) join(account.code, true); // a logged-in phone finds its TV by itself
else if (saved) store.del('parent');
icons();
