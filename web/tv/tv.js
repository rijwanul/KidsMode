import { TTL_MS, randomCode, randomKey, formatCode, store, connect, timeLeft } from '../shared/km.js';
import { createController } from './controller.js';
import { createPlayer } from './player.js';

const $ = (id) => document.getElementById(id);
const MARGIN = 5 * 60 * 1000; // pick a new code a little before the server's 24 hours end
let conn = null, room = { tv: false, parents: 0, expiresAt: null };

$('site').textContent = location.host + location.pathname.replace(/tv\/?$/, '');
document.addEventListener('keydown', (e) => e.preventDefault(), true); // the remote cannot skip anything

// ---- pairing -------------------------------------------------------------------------------
function newSession() {
  const s = { code: randomCode(), key: randomKey(), createdAt: Date.now() };
  store.set('tv', s);
  return s;
}
function session() {
  const s = store.get('tv');
  return s && Date.now() - s.createdAt < TTL_MS - MARGIN ? s : newSession();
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
}
function setStatus(text, cls) { $('status').textContent = text; $('status').className = 'pill ' + (cls || ''); }
function renderRoom() {
  const n = room.parents;
  if (n > 0) setStatus(n === 1 ? '1 parent connected' : n + ' parents connected', 'ok');
  if (room.expiresAt) $('meta').textContent = 'This code works for ' + timeLeft(room.expiresAt - Date.now());
}

// ---- screens -------------------------------------------------------------------------------
function render(s) {
  $('home').classList.toggle('hide', s.screen !== 'home');
  $('stage').classList.toggle('hide', s.screen !== 'playing');
  $('timesup').classList.toggle('hide', s.screen !== 'timesup');
  renderBadge(s);
}
const icons = () => { if (window.lucide) window.lucide.createIcons(); };
function renderBadge(s) {
  const b = $('badge');
  if (s.screen !== 'playing' || !s.timer) { b.classList.add('hide'); return; }
  b.innerHTML = '<i data-lucide="timer"></i> ';
  b.append(timeLeft(s.timer.leftMs) + ' left');
  icons();
  b.classList.remove('hide');
}

const player = createPlayer($('player'), {
  onError: (code) => controller.playerError(code),
  onState: (st) => controller.playerState(st),
});
const controller = createController({
  loadSaved: () => store.get('tvstate'),
  save: (s) => store.set('tvstate', s),
  send: (m) => { render(m); if (conn) conn.send(m); },
  player,
  isApp: () => !!window.KidsModeApp, // injected by the Android TV app, only into pages from our own site
  kiosk: (op) => window.KidsModeApp.postMessage(op),
});

// ---- connection ----------------------------------------------------------------------------
function start() {
  if (conn) conn.close();
  const s = session();
  $('code').textContent = formatCode(s.code);
  drawQr(s.code);
  conn = connect({ code: s.code, role: 'tv', key: s.key }, {
    onState(st) {
      if (st === 'open') { setStatus('Waiting for a parent…'); controller.publish(); }
      else setStatus(st === 'connecting' ? 'Connecting…' : 'Reconnecting…', 'bad');
    },
    onMessage(m) {
      if (m.t === 'room') { room = m; renderRoom(); }
      else controller.handle(m);
    },
    onFatal(code, reason) {
      if (code === 4002) { setStatus('Another TV window took over', 'bad'); return; }
      // code taken, key rejected or 24 hours over: start again with a new code
      log('New code (' + reason + ')');
      newSession();
      start();
    },
  });
}

render(controller.snapshot()); // after a restart: show time's up again if it is still on
start();
setInterval(() => {
  controller.tick();
  renderBadge(controller.snapshot());
  if (Date.now() - (store.get('tv')?.createdAt || 0) > TTL_MS - MARGIN) start(); else renderRoom();
}, 1000);
