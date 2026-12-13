import { APP_V, TTL_MS, OWNED_TTL_MS, randomCode, randomKey, formatCode, store, connect, timeLeft, clockText, spoken, brief } from '../shared/km.js';
import { celebrateSound, effect, nudgeChime, sadSound } from './fx.js';
import { createController } from './controller.js';
import { boardKids, praiseFor, youtubeOf } from '../shared/ledger.js';

const $ = (id) => document.getElementById(id);
const MARGIN = 5 * 60 * 1000; // pick a new code a little before the server's 24 hours end
let conn = null, room = { tv: false, parents: 0, expiresAt: null };

$('site').textContent = location.host + location.pathname.replace(/tv\/?$/, '');
// the remote cannot skip anything; only the first-run setup screen may use the arrow keys and OK
document.addEventListener('keydown', (e) => {
  e.preventDefault();
  if (keeping) { hideOverlays(); return; } // a message set to "keep open" closes on any remote button
  if (!$('updateRow').classList.contains('hide') && $('setup').classList.contains('hide') && (e.key === 'Enter' || e.keyCode === 23 || e.keyCode === 66)) { $('updateBtn').click(); return; }
  if ($('setup').classList.contains('hide')) return;
  const btns = [...document.querySelectorAll('#setup button:not(:disabled)')];
  const i = btns.indexOf(document.activeElement);
  // some TV remotes send no e.key for the arrows, only the old key codes
  const k = e.key === 'ArrowUp' || e.keyCode === 19 ? 'up' : e.key === 'ArrowDown' || e.keyCode === 20 ? 'down'
    : e.key === 'ArrowLeft' || e.keyCode === 21 ? 'left' : e.key === 'ArrowRight' || e.keyCode === 22 ? 'right'
    : e.key === 'Enter' || e.keyCode === 23 || e.keyCode === 66 ? 'ok' : '';
  if (k === 'ok') { if (i >= 0) btns[i].click(); return; }
  if (!k) return;
  if (i < 0) { if (btns[0]) btns[0].focus(); return; }
  if (k === 'right') (btns[i + 1] || btns[0]).focus();
  else if (k === 'left') (btns[i - 1] || btns[btns.length - 1]).focus();
  else { // up and down move to the nearest button in the row above or below
    const r = btns[i].getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let best = null, bd = Infinity;
    for (const b of btns) {
      const q = b.getBoundingClientRect(), qy = q.top + q.height / 2;
      if (k === 'down' ? qy <= cy + 4 : qy >= cy - 4) continue;
      const d = Math.abs(qy - cy) * 4 + Math.abs(q.left + q.width / 2 - cx); // the nearest row first, then the nearest column
      if (d < bd) { bd = d; best = b; }
    }
    if (best) best.focus();
  }
}, true);

// ---- pairing -------------------------------------------------------------------------------
function newSession() {
  const s = { code: randomCode(), key: randomKey(), createdAt: Date.now() };
  store.set('tv', s);
  return s;
}
const ttlOf = (s) => (s && s.owned ? OWNED_TTL_MS : TTL_MS);
function session() {
  const s = store.get('tv');
  return s && Date.now() - s.createdAt < ttlOf(s) - MARGIN ? s : newSession();
}
function log(text) {
  const li = document.createElement('li');
  li.textContent = new Date().toLocaleTimeString() + '  ' + text;
  $('log').prepend(li);
  while ($('log').children.length > 20) $('log').lastChild.remove();
}
// A QR code that opens the parent page with this TV's code filled in
function drawQr(code) {
  const box = $('qr');
  if (!window.qrcode) { box.classList.add('hide'); return; }
  const url = location.origin + location.pathname.replace(/tv\/?$/, 'parent/') + '?code=' + code;
  const qr = window.qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  box.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  box.classList.remove('hide');
  $('setupQr').innerHTML = box.innerHTML; // the same code on the setup screen
}
function setStatus(text, cls) { $('status').textContent = text; $('status').className = 'pill ' + (cls || ''); }
function renderRoom() {
  const n = room.parents;
  if (n > 0) setStatus(n === 1 ? '1 parent connected' : n + ' parents connected', 'ok');
  // a TV that belongs to accounts keeps its code for 30 days after the last visit
  const s = store.get('tv');
  if (s && !!s.owned !== !!room.owned) store.set('tv', { ...s, owned: !!room.owned });
  if (room.owned) $('ownedNote').textContent = 'This TV has accounts: log in on your phone.'; else $('ownedNote').textContent = '';
  if (room.expiresAt) $('meta').textContent = 'This code works for ' + timeLeft(room.expiresAt - Date.now());
}

// ---- screens -------------------------------------------------------------------------------
let selDef = 0, selDay = 0, pinTyped = '';
function paintSetup() {
  for (const b of document.querySelectorAll('#dayRow button')) b.classList.toggle('sel', +b.dataset.day === selDay);
  $('pinDots').textContent = [0, 1, 2, 3].map((i) => (i < pinTyped.length ? '*' : '-')).join(' ');
  for (const b of document.querySelectorAll('#defRow button')) b.classList.toggle('sel', +b.dataset.def === selDef);
}
$('defRow').onclick = (e) => { const b = e.target.closest('button'); if (b) { selDef = +b.dataset.def; paintSetup(); } };
$('dayRow').onclick = (e) => { const b = e.target.closest('button'); if (b) { selDay = +b.dataset.day; paintSetup(); } };
$('pinRow').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.clear) pinTyped = '';
  else if (pinTyped.length < 4) pinTyped += b.dataset.digit;
  paintSetup();
};
$('setupDone').onclick = () => {
  controller.handle({ t: 'config', done: true, defaultSec: selDef, dailySec: selDay });
  if (pinTyped.length === 4) controller.handle({ t: 'pin', pin: pinTyped });
  pinTyped = '';
};

// ---- greeting, extra time, rewards and messages (shown on top of whatever is on screen) ----------------------
const KEEP_MAX_MS = 60 * 60 * 1000; // "keep open" ends by itself after an hour if nobody presses a key
let overlayTimer = 0, stopFx = null, keeping = false;
// When the app is stepped aside (the TV shows its own Home screen) a message, reward or nudge still has to be seen: ask the Android app to
// come to the front while one is up, then go back. Computed from what is on screen after a short pause, so a message replacing another
// one does not flicker.
let frontSent = 'back', frontTimer = 0;
function syncFront() {
  if (!window.KidsModeApp) return;
  clearTimeout(frontTimer);
  frontTimer = setTimeout(() => {
    const msg = !$('toast').classList.contains('hide') || !$('reward').classList.contains('hide') || !$('loss').classList.contains('hide');
    const up = msg || !$('nudge').classList.contains('hide') || (boardOn && Date.now() < boardEnd);
    // a "keep open" message closes on any remote button, so while it is up the overlay window must take the remote's keys
    const op = !up ? 'back' : keeping && msg ? 'front:keys' : 'front';
    if (op === frontSent) return;
    frontSent = op;
    window.KidsModeApp.postMessage(op);
  }, 250);
}
function hideOverlays() {
  clearTimeout(overlayTimer);
  if (stopFx) stopFx();
  stopFx = null; keeping = false;
  $('toast').classList.add('hide'); $('reward').classList.add('hide'); $('loss').classList.add('hide');
  syncFront();
}
// a different look each time: child-friendly fonts (kept in vendor/fonts), each on its own plain colour
const REWARD_LOOKS = [
  { font: 'Fredoka', bg: '#1e3a8a', color: '#ffd43b' }, { font: 'Chewy', bg: '#7c1d6f', color: '#ffe066' },
  { font: 'Bubblegum Sans', bg: '#0f766e', color: '#fff3b0' }, { font: 'Lilita One', bg: '#b45309', color: '#ffffff' },
  { font: 'Boogaloo', bg: '#4c1d95', color: '#fde68a' }, { font: 'Baloo 2', bg: '#9f1239', color: '#ffe4a3' },
];
const BN_FONTS = ['Noto Serif Bengali', 'Baloo Da 2', 'Atma', 'Galada', 'Hind Siliguri'];
let lastLook = -1;
function randomLook() {
  let i; do { i = Math.floor(Math.random() * REWARD_LOOKS.length); } while (i === lastLook);
  lastLook = i;
  return REWARD_LOOKS[i];
}
// Bengali letters and no English letters (digits and punctuation do not count)
const bengaliOnly = (t) => /[\u0980-\u09FF]/.test(t) && !/[A-Za-z]/.test(t);
const stack = (f) => "'" + f + "', 'Noto Serif Bengali', system-ui, sans-serif";
// o: {ms, keep, random, effect, emojis}
function toast(text, o = {}) {
  hideOverlays();
  const el = $('toast'), t = $('toastText');
  el.style.background = ''; t.style.fontFamily = ''; t.style.color = '';
  let font = '';
  if (bengaliOnly(text)) font = "'Noto Serif Bengali', serif";
  if (o.random) {
    const look = randomLook();
    el.style.background = look.bg; t.style.color = look.color;
    font = bengaliOnly(text) ? stack(BN_FONTS[Math.floor(Math.random() * BN_FONTS.length)]) : stack(look.font);
  }
  t.style.fontFamily = font;
  t.textContent = text;
  el.classList.remove('hide');
  syncFront();
  const ms = o.keep ? KEEP_MAX_MS : o.ms || 8000;
  keeping = !!o.keep;
  stopFx = o.effect && o.effect !== 'none' ? effect($('toastFx'), o.effect, ms, o.emojis || []) : null;
  overlayTimer = setTimeout(hideOverlays, ms);
}
function reward(name, points, keep, total) {
  hideOverlays();
  const look = randomLook();
  $('reward').style.background = look.bg;
  $('rewardText').style.fontFamily = "'" + look.font + "', system-ui, sans-serif";
  $('rewardText').style.color = look.color;
  $('rewardWho').textContent = 'Congratulations, ' + (name === 'All' ? 'everyone' : name) + '!';
  $('rewardPts').textContent = 'You have got ' + points + ' points!';
  $('rewardTot').textContent = total === null || total === undefined ? '' : 'Total: ' + total;
  $('reward').classList.remove('hide');
  syncFront();
  celebrateSound(name, points);
  const ms = keep ? KEEP_MAX_MS : 8000;
  keeping = !!keep;
  stopFx = effect($('confetti'), 'confetti', keep ? KEEP_MAX_MS : 6000);
  overlayTimer = setTimeout(hideOverlays, ms);
}
// points were added (a celebration) or taken away (a gentle, sad one)
function award(ev) {
  if (!ev.show || !ev.kids.length) return;
  const one = !ev.all && ev.kids.length === 1 ? ev.kids[0] : null;
  if (ev.delta > 0 && boardOn) { if (ev.sound !== false) celebrateSound(ev.kids[0].name, ev.delta); return; } // the board shows the +N itself
  if (ev.delta > 0) { reward(one ? one.name : 'All', ev.delta, ev.keep, one ? one.points : null); return; }
  hideOverlays();
  $('lossEmoji').textContent = one ? one.emoji : '😢';
  $('lossWho').textContent = one ? one.name : 'Everyone';
  $('lossPts').textContent = '-' + Math.abs(ev.delta) + ' points';
  $('lossWhy').textContent = ev.reason ? ev.reason : one ? 'Total: ' + one.points : '';
  $('loss').classList.remove('hide');
  syncFront();
  if (ev.sound !== false) sadSound();
  const ms = ev.keep ? KEEP_MAX_MS : 9000;
  keeping = !!ev.keep;
  overlayTimer = setTimeout(hideOverlays, ms);
}
function onEvent(ev) {
  if (ev.type === 'extended') {
    toast('Congratulations! You have ' + brief(ev.sec) + ' more to watch this time.' + (ev.remainingSec === null ? '' : ' Total remaining today: ' + brief(ev.remainingSec)));
  } else if (ev.type === 'award') award(ev);
  else if (ev.type === 'video') videoOp(ev.op);
  else if (ev.type === 'reward') reward(ev.name, ev.points, ev.keep);
  else if (ev.type === 'general') toast(ev.text, { ms: 10000, keep: ev.keep, random: ev.random, effect: ev.effect, emojis: ev.emojis }); // no sound
  else if (ev.type === 'setupdone') { // setup is finished: greet, then the default timer begins (like after a power-off)
    const plan = controller.bootPlan();
    if (plan && !plan.rest) greet(plan, () => controller.bootStart()); else controller.bootStart();
  }
}
// after a full power-off: say hello and count down from 10, then the default timer begins
const GREET_SEC = 10; // long enough to read the message
function greet(plan, done) {
  const text = plan.unlimited ? 'You can watch TV freely now' + (plan.remainingSec === null ? '.' : ' until today\'s limit (' + spoken(plan.remainingSec) + ' left).') : plan.capped ? 'You have ' + spoken(plan.remainingSec) + ' to watch TV today.'
    : 'You have ' + spoken(plan.sessionSec) + ' to watch TV now' + (plan.remainingSec === null ? '.' : ' and ' + spoken(plan.remainingSec) + ' remaining in total today.');
  $('greetText').textContent = text;
  $('greet').classList.remove('hide');
  let n = GREET_SEC;
  $('greetCount').textContent = n;
  const iv = setInterval(() => {
    n -= 1;
    if (n > 0) { $('greetCount').textContent = n; return; }
    clearInterval(iv);
    $('greet').classList.add('hide');
    done();
  }, 1000);
}


// ---- the leaderboard (a playful screen; the kids and points come from the controller's ledger) ----------------------------------
let led = null, boardEnd = 0, boardOn = false, boardSeed = 0, boardKey = '', boardShown = new Map();
const boardEls = new Map();
function onLedger(m) {
  const { t, ...rest } = m;
  const prev = led; led = rest;
  if (boardOn) drawBoard(prev); else if (typeof controller !== 'undefined') renderBoard(controller.snapshot());
}
// is the board on screen? "Show now" works over any screen but setup; "Keep visible" only on the home screen
function boardWanted(s) {
  if (!led || !s || s.screen === 'setup' || !led.kids.length) return false;
  const b = s.board || {};
  if (b.leftMs > 0) { boardEnd = Date.now() + b.leftMs; return true; }
  return !!b.keep && s.screen === 'home';
}
function renderBoard(s) {
  const want = boardWanted(s);
  if (want === boardOn) { if (want) drawBoard(led); return; }
  boardOn = want;
  $('lb').classList.toggle('hide', !want);
  if (!want) drawVideo();
  if (want) { boardSeed = Math.floor(Math.random() * 1000); boardKey = ''; boardShown = new Map(); drawBoard(null); }
  syncFront();
}
const MEDALS = ['🥇', '🥈', '🥉'];
const RANK_BG = ['linear-gradient(90deg,#f59f00,#ffd43b)', 'linear-gradient(90deg,#868e96,#ced4da)', 'linear-gradient(90deg,#c2620a,#f08c3a)'];
function countUp(el, from, to) {
  const t0 = performance.now(), dur = 900;
  const step = (n) => { const k = Math.min(1, (n - t0) / dur); el.textContent = Math.round(from + (to - from) * k); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function burst(el, delta) {
  const b = document.createElement('span'); b.className = 'lbburst ' + (delta > 0 ? 'pos' : 'neg'); b.textContent = (delta > 0 ? '+' : '') + delta;
  el.append(b); setTimeout(() => b.remove(), 1900);
  el.classList.remove('lbpop'); void el.offsetWidth; el.classList.add('lbpop');
}
// a YouTube video on the left while the board is shown (their embedded player; it needs a window of at least 200 x 200)
let videoUrl = '';
function drawVideo() {
  const box = $('lbVideo'), yt = boardOn && led ? youtubeOf(led.lb.video) : null, url = yt ? (yt.list ? 'L' + yt.list : yt.id) : '';
  box.classList.toggle('hide', !yt); $('lbRow').classList.toggle('vid', !!yt);
  if (url === videoUrl) return;
  videoUrl = url; box.innerHTML = '';
  if (!yt) return;
  const f = document.createElement('iframe');
  const q = yt.list ? 'listType=playlist&list=' + yt.list + '&loop=1' : 'playlist=' + yt.id + '&loop=1';
  f.src = 'https://www.youtube.com/embed/' + (yt.list ? '' : yt.id) + '?autoplay=1&rel=0&playsinline=1&enablejsapi=1&' + q;
  f.allow = 'autoplay; encrypted-media'; f.setAttribute('title', 'Video');
  box.append(f);
}
function videoOp(op) {
  const f = $('lbVideo').querySelector('iframe');
  if (f && f.contentWindow) f.contentWindow.postMessage(JSON.stringify({ event: 'command', func: op === 'pause' ? 'pauseVideo' : 'playVideo', args: '' }), '*');
}
function drawBoard() {
  if (!led) return;
  drawVideo();
  const look = led.lb.look;
  const body = $('lbBody');
  const vid = $('lbRow').classList.contains('vid');
  const kids = boardKids(led, look === 'ranked');
  const rowsN = vid ? (kids.length > 6 ? 2 : 1) : 0;
  if (vid) body.style.height = Math.round(innerHeight * (rowsN === 2 ? 0.3 : 0.2)) + 'px'; else body.style.height = '';
  const W = body.clientWidth || innerWidth, H = body.clientHeight || innerHeight * 0.8;
  const key = (vid ? 'strip:' : '') + look + '|' + kids.map((k) => k.id).join(',');
  const sameSet = !vid && look === 'ranked' && boardKey.startsWith('ranked|') && new Set(boardKey.slice(7).split(',')).size === kids.length && kids.every((k) => boardKey.includes(k.id));
  if (key !== boardKey && !sameSet) { body.innerHTML = ''; boardEls.clear(); }
  boardKey = key;
  body.dataset.look = look;
  if (!kids.length) { body.innerHTML = '<div class="lbnone">No kids to show yet</div>'; return; }
  if (vid) { // a strip of small tiles above the video
    const n = kids.length, cols = Math.ceil(n / rowsN), gap = 12;
    const cw = Math.min((W - gap * (cols - 1)) / cols, 300), ch = Math.min((H - gap * (rowsN - 1)) / rowsN - 10, 130);
    const left0 = (W - (cols * cw + (cols - 1) * gap)) / 2, top0 = (H - (rowsN * ch + (rowsN - 1) * gap)) / 2;
    kids.forEach((k, i) => {
      let el = boardEls.get(k.id);
      if (!el) {
        el = document.createElement('div'); el.className = 'lbcard strip';
        el.innerHTML = '<span class="em"></span><span class="nm"></span><span class="pt"></span><span class="mk"></span>';
        body.append(el); boardEls.set(k.id, el);
      }
      const r = Math.floor(i / cols), c = i % cols;
      el.style.setProperty('--cw', cw + 'px'); el.style.setProperty('--ef', ch * 0.5 + 'px'); el.style.setProperty('--tilt', (i % 2 ? 1.5 : -1.5) + 'deg');
      el.style.animationDelay = (i * 0.25) + 's';
      el.style.left = left0 + c * (cw + gap) + 'px'; el.style.top = top0 + r * (ch + gap) + 'px'; el.style.height = ch + 'px'; el.style.fontSize = ch * 0.21 + 'px';
      el.style.background = look === 'ranked' && k.rank <= 3 ? RANK_BG[k.rank - 1] : k.color; el.style.color = '#1a1040';
      el.children[0].textContent = k.emoji;
      el.children[1].textContent = k.name;
      el.children[3].textContent = look === 'ranked' ? (k.rank <= 3 ? MEDALS[k.rank - 1] : k.rank) : '';
      if (look === 'praise') { el.children[2].textContent = praiseFor(k, led.lb.praise, boardSeed); boardShown.set(k.id, k.points); }
      else setPoints(el.children[2], k, el);
    });
    return;
  }
  if (look === 'ranked') {
    const rowH = Math.min(H / kids.length - 8, 120), fs = rowH * 0.5;
    kids.forEach((k, i) => {
      let el = boardEls.get(k.id);
      if (!el) {
        el = document.createElement('div'); el.className = 'lbrow';
        el.innerHTML = '<span class="rk"></span><span class="em"></span><span class="nm"></span><span class="pt"></span>';
        body.append(el); boardEls.set(k.id, el); el.style.top = H + 'px';
      }
      el.style.height = rowH + 'px'; el.style.fontSize = fs + 'px'; el.style.top = i * (rowH + 8) + 'px';
      el.style.background = k.rank <= 3 ? RANK_BG[k.rank - 1] : '#4c3fa8';
      el.classList.toggle('first', k.rank === 1);
      el.children[0].textContent = k.rank <= 3 ? MEDALS[k.rank - 1] : k.rank;
      el.children[1].textContent = k.emoji; el.children[2].textContent = k.name;
      setPoints(el.children[3], k, el);
    });
  } else {
    const n = kids.length, cols = n <= 3 ? n : Math.ceil(n / 2), rows = Math.ceil(n / cols);
    const cw = Math.min(W / cols - 24, H / rows * 1.1), ch = Math.min(H / rows - 24, cw * 1.25);
    const left0 = (W - cols * (cw + 24) + 24) / 2, top0 = Math.max(0, (H - rows * (ch + 24) + 24) / 2);
    kids.forEach((k, i) => {
      let el = boardEls.get(k.id);
      if (!el) {
        el = document.createElement('div'); el.className = 'lbcard';
        el.innerHTML = '<span class="em"></span><span class="nm"></span><span class="pt"></span>';
        body.append(el); boardEls.set(k.id, el);
      }
      const r = Math.floor(i / cols), c = i % cols;
      el.style.setProperty('--cw', cw + 'px'); el.style.setProperty('--ef', ch * 0.4 + 'px'); el.style.setProperty('--tilt', (i % 2 ? 2.5 : -2.5) + 'deg');
      el.style.animationDelay = (i * 0.25) + 's';
      el.style.left = left0 + c * (cw + 24) + 'px'; el.style.top = top0 + r * (ch + 24) + 'px'; el.style.height = ch + 'px'; el.style.fontSize = ch * 0.14 + 'px';
      el.style.background = k.color; el.style.color = '#1a1040';
      el.children[0].textContent = k.emoji; el.children[1].textContent = k.name;
      if (look === 'praise') {
        el.children[2].className = 'pw'; el.children[2].textContent = praiseFor(k, led.lb.praise, boardSeed);
        el.children[2].style.color = '#1a1040'; el.children[2].style.fontSize = '1.1em';
        boardShown.set(k.id, k.points);
      } else setPoints(el.children[2], k, el);
    });
  }
}
// numbers count up (or down) when they change while the board is open, with a +N or -N that floats up
function setPoints(span, k, el) {
  const old = boardShown.get(k.id);
  boardShown.set(k.id, k.points);
  if (old === undefined) { span.textContent = k.points; return; }
  if (old !== k.points) { countUp(span, old, k.points); burst(el, k.points - old); } else span.textContent = k.points;
}

// ---- background sound: plays on the "Time to rest" screen, quieter under messages (a YouTube link needs its small visible player) ----
let bgUrl = '', bgEl = null, bgDuck = false;
const msgUp = () => ['toast', 'reward', 'loss', 'nudge'].some((id) => !$(id).classList.contains('hide'));
function renderBg(s) {
  const want = s.screen === 'timesup' && s.bg && !document.hidden ? s.bg : '';
  if (want !== bgUrl) {
    bgUrl = want; bgEl = null; bgDuck = false;
    const tile = $('bgTile'); tile.innerHTML = ''; tile.classList.add('hide');
    if (!want) return;
    const yt = youtubeOf(want);
    if (yt) {
      const f = document.createElement('iframe');
      const q = yt.list ? 'listType=playlist&list=' + yt.list + '&loop=1' : 'playlist=' + yt.id + '&loop=1';
      f.src = 'https://www.youtube.com/embed/' + (yt.list ? '' : yt.id) + '?autoplay=1&rel=0&playsinline=1&enablejsapi=1&' + q;
      f.allow = 'autoplay; encrypted-media'; f.setAttribute('title', 'Background sound');
      tile.append(f); tile.classList.remove('hide'); bgEl = f;
    } else {
      const a = new Audio(want); a.loop = true; a.play().catch(() => {}); bgEl = a;
    }
  }
  if (!bgEl) return;
  const duck = msgUp();
  if (duck === bgDuck && !(bgEl.nodeName === 'IFRAME' && duck && false)) return;
  bgDuck = duck;
  if (bgEl.nodeName === 'IFRAME') { if (bgEl.contentWindow) bgEl.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [duck ? 30 : 100] }), '*'); } else bgEl.volume = duck ? 0.3 : 1;
}

function render(s) {
  const wasSetup = !$('setup').classList.contains('hide');
  $('setup').classList.toggle('hide', s.screen !== 'setup');
  if (s.screen === 'setup' && !wasSetup) { paintSetup(); icons(); const f = document.querySelector('#defRow button'); if (f) f.focus(); }
  $('offNote').classList.toggle('hide', !s.offOk);
  $('home').classList.toggle('hide', s.screen !== 'home');
  $('timesup').classList.toggle('hide', s.screen !== 'timesup');
  renderBadge(s);
  renderNudge(s);
  renderBoard(s);
  renderBg(s);
}
const icons = () => { if (window.lucide) window.lucide.createIcons(); };
window.addEventListener('lucide-ready', icons); // the icon script loads without holding the page back
// Nudge Time: a window that cannot be closed from the remote; it shows the message and the seconds left
let nudgeShown = false;
function renderNudge(s) {
  const n = s.nudge, left = n && n.showLeftMs !== null && n.showLeftMs !== undefined ? n.showLeftMs : null;
  if (left === null) { if (nudgeShown) { nudgeShown = false; $('nudge').classList.add('hide'); syncFront(); } return; }
  if (!nudgeShown) {
    nudgeShown = true;
    hideOverlays();
    $('nudgeText').textContent = n.msg;
    $('nudgeText').style.fontFamily = bengaliOnly(n.msg) ? "'Noto Serif Bengali', serif" : '';
    $('nudge').classList.remove('hide');
    syncFront();
    nudgeChime();
  }
  $('nudgeCount').textContent = Math.ceil(left / 1000) + 's';
  $('nudgeBar').style.width = Math.min(100, left / (n.forSec * 10)) + '%';
}
// no remote button closes it
for (const type of ['keydown', 'keyup', 'keypress']) {
  window.addEventListener(type, (e) => { if (nudgeShown) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}
function renderBadge(s) {
  const ht = $('homeTimer');
  if (s.screen === 'home' && s.timer && !s.timer.free) { ht.textContent = 'Time left: ' + clockText(s.timer.leftMs); ht.classList.remove('hide'); }
  else ht.classList.add('hide');
}

// The Android app adds ?boot=<count> (how many times the TV has started). A new count means a full power-off since the last time.
const urlParams = new URLSearchParams(location.search);
const bootParam = urlParams.get('boot');
let isBoot = false;
if (bootParam !== null) {
  urlParams.delete('boot'); // other parameters stay
  history.replaceState(null, '', location.pathname + (urlParams.toString() ? '?' + urlParams : ''));
  if (store.get('lastBoot') !== bootParam) { store.set('lastBoot', bootParam); isBoot = true; }
}
const controller = createController({
  loadSaved: () => store.get('tvstate'),
  save: (s) => store.set('tvstate', s),
  send: (m) => { if (m.t === 'state') render(m); if (m.t === 'ledger') onLedger(m); if (conn) conn.send(m); sendAuth(); },
  boot: isBoot,
  newCode: () => { const s = newSession(); setTimeout(start, 400); return s.code; }, // let the reply reach the phones first
  reload: () => location.reload(),
  onEvent,
  isApp: () => !!window.KidsModeApp, // injected by the Android TV app, only into pages from our own site
  kiosk: (op) => window.KidsModeApp.postMessage(op),
});

// the room needs the parental code's salt + hash to check account sign-ups; send it when it is new
let sentAuth = '';
function sendAuth() {
  const a = controller.authInfo();
  if (!a || !conn || a.hash === sentAuth) return;
  if (conn.send({ t: 'auth', ...a })) sentAuth = a.hash;
}

// ---- connection ----------------------------------------------------------------------------
let connectedAt = 0;
function start() {
  if (conn) conn.close();
  const s = session();
  connectedAt = Date.now();
  if (s.owned) { s.createdAt = connectedAt; store.set('tv', s); } // the server keeps an owned room for 30 days after the TV's last visit
  $('code').textContent = formatCode(s.code);
  $('wmCode').textContent = formatCode(s.code); // a faint code on the time's up screen, so a parent can always pair a phone to unlock
  $('setupCode').textContent = formatCode(s.code);
  drawQr(s.code);
  conn = connect({ code: s.code, role: 'tv', key: s.key }, {
    onState(st) {
      if (st === 'open') { setStatus('Waiting for a parent…'); sentAuth = ''; controller.publish(); controller.publishLedger(); }
      else setStatus(st === 'connecting' ? 'Connecting…' : 'Reconnecting…', 'bad');
    },
    onMessage(m) {
      if (m.t === 'room') { room = m; renderRoom(); }
      else controller.handle(m);
    },
    onFatal(code, reason) {
      if (code === 4005) return; // phones are told; the TV itself never gets this
      if (code === 4002) { setStatus('Another TV window took over', 'bad'); return; }
      // code taken, key rejected or 24 hours over: start again with a new code
      log('New code (' + reason + ')');
      newSession();
      start();
    },
  });
}

// after a full power-off: say hello and start the default timer (or stay locked, or resume what was left; the controller decides)
if (isBoot) {
  const plan = controller.bootPlan();
  if (plan && !plan.rest) greet(plan, () => controller.bootStart()); else controller.bootStart();
}
// standby (the remote's power button): the Android app reports the screen going off and on (window.kmScreen). Without that (a browser, or an
// older app) a long gap between two ticks of this page is taken as standby. Standby counts toward a running timer; a long enough one starts fresh.
const lastBreakAt = { off: 0, saver: 0 };
function afterBreak(offMs, kind = 'off') {
  if (Date.now() - lastBreakAt[kind] < 8000) return; // the page's own check and the app's report can both fire for one break
  lastBreakAt[kind] = Date.now();
  if (!controller.afterBreak(offMs, kind)) return;
  const plan = controller.bootPlan();
  if (plan && !plan.rest) greet(plan, () => controller.bootStart()); else controller.bootStart();
}
let screenOffAt = 0, appReports = false, lastBeat = Date.now();
window.kmScreen = (state, offMs) => {
  appReports = true;
  controller.screenOff(state === 'off');
  if (state === 'off') screenOffAt = Date.now();
  else { const off = offMs > 0 ? offMs : screenOffAt ? Date.now() - screenOffAt : 0; screenOffAt = 0; lastBeat = Date.now(); if (off > 0) afterBreak(off); }
};
// the screensaver (Android's daydream) is reported by the app as 'start' and 'stop' (with how long it ran)
let saverAt = 0;
window.kmSaver = (state, ms) => {
  appReports = true;
  controller.screensaver(state === 'start');
  if (state === 'start') { saverAt = Date.now(); return; }
  const ran = ms > 0 ? ms : saverAt ? Date.now() - saverAt : 0;
  saverAt = 0; lastBeat = Date.now();
  if (ran > 0) afterBreak(ran, 'saver');
};
document.addEventListener('visibilitychange', () => { controller.tick(); renderBg(controller.snapshot()); });
render(controller.snapshot()); // after a restart: show time's up again if it is still on
start();
window.__kmOk = true; // the page is running (see the start-up check in index.html)
setInterval(() => {
  const beat = Date.now(), gap = beat - lastBeat; lastBeat = beat;
  if (!appReports && gap > 20000) afterBreak(gap); // this page was frozen (standby)
  controller.tick();
  const snap = controller.snapshot();
  renderBadge(snap);
  renderNudge(snap);
  if (boardOn && Date.now() > boardEnd && !(snap.board && snap.board.keep && snap.screen === 'home')) renderBoard({ ...snap, board: { keep: false, leftMs: 0 } }); else renderBoard(snap);
  renderBg(snap);
  const cur = store.get('tv');
  if (cur && cur.owned && Date.now() - connectedAt > 6 * 3600 * 1000) { start(); return; } // visit the room now and then so its 30 days keep rolling
  if (Date.now() - (cur?.createdAt || 0) > ttlOf(cur) - MARGIN) start(); else renderRoom();
}, 1000);

// This page can stay open for weeks inside the Android app. Now and then look for a newer version and reload (not during the greeting).
let lastReload = +sessionStorage.getItem('km_reloaded') || 0;
async function checkVersion() {
  try {
    const r = await fetch(new URL('../version.json', location.href) + '?t=' + Date.now(), { cache: 'no-store' });
    const v = (await r.json()).v;
    if (v > APP_V && Date.now() - lastReload > 10 * 60 * 1000 && $('greet').classList.contains('hide')) {
      lastReload = Date.now();
      sessionStorage.setItem('km_reloaded', String(lastReload));
      location.reload();
    }
  } catch { /* offline: try again later */ }
}
setTimeout(checkVersion, 20000);
setInterval(checkVersion, 10 * 60 * 1000);

// Keep a copy of the page on the TV, so it opens at once even when the Wi-Fi is not up yet right after power-on (see sw.js)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// ---- update app: when someone opens the app by hand from the TV's app drawer, offer a newer APK from the project's releases -------
let updateUrl = '', updateBusy = false, updateHide = 0;
function showUpdate(text, busy) {
  $('updateText').textContent = text;
  updateBusy = !!busy;
  $('updateBtn').disabled = !!busy;
  $('updateRow').classList.remove('hide');
  icons();
  if (!busy) $('updateBtn').focus();
}
window.kmOpened = async (installed) => {
  if (!(installed > 0) || !window.KidsModeApp) return;
  try {
    const r = await fetch('https://api.github.com/repos/rijwanul/KidsMode/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) return;
    const rel = await r.json();
    const n = parseInt(String(rel.tag_name || '').replace(/\D/g, ''), 10);
    const apk = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
    if (!(n > installed) || !apk) return;
    updateUrl = apk.browser_download_url;
    showUpdate('Update app (version ' + n + ')');
    clearTimeout(updateHide);
    updateHide = setTimeout(() => { if (!updateBusy) $('updateRow').classList.add('hide'); }, 120000); // only offered for a couple of minutes
  } catch { /* no connection: no offer */ }
};
window.kmUpdate = (state) => {
  if (state === 'downloading') showUpdate('Downloading the update...', true);
  else if (state === 'ready') { showUpdate('Choose Install on the next screen', true); setTimeout(() => $('updateRow').classList.add('hide'), 60000); }
  else if (state === 'allow') showUpdate('Allow KidsMode to install apps, then come back and press OK');
  else showUpdate('The update did not work. Press OK to try again');
};
$('updateBtn').onclick = () => { if (!updateBusy && updateUrl && window.KidsModeApp) window.KidsModeApp.postMessage('update:' + updateUrl); };
