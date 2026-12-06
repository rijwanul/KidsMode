// KidsMode shared client: pairing codes, local storage and a WebSocket that reconnects by itself.
export const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0 O 1 I
// bump when the TV page and the phone page must be updated together (the TV reloads itself, the phone warns)
export const APP_V = 10;
export const TTL_MS = 24 * 60 * 60 * 1000;
export const OWNED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const FATAL = { 4001: 'code_taken', 4002: 'replaced', 4003: 'bad_key', 4004: 'no_tv', 4005: 'login_required', 4009: 'room_full', 4010: 'expired' };

const PROD = 'wss://user123gen.rijwanul-hoque.workers.dev/km/ws/';

// On localhost only, ?api=ws://localhost:8787 points the page at a local worker.
export function apiBase() {
  const l = location;
  if (l.hostname === 'localhost' || l.hostname === '127.0.0.1') {
    const q = new URLSearchParams(l.search).get('api');
    if (q) return q.replace(/\/$/, '') + '/km/ws/';
  }
  return PROD;
}

// HTTP side of the same worker: https://<worker>/km/auth/<path>
export function authBase() {
  return apiBase().replace(/^ws/, 'http').replace(/\/km\/ws\/$/, '/km/auth/');
}
// POST JSON to the account endpoints; always resolves to {ok, status, ...body} (never throws)
export async function authCall(path, data) {
  try {
    const res = await fetch(authBase() + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data || {}) });
    let body = {};
    try { body = await res.json(); } catch { /* no body */ }
    return { status: res.status, ...body, ok: !!body.ok };
  } catch {
    return { ok: false, status: 0, error: 'network' };
  }
}

function randomFrom(chars, n) {
  const out = [];
  const buf = new Uint32Array(n);
  crypto.getRandomValues(buf);
  for (const v of buf) out.push(chars[v % chars.length]);
  return out.join('');
}
export const randomCode = () => randomFrom(ALPHABET, 6);
export const randomKey = () => randomFrom('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 32);
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const validCode = (s) => /^[A-HJ-NP-Z2-9]{6}$/.test(s);
export const formatCode = (c) => c.slice(0, 3) + ' ' + c.slice(3);

// every key is prefixed: this origin is shared with other projects
export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('km_' + k)); } catch { return null; } },
  set(k, v) { localStorage.setItem('km_' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('km_' + k); },
};

export function timeLeft(ms) {
  if (ms <= 0) return '0m';
  const m = Math.ceil(ms / 60000);
  return m >= 60 ? Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm' : m + 'm';
}

// 1:05 or 1:02:03 - a countdown with seconds
export function clockText(ms) {
  const s = Math.ceil(Math.max(0, ms) / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0');
}

// "30 minutes", "2 hours 15 minutes", "45 seconds" - for sentences
export function spoken(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), r = sec % 60;
  const p = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const parts = [];
  if (h) parts.push(p(h, 'hour'));
  if (m) parts.push(p(m, 'minute'));
  if (r && !h) parts.push(p(r, 'second'));
  return parts.length ? parts.join(' ') : '0 minutes';
}
// every part, for settings: "1h 30m 15s"
export function exact(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), r = sec % 60;
  return [h && h + 'h', m && m + 'm', r && r + 's'].filter(Boolean).join(' ') || '0m';
}
// "30m", "2h 15m", "45s" - for small labels
export function brief(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), r = sec % 60;
  return [h && h + 'h', m && m + 'm', r && !h && r + 's'].filter(Boolean).join(' ') || '0m';
}

// connect({code, role, key}, {onState, onMessage, onFatal}) -> { send(obj), close() }
// onState: 'connecting' | 'open' | 'reconnecting'. onFatal(code, reason) ends the connection for good.
export function connect({ code, role, key, user, token }, { onState = () => {}, onMessage = () => {}, onFatal = () => {} }) {
  let ws = null, stopped = false, attempt = 0, retryTimer = 0, pingTimer = 0, pongTimer = 0;

  const url = () => apiBase() + code + '?role=' + role + (role === 'tv' ? '&k=' + encodeURIComponent(key) : user ? '&u=' + encodeURIComponent(user) : '');

  function clearTimers() { clearTimeout(retryTimer); clearInterval(pingTimer); clearTimeout(pongTimer); }

  function open() {
    if (stopped) return;
    clearTimers();
    onState(attempt === 0 ? 'connecting' : 'reconnecting');
    // the login token travels as a sub-protocol, not in the address, so it never lands in logs
    const sock = (ws = token && user ? new WebSocket(url(), ['km.v1', 'tok.' + token]) : new WebSocket(url()));
    sock.onopen = () => {
      attempt = 0;
      onState('open');
      // keep-alive: the server answers the text "ping" with "pong"; no answer means the link is dead
      pingTimer = setInterval(() => {
        if (sock.readyState !== 1) return;
        sock.send('ping');
        clearTimeout(pongTimer);
        pongTimer = setTimeout(() => sock.close(), 8000);
      }, 25000);
    };
    sock.onmessage = (e) => {
      if (e.data === 'pong') { clearTimeout(pongTimer); return; }
      try { onMessage(JSON.parse(e.data)); } catch { /* ignore junk */ }
    };
    sock.onclose = (e) => {
      if (sock !== ws) return;
      clearTimers();
      if (stopped) return;
      if (FATAL[e.code]) { stopped = true; onFatal(e.code, FATAL[e.code]); return; }
      attempt++;
      onState('reconnecting');
      retryTimer = setTimeout(open, Math.min(15000, 1000 * 2 ** Math.min(attempt, 4)));
    };
    sock.onerror = () => {};
  }

  // a phone that slept, or a network that came back: do not wait for the timer
  function wake() { if (!stopped && (!ws || ws.readyState > 1)) { clearTimeout(retryTimer); open(); } }
  addEventListener('online', wake);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

  open();
  return {
    send(obj) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(obj)); return true; } return false; },
    close() { stopped = true; clearTimers(); if (ws) ws.close(); },
  };
}
