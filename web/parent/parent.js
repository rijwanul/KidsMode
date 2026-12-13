import { MAX_KIDS, EMOJIS, apply as ledgerApply, cleanLedger, emptyLedger } from '../shared/ledger.js';
import { APP_V, exact, normalizeCode, validCode, formatCode, store, connect, authCall, timeLeft, clockText, brief } from '../shared/km.js';

const $ = (id) => document.getElementById(id);
const icons = () => { if (window.lucide) window.lucide.createIcons(); };
let conn = null, room = { tv: false, parents: 0, expiresAt: null };
let st = null; // the TV's latest state, with the time we received it
let connState = 'connecting';
let view = 'main'; // 'main' | 'settings' | 'usage' | 'kids'
let led = emptyLedger(); // the kids ledger, as the TV last sent it (changed at once here while the TV is off)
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
const QUEUEABLE = ['bgSave', 'bgClear', 'defSelect', 'daySelect', 'idleSelect2', 'freshOn', 'freshSelect', 'saverOn', 'saverSelect', 'saverMin', 'saverSecIn', 'saverSet', 'defMin', 'defSec', 'defSet', 'dayMin', 'daySec', 'daySet', 'freshMin', 'freshSecIn', 'freshSet', 'pinOld', 'pinNew', 'pinSave', 'stickyBox', 'changeLimit'];
function applyLocal(m) {
  if (!st || m.t !== 'config') return;
  if (m.defaultSec !== undefined) st.defaultSec = m.defaultSec;
  if (m.dailySec !== undefined) st.dailySec = m.dailySec;
  if (typeof m.idleFree === 'boolean') st.idleFree = m.idleFree;
  if (typeof m.sticky === 'boolean') st.sticky = m.sticky;
  if (typeof m.freshOn === 'boolean') st.fresh = { ...st.fresh, on: m.freshOn };
  if (typeof m.bgSound === 'string') st.bg = m.bgSound;
  if (typeof m.saverOn === 'boolean') st.saver = { ...st.saver, on: m.saverOn };
  if (m.saverSec !== undefined) st.saver = { ...st.saver, afterSec: m.saverSec };
  if (m.freshSec !== undefined) st.fresh = { ...st.fresh, afterSec: m.freshSec };
}
const send = (m) => { const ok = conn && conn.send(m); if (ok && !room.tv) applyLocal(m); return ok; };
// kids and points: the TV owns them. While it is off the room keeps the change for it, and we show it here at once.
function kidsOp(op) {
  if (!send({ t: 'kids', ...op })) return false;
  if (!room.tv) { const r = ledgerApply(led, op); if (!r.err) led = r.ledger; }
  return true;
}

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
    b.disabled = !(online || (connState === 'open' && (QUEUEABLE.includes(b.id) || b.closest('#kidsView')) && !['lbShow', 'lbStop', 'lbPlay', 'lbPause'].includes(b.id)));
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
  $('kidsView').classList.toggle('hide', showView !== 'kids');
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
  $('kidsCard').classList.toggle('hide', setupNow);
  $('kidsSummary').textContent = led.kids.length ? led.kids.map((k) => k.emoji + ' ' + k.points).join('   ') : 'Give points, see the leaderboard on the TV';
  if (view === 'kids') renderKids();

  // settings
  if (s && s.saver) { if (document.activeElement !== $('saverOn')) $('saverOn').checked = !!s.saver.on; paintSel($('saverSelect'), s.saver.afterSec); $('saverFields').classList.toggle('hide', !s.saver.on); }
  if (s && s.fresh) { if (document.activeElement !== $('freshOn')) $('freshOn').checked = !!s.fresh.on; paintSel($('freshSelect'), s.fresh.afterSec); $('freshFields').classList.toggle('hide', !s.fresh.on); }
  if (s) { paintSel($('defSelect'), s.defaultSec || 0); paintSel($('daySelect'), s.dailySec || 0); setSelect($('idleSelect2'), s.idleFree ? 'free' : 'locked'); }
  if (s && document.activeElement !== $('bgIn')) $('bgIn').value = s.bg || '';
  $('stickyRow').classList.toggle('hide', !(s && s.app));
  $('releaseP').classList.toggle('hide', !(s && s.app));
  if (s && document.activeElement !== $('stickyBox')) $('stickyBox').checked = s.sticky !== false;
  if (s) $('stickyBox').disabled = unlocked || connState !== 'open';
  $('pinState').textContent = !s ? '' : s.pinSet ? 'A code is set. Enter the current code to change it.' : 'No code yet. Set one to use Unlock.';
  $('pinOld').classList.toggle('hide', !(s && s.pinSet));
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
$('kidsBtn').onclick = () => { view = 'kids'; render(); window.scrollTo(0, 0); };
$('kidsBack').onclick = () => { view = 'main'; render(); window.scrollTo(0, 0); };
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
$('fxSel').onchange = () => { $('emojiInput').classList.toggle('hide', $('fxSel').value !== 'emoji'); if ($('fxSel').value === 'emoji') $('emojiInput').focus(); };
$('sendBtn').onclick = () => {
  $('boardMsg').textContent = '';
  const text = $('msgInput').value.trim();
  if (!text) { $('boardMsg').textContent = 'Type a message first.'; return; }
  const effect = $('fxSel').value;
  send({ t: 'board', kind: 'general', text, keep: $('keepBox').checked, random: $('randBox').checked, effect, emojis: effect === 'emoji' ? $('emojiInput').value : '' });
  $('msgInput').value = '';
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
      else if (m.t === 'ledger') { const { t, ...rest } = m; led = cleanLedger(rest); }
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

// ---- Rewards and kids ---------------------------------------------------------------------------
let kidTab = 'kids', selKid = 'all', editing = null, ekEmoji = '', undoInfo = null, undoTimer = null, logFilter = 'all', kidsKey = '';
const kidById = (id) => led.kids.find((k) => k.id === id);
const sayKid = (t, cls = '') => { $('kidMsg').textContent = t; $('kidMsg').className = 'small center ' + cls; };
const errText = { name: 'Type a name.', full: 'Up to ' + MAX_KIDS + ' kids.', exists: 'That name is taken.', emoji: 'Pick one emoji.', no_kid: 'That kid is gone.', delta: 'Enter a number from 1 to 9999.' };
function renderKids() {
  for (const b of $('kidsTabs').children) b.classList.toggle('on', b.dataset.tab === kidTab);
  $('tabKids').classList.toggle('hide', kidTab !== 'kids' || !!editing);
  $('editKid').classList.toggle('hide', !editing);
  $('tabLb').classList.toggle('hide', kidTab !== 'lb');
  $('tabLog').classList.toggle('hide', kidTab !== 'log');
  // a quick signature, so typing in a field is never interrupted by the one-second redraw
  const key = JSON.stringify([kidTab, !!editing, selKid, led.kids, led.lb, led.log.length && led.log[0].i, led.log.filter((e) => e.x).length, logFilter, !!(st && st.board && st.board.leftMs)]);
  if (key === kidsKey) return;
  kidsKey = key;
  if (selKid !== 'all' && !kidById(selKid)) selKid = 'all';
  const tiles = $('kidTiles'); tiles.innerHTML = '';
  const tile = (id, em, nm, pt, cls = '') => {
    const d = document.createElement('div'); d.className = 'tile ' + cls + (selKid === id ? ' on' : ''); d.dataset.kid = id;
    d.innerHTML = '<span class="em"></span><span class="nm"></span><span class="pt"></span>';
    d.children[0].textContent = em; d.children[1].textContent = nm; d.children[2].textContent = pt;
    if (id !== 'all' && id !== '+') { const e = document.createElement('button'); e.className = 'ed'; e.dataset.edit = id; e.textContent = 'edit'; e.setAttribute('aria-label', 'Edit ' + nm); d.append(e); }
    tiles.append(d);
  };
  if (led.kids.length) tile('all', '👨‍👩‍👧', 'Everyone', led.kids.reduce((a, k) => a + k.points, 0) + ' in all');
  for (const k of led.kids) tile(k.id, k.emoji, k.name, k.points + (Math.abs(k.points) === 1 ? ' point' : ' points'));
  if (led.kids.length < MAX_KIDS) tile('+', '➕', 'Add kid', '', 'add');
  $('kidSel').textContent = led.kids.length ? 'Giving points to ' + (selKid === 'all' ? 'everyone' : kidById(selKid).name) : 'Add your first kid to start.';
  $('presets').classList.toggle('hide', !led.kids.length);
  // leaderboard tab
  for (const b of $('looks').children) b.classList.toggle('on', b.dataset.look === led.lb.look);
  if (document.activeElement !== $('lbKeep')) $('lbKeep').checked = !!led.lb.keep;
  if (document.activeElement !== $('lbSound')) $('lbSound').checked = !!led.lb.sound;
  const lk = $('lbKids'); lk.innerHTML = '';
  for (const k of led.kids) {
    const b = document.createElement('button'); b.className = 'chip' + (led.lb.hidden.includes(k.id) ? '' : ' on'); b.dataset.vis = k.id; b.textContent = k.emoji + ' ' + k.name; lk.append(b);
  }
  if (document.activeElement !== $('lbPraise')) $('lbPraise').value = led.lb.praise.join('\n');
  if (document.activeElement !== $('lbVideo')) $('lbVideo').value = led.lb.video || '';
  $('lbShow').textContent = st && st.board && st.board.leftMs ? 'Showing now. Show again for ' + led.lb.showSec + ' seconds' : 'Show now for ' + led.lb.showSec + ' seconds';
  // activity tab
  const sel = $('logKid'); const cur = logFilter; sel.innerHTML = '';
  const o0 = document.createElement('option'); o0.value = 'all'; o0.textContent = 'Everyone'; sel.append(o0);
  for (const k of led.kids) { const o = document.createElement('option'); o.value = k.id; o.textContent = k.emoji + ' ' + k.name; sel.append(o); }
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : 'all';
  const list = $('logList'); list.innerHTML = '';
  const items = led.log.filter((e) => logFilter === 'all' || e.k === logFilter);
  if (!items.length) list.innerHTML = '<p class="muted small">Nothing yet. Points you give show up here.</p>';
  let day = '';
  for (const e of items) {
    const dt = new Date(e.t), dk = dt.toDateString();
    if (dk !== day) { day = dk; const h = document.createElement('div'); h.className = 'logday'; h.textContent = dk === new Date().toDateString() ? 'Today' : dt.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); list.append(h); }
    const r = document.createElement('div'); r.className = 'logrow' + (e.x ? ' undone' : '');
    r.innerHTML = '<span class="em"></span><span class="mid"><b></b><br><span class="muted small"></span></span><span class="d"></span>';
    r.children[0].textContent = e.e; r.children[1].children[0].textContent = e.n;
    r.children[1].children[2].textContent = (e.r ? e.r + ' - ' : '') + dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const d = r.children[2]; d.textContent = (e.d > 0 ? '+' : '') + e.d; d.className = 'd ' + (e.d > 0 ? 'pos' : 'neg');
    if (!e.x && !e.u) { const u = document.createElement('button'); u.className = 'link'; u.dataset.undo = e.i; u.textContent = 'Undo'; r.append(u); }
    list.append(r);
  }
}
function giveTo(delta) {
  if (!led.kids.length) return;
  const reason = $('whyIn').value.trim();
  const target = selKid;
  const before = target === 'all' ? led.kids.map((k) => [k.id, k.points]) : [[target, (kidById(target) || {}).points]];
  const lastLog = led.log.length ? led.log[0].i : 0;
  const ok = kidsOp({ op: 'award', id: target, delta, reason, show: $('showOnTv').checked });
  if (!ok) { sayKid('The TV is not connected.', 'bad'); return; }
  const who = target === 'all' ? 'everyone' : kidById(target).name;
  sayKid((delta > 0 ? '+' : '') + delta + ' for ' + who + (room.tv ? '' : ' (the TV gets it when it is back on)'));
  // Undo for 5 seconds: reverse each new log line (known when the TV is off; otherwise by a reversing award)
  clearTimeout(undoTimer);
  undoInfo = { id: target, delta, reason };
  $('undoBtn').classList.remove('hide'); $('undoBtn').textContent = 'Undo ' + (delta > 0 ? '+' : '') + delta + ' for ' + who;
  undoTimer = setTimeout(() => { undoInfo = null; $('undoBtn').classList.add('hide'); }, 5000);
  void before; void lastLog;
}
$('presets').onclick = (e) => { const b = e.target.closest('button'); if (b) giveTo(+b.dataset.d); };
const customGo = (sign) => {
  const n = Math.round(Math.abs(Number($('customIn').value)));
  if (!n || n > 9999) { sayKid(errText.delta, 'bad'); return; }
  giveTo(sign * n); $('customIn').value = '';
};
$('customPlus').onclick = () => customGo(1);
$('customMinus').onclick = () => customGo(-1);
$('undoBtn').onclick = () => {
  if (!undoInfo) return;
  const u = undoInfo; undoInfo = null; clearTimeout(undoTimer); $('undoBtn').classList.add('hide');
  // newest log lines for this award, not yet undone
  const n = u.id === 'all' ? led.kids.length : 1;
  const ids = led.log.filter((e) => !e.x && !e.u && e.d === u.delta).slice(0, n).map((e) => e.i);
  if (!ids.length) { kidsOp({ op: 'award', id: u.id, delta: -u.delta, reason: 'Undo', show: false }); sayKid('Undone.'); return; }
  for (const i of ids) kidsOp({ op: 'undo', logId: i });
  sayKid('Undone.');
};
$('kidTiles').onclick = (e) => {
  const ed = e.target.closest('[data-edit]');
  if (ed) { openEdit(ed.dataset.edit); return; }
  const t = e.target.closest('[data-kid]');
  if (!t) return;
  if (t.dataset.kid === '+') { openEdit(null); return; }
  selKid = t.dataset.kid; sayKid(''); renderKids();
};
$('kidsTabs').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; kidTab = b.dataset.tab; editing = null; render(); };
function openEdit(id) {
  editing = id || 'new';
  const k = id ? kidById(id) : null;
  $('ekName').value = k ? k.name : ''; ekEmoji = k ? k.emoji : ''; $('ekEmojiIn').value = ''; $('ekPraise').value = k ? k.praise || '' : ''; $('ekMsg').textContent = '';
  $('ekReset').classList.toggle('hide', !k); $('ekRemove').classList.toggle('hide', !k);
  $('ekEmoji').textContent = ekEmoji || '➕';
  paintGrid(); kidsKey = ''; render();
}
function paintGrid() {
  const used = new Set(led.kids.filter((k) => k.id !== editing).map((k) => k.emoji));
  $('ekGrid').innerHTML = '';
  for (const em of EMOJIS) {
    const b = document.createElement('button'); b.textContent = em; b.dataset.em = em; b.className = em === ekEmoji ? 'on' : ''; b.style.opacity = used.has(em) ? '.35' : '1'; $('ekGrid').append(b);
  }
}
$('ekGrid').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; ekEmoji = b.dataset.em; $('ekEmoji').textContent = ekEmoji; $('ekEmojiIn').value = ''; paintGrid(); };
$('ekEmojiIn').oninput = () => { const v = $('ekEmojiIn').value.trim(); if (v) { ekEmoji = v; $('ekEmoji').textContent = v; paintGrid(); } };
$('ekCancel').onclick = () => { editing = null; kidsKey = ''; render(); };
$('ekSave').onclick = () => {
  const name = $('ekName').value.trim();
  if (!name) { $('ekMsg').textContent = errText.name; return; }
  const op = editing === 'new' ? { op: 'add', name, ...(ekEmoji ? { emoji: ekEmoji } : {}) } : { op: 'edit', id: editing, name, emoji: ekEmoji, praise: $('ekPraise').value };
  if (editing === 'new' && led.kids.length >= MAX_KIDS) { $('ekMsg').textContent = errText.full; return; }
  if (led.kids.some((k) => k.id !== editing && k.name.toLowerCase() === name.toLowerCase())) { $('ekMsg').textContent = errText.exists; return; }
  if (!kidsOp(op)) { $('ekMsg').textContent = 'The TV is not connected.'; return; }
  if (editing === 'new' && ekEmoji === '') { /* the TV picks a free emoji */ }
  editing = null; kidsKey = ''; render();
};
$('ekReset').onclick = () => { if (confirm('Set ' + $('ekName').value + ' back to 0 points?')) { kidsOp({ op: 'reset', id: editing }); editing = null; kidsKey = ''; render(); } };
$('ekRemove').onclick = () => { if (confirm('Remove ' + $('ekName').value + ' and their points?')) { kidsOp({ op: 'remove', id: editing }); editing = null; kidsKey = ''; render(); } };
// leaderboard settings
$('looks').onclick = (e) => { const b = e.target.closest('button'); if (b) kidsOp({ op: 'lb', look: b.dataset.look }); render(); };
$('lbKeep').onchange = () => { kidsOp({ op: 'lb', keep: $('lbKeep').checked }); render(); };
$('lbSound').onchange = () => { kidsOp({ op: 'lb', sound: $('lbSound').checked }); render(); };
$('lbKids').onclick = (e) => {
  const b = e.target.closest('[data-vis]'); if (!b) return;
  const hidden = led.lb.hidden.includes(b.dataset.vis) ? led.lb.hidden.filter((x) => x !== b.dataset.vis) : [...led.lb.hidden, b.dataset.vis];
  kidsOp({ op: 'lb', hidden }); render();
};
$('lbShow').onclick = () => send({ t: 'lbshow', sec: led.lb.showSec });
$('lbPlay').onclick = () => send({ t: 'lbvideo', op: 'play' });
$('lbPause').onclick = () => send({ t: 'lbvideo', op: 'pause' });
$('lbStop').onclick = () => send({ t: 'lbstop' });
$('lbSave').onclick = () => {
  const praise = $('lbPraise').value.split('\n').map((x) => x.trim()).filter(Boolean);
  kidsOp({ op: 'lb', praise, video: $('lbVideo').value.trim() });
  $('lbMsg').textContent = 'Saved.'; render();
};
$('logKid').onchange = () => { logFilter = $('logKid').value; kidsKey = ''; render(); };
$('logList').onclick = (e) => { const b = e.target.closest('[data-undo]'); if (b) { kidsOp({ op: 'undo', logId: +b.dataset.undo }); kidsKey = ''; render(); } };

// ---- background sound ----------------------------------------------------------------------------
const saveBg = (v) => {
  if (v && !/^https?:\/\/\S+$/i.test(v)) { $('bgMsg').textContent = 'Enter a link that starts with https://'; return; }
  if (!send({ t: 'config', bgSound: v })) { $('bgMsg').textContent = 'The TV is not connected.'; return; }
  $('bgMsg').textContent = v ? 'Saved.' : 'Removed.'; if (!v) $('bgIn').value = '';
};
$('bgSave').onclick = () => saveBg($('bgIn').value.trim());
$('bgClear').onclick = () => saveBg('');
