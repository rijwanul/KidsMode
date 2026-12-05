import { TTL_MS, normalizeCode, validCode, formatCode, store, connect, timeLeft } from '../shared/km.js';

const $ = (id) => document.getElementById(id);
let conn = null, room = { tv: false, parents: 0, expiresAt: null }, shownCode = '';

function log(text) {
  const li = document.createElement('li');
  li.textContent = new Date().toLocaleTimeString() + '  ' + text;
  $('log').prepend(li);
  while ($('log').children.length > 20) $('log').lastChild.remove();
}
function show(paired) { $('join').classList.toggle('hide', paired); $('paired').classList.toggle('hide', !paired); }
function render() {
  $('tvPill').textContent = room.tv ? 'TV online' : 'TV offline';
  $('tvPill').className = 'pill ' + (room.tv ? 'ok' : 'bad');
  $('parentsPill').textContent = room.parents + (room.parents === 1 ? ' parent' : ' parents') + ' connected';
  if (room.expiresAt) $('meta').textContent = 'Paired for another ' + timeLeft(room.expiresAt - Date.now());
}
function forget(message) {
  if (conn) conn.close();
  conn = null;
  store.del('parent');
  show(false);
  $('err').textContent = message || '';
}

function join(code, firstTime) {
  if (conn) conn.close();
  shownCode = code;
  $('codeShown').textContent = formatCode(code);
  conn = connect({ code, role: 'parent' }, {
    onState(st) {
      if (st !== 'open') { $('tvPill').textContent = st === 'connecting' ? 'Connecting…' : 'Reconnecting…'; $('tvPill').className = 'pill bad'; }
    },
    onMessage(m) {
      if (m.t === 'room') {
        if (firstTime) { store.set('parent', { code, pairedAt: Date.now(), expiresAt: m.expiresAt }); firstTime = false; }
        room = m; show(true); render();
      } else if (m.t === 'poked') log('The TV answered');
      else if (m.t === 'state') log('TV screen: ' + (m.screen || 'unknown'));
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
$('pokeBtn').onclick = () => { log(conn && conn.send({ t: 'poke' }) ? 'Poked the TV…' : 'Not connected yet'); };
$('forgetBtn').onclick = () => forget('');
setInterval(render, 30000);

// pairing lasts up to 24 hours: come back without typing the code again
const saved = store.get('parent');
if (saved && validCode(saved.code) && saved.expiresAt > Date.now()) join(saved.code, false);
else if (saved) store.del('parent');
