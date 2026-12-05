import { TTL_MS, randomCode, randomKey, formatCode, store, connect, timeLeft } from '../shared/km.js';

const $ = (id) => document.getElementById(id);
const MARGIN = 5 * 60 * 1000; // pick a new code a little before the server's 24 hours end
let conn = null, room = { tv: false, parents: 0, expiresAt: null };

$('site').textContent = location.host + location.pathname.replace(/tv\/?$/, '');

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
function setStatus(text, cls) { $('status').textContent = text; $('status').className = 'pill ' + (cls || ''); }
function render() {
  const n = room.parents;
  if (n > 0) setStatus(n === 1 ? '1 parent connected' : n + ' parents connected', 'ok');
  if (room.expiresAt) $('meta').textContent = 'This code works for ' + timeLeft(room.expiresAt - Date.now());
}

function start() {
  if (conn) conn.close();
  const s = session();
  $('code').textContent = formatCode(s.code);
  conn = connect({ code: s.code, role: 'tv', key: s.key }, {
    onState(st) {
      if (st === 'open') { setStatus('Waiting for a parent…'); conn.send({ t: 'state', screen: 'home' }); }
      else setStatus(st === 'connecting' ? 'Connecting…' : 'Reconnecting…', 'bad');
    },
    onMessage(m) {
      if (m.t === 'room') { room = m; render(); }
      else if (m.t === 'poke') { log('Poke from a parent'); conn.send({ t: 'poked', at: Date.now() }); }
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

start();
setInterval(() => { if (Date.now() - (store.get('tv')?.createdAt || 0) > TTL_MS - MARGIN) start(); else render(); }, 30000);
