// The kids, their points and the activity log. Pure functions with no DOM, shared by the TV (which owns the data) and the phone
// (which uses them to show a change at once while the TV is off). Everything that comes from outside is cleaned here.
export const MAX_KIDS = 10, NAME_LEN = 16, REASON_LEN = 60, MAX_LOG = 300, LOG_DAYS = 90, MAX_DELTA = 9999, MAX_TOTAL = 99999;
export const EMOJIS = ['🦁', '🐯', '🐼', '🐨', '🐸', '🦊', '🐰', '🐵', '🦄', '🐙', '🐳', '🦋', '🐢', '🐧', '🦉', '🐝', '🐞', '🦒', '🐘', '🐬',
  '🚀', '⚽', '🎨', '🎸', '🌈', '⭐', '🍎', '🍓', '🍉', '🍩', '🌻', '🌙', '⚡', '🔥', '🎈', '🏆', '👑', '🧸', '🎯', '🦖'];
export const COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#3bc9db', '#4dabf7', '#9775fa', '#e599f7', '#f783ac'];
export const PRAISE_DEFAULT = ['Excellent!', 'Amazing!', 'MashaAllah!', 'Alhamdulillah!', 'Great job!'];
export const LOOKS = ['ranked', 'cards', 'praise'];
const PRAISE_MAX = 12, PRAISE_LEN = 24, VIDEO_LEN = 200, SHOW_MAX = 600;

export const LB_DEFAULT = { look: 'ranked', keep: false, video: '', praise: PRAISE_DEFAULT, sound: true, hidden: [], showSec: 30 };

const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const int = (v, lo, hi, fallback) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : fallback; };
const isEmoji = (e) => typeof e === 'string' && e.length > 0 && e.length <= 16 && !/[A-Za-z0-9<>&"']/.test(e);

export function cleanLb(raw, base = LB_DEFAULT) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const praise = Array.isArray(o.praise) ? o.praise.map((x) => clean(x, PRAISE_LEN)).filter(Boolean).slice(0, PRAISE_MAX) : base.praise;
  const video = o.video === undefined ? base.video : clean(o.video, VIDEO_LEN);
  return {
    look: LOOKS.includes(o.look) ? o.look : base.look,
    keep: o.keep === undefined ? base.keep : o.keep === true,
    video: video === '' || /^https:\/\/[^\s]+$/.test(video) ? video : base.video,
    praise: praise.length ? praise : PRAISE_DEFAULT,
    sound: o.sound === undefined ? base.sound : o.sound !== false,
    hidden: Array.isArray(o.hidden) ? [...new Set(o.hidden.map((x) => clean(x, 8)).filter(Boolean))].slice(0, MAX_KIDS) : base.hidden,
    showSec: o.showSec === undefined ? base.showSec : int(o.showSec, 5, SHOW_MAX, base.showSec),
  };
}

export function emptyLedger() { return { kids: [], log: [], nextId: 1, nextLog: 1, lb: { ...LB_DEFAULT } }; }

function cleanKid(k, i) {
  if (!k || typeof k !== 'object') return null;
  const name = clean(k.name, NAME_LEN);
  if (!name || typeof k.id !== 'string' || !/^k\d{1,6}$/.test(k.id)) return null;
  return { id: k.id, name, emoji: isEmoji(k.emoji) ? k.emoji : EMOJIS[i % EMOJIS.length], color: COLORS.includes(k.color) ? k.color : COLORS[i % COLORS.length],
    points: int(k.points, -MAX_TOTAL, MAX_TOTAL, 0), praise: clean(k.praise, PRAISE_LEN) };
}
function cleanEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const i = int(e.i, 1, 1e9, 0), t = Number(e.t), d = int(e.d, -MAX_TOTAL, MAX_TOTAL, 0);
  if (!i || !(t > 0)) return null;
  const o = { i, t, k: clean(e.k, 8), n: clean(e.n, NAME_LEN), e: isEmoji(e.e) ? e.e : '', d, r: clean(e.r, REASON_LEN) };
  if (e.u) o.u = int(e.u, 1, 1e9, 0); // this entry undoes entry u
  if (e.x === true) o.x = true; // this entry was undone
  return o;
}
export function cleanLedger(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const kids = (Array.isArray(o.kids) ? o.kids : []).map(cleanKid).filter(Boolean).slice(0, MAX_KIDS);
  const log = (Array.isArray(o.log) ? o.log : []).map(cleanEntry).filter(Boolean).slice(0, MAX_LOG);
  const maxId = Math.max(0, ...kids.map((k) => Number(k.id.slice(1))));
  return { kids, log, nextId: Math.max(int(o.nextId, 1, 1e9, 1), maxId + 1), nextLog: Math.max(int(o.nextLog, 1, 1e9, 1), ...log.map((e) => e.i + 1), 1), lb: cleanLb(o.lb) };
}

// ---- changes ---------------------------------------------------------------------------------------------------------------
// apply(ledger, op, now, rand) -> {ledger, event, err}. The input is never changed. op.op is one of
// add, edit, remove, award, undo, reset, lb. An event {type:'award', kids:[{id,name,emoji,color,points}], delta, reason, show} is for the TV screen.
export function apply(ledger, op, now = Date.now(), rand = Math.random) {
  const L = cleanLedger(ledger);
  const bad = (err) => ({ ledger: L, event: null, err });
  if (!op || typeof op !== 'object') return bad('bad_op');
  const find = (id) => L.kids.find((k) => k.id === id);
  const log = (kid, d, r, extra = {}) => {
    L.log.unshift({ i: L.nextLog++, t: now, k: kid.id, n: kid.name, e: kid.emoji, d, r: clean(r, REASON_LEN), ...extra });
    const cut = now - LOG_DAYS * 86400000;
    L.log = L.log.filter((e) => e.t >= cut).slice(0, MAX_LOG);
  };
  const addPoints = (kid, d) => { kid.points = Math.min(Math.max(kid.points + d, -MAX_TOTAL), MAX_TOTAL); };
  switch (op.op) {
    case 'add': {
      const name = clean(op.name, NAME_LEN);
      if (!name) return bad('name');
      if (L.kids.length >= MAX_KIDS) return bad('full');
      if (L.kids.some((k) => k.name.toLowerCase() === name.toLowerCase())) return bad('exists');
      const used = new Set(L.kids.map((k) => k.emoji));
      const free = EMOJIS.filter((e) => !used.has(e));
      const emoji = isEmoji(op.emoji) ? op.emoji : free[Math.floor(rand() * free.length)] || EMOJIS[0];
      const usedColors = new Set(L.kids.map((k) => k.color));
      const color = COLORS.find((c) => !usedColors.has(c)) || COLORS[L.kids.length % COLORS.length];
      L.kids.push({ id: 'k' + L.nextId++, name, emoji, color, points: 0, praise: '' });
      return { ledger: L, event: null, err: null };
    }
    case 'edit': {
      const k = find(op.id);
      if (!k) return bad('no_kid');
      if (op.name !== undefined) {
        const name = clean(op.name, NAME_LEN);
        if (!name) return bad('name');
        if (L.kids.some((x) => x !== k && x.name.toLowerCase() === name.toLowerCase())) return bad('exists');
        k.name = name;
      }
      if (op.emoji !== undefined) { if (!isEmoji(op.emoji)) return bad('emoji'); k.emoji = op.emoji; }
      if (op.praise !== undefined) k.praise = clean(op.praise, PRAISE_LEN);
      return { ledger: L, event: null, err: null };
    }
    case 'remove': {
      if (!find(op.id)) return bad('no_kid');
      L.kids = L.kids.filter((k) => k.id !== op.id);
      L.lb.hidden = L.lb.hidden.filter((h) => h !== op.id);
      return { ledger: L, event: null, err: null };
    }
    case 'award': {
      const delta = Math.round(Number(op.delta));
      if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > MAX_DELTA) return bad('delta');
      const targets = op.id === 'all' ? L.kids : [find(op.id)].filter(Boolean);
      if (!targets.length) return bad(op.id === 'all' ? 'no_kids' : 'no_kid');
      for (const k of targets) { addPoints(k, delta); log(k, delta, op.reason); }
      return { ledger: L, event: { type: 'award', kids: targets.map((k) => ({ ...k })), all: op.id === 'all', delta, reason: clean(op.reason, REASON_LEN), show: op.show !== false }, err: null };
    }
    case 'undo': {
      const e = L.log.find((x) => x.i === Number(op.logId));
      if (!e) return bad('no_entry');
      if (e.u || e.x) return bad('already');
      const k = find(e.k);
      if (!k) return bad('no_kid');
      e.x = true;
      addPoints(k, -e.d);
      log(k, -e.d, 'Undo', { u: e.i });
      return { ledger: L, event: { type: 'award', kids: [{ ...k }], all: false, delta: -e.d, reason: '', show: false }, err: null };
    }
    case 'reset': {
      const targets = op.id === 'all' ? L.kids : [find(op.id)].filter(Boolean);
      if (!targets.length) return bad('no_kid');
      for (const k of targets) { if (k.points) log(k, -k.points, 'Reset'); k.points = 0; }
      return { ledger: L, event: null, err: null };
    }
    case 'lb': {
      const { op: _o, ...patch } = op;
      L.lb = cleanLb(patch, L.lb); // what is missing or wrong in the change stays as it was
      L.lb.hidden = L.lb.hidden.filter((h) => L.kids.some((k) => k.id === h));
      return { ledger: L, event: null, err: null };
    }
    default: return bad('bad_op');
  }
}

// ---- looks -------------------------------------------------------------------------------------------------------------------
// Kids for the board: hidden ones left out; ranked: by points (highest first), then name; ties share a rank (1, 1, 3).
export function boardKids(ledger, ranked) {
  const shown = ledger.kids.filter((k) => !ledger.lb.hidden.includes(k.id));
  if (!ranked) return shown.map((k) => ({ ...k, rank: 0 }));
  const sorted = [...shown].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  const out = [];
  sorted.forEach((k, i) => out.push({ ...k, rank: i > 0 && sorted[i - 1].points === k.points ? out[i - 1].rank : i + 1 }));
  return out;
}
// the praise word of a kid: its own word, else one from the list (the same word for the same kid and the same seed)
export function praiseFor(kid, list, seed = 0) {
  if (kid.praise) return kid.praise;
  const words = list && list.length ? list : PRAISE_DEFAULT;
  let h = Number(seed) || 0;
  for (const c of kid.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return words[h % words.length];
}
// a YouTube link -> {id, list} or null
export function youtubeOf(url) {
  try {
    const u = new URL(String(url));
    const host = u.hostname.replace(/^www\.|^m\./, '');
    let id = '';
    if (host === 'youtu.be') id = u.pathname.slice(1);
    else if (host === 'youtube.com' || host === 'music.youtube.com') id = u.pathname === '/watch' ? u.searchParams.get('v') || '' : /^\/(embed|shorts|live)\//.test(u.pathname) ? u.pathname.split('/')[2] : '';
    const list = u.searchParams.get('list') || '';
    id = /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : '';
    const pl = /^[A-Za-z0-9_-]{10,60}$/.test(list) ? list : '';
    return id || pl ? { id, list: pl } : null;
  } catch { return null; }
}
