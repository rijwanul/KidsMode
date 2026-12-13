// Celebration effects for the TV: confetti and a random applause or cheer, made in the browser (no sound files).
let actx = null;
function audio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!actx) actx = new AC();
  if (actx.state === 'suspended') actx.resume().catch(() => {});
  return actx;
}
function noiseBuffer(ctx, sec) {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sec), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}
// one clear note: a bright tone with a soft attack and a ringing tail
function note(ctx, hz, at, len = 0.6, vol = 0.28, type = 'triangle') {
  const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = hz;
  o2.type = 'sine'; o2.frequency.value = hz * 2; // an octave above makes it sparkle
  const g2 = ctx.createGain(); g2.gain.value = 0.35;
  g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g); o2.connect(g2); g2.connect(g); g.connect(ctx.destination);
  o.start(at); o2.start(at); o.stop(at + len + 0.05); o2.stop(at + len + 0.05);
}
// one clap: a short, crisp burst
function clap(ctx, at, vol = 0.5) {
  const bs = ctx.createBufferSource(); bs.buffer = noiseBuffer(ctx, 0.06);
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500 + Math.random() * 1200; f.Q.value = 1.2;
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
  bs.connect(f); f.connect(g); g.connect(ctx.destination); bs.start(at);
}
// a steady clap-clap-clap that gets busier, then fades
function claps(ctx, t0, secs = 2.4) {
  for (let i = 0; i < 28; i++) {
    const at = t0 + (i / 28) * secs + Math.random() * 0.05;
    clap(ctx, at, 0.45 * (1 - (i / 28) * 0.6));
    if (i > 8) clap(ctx, at + 0.09 + Math.random() * 0.05, 0.3 * (1 - (i / 28) * 0.6));
  }
}
const C = 261.63, E = 329.63, G = 392, C5 = 523.25, E5 = 659.25, G5 = 783.99, C6 = 1046.5;
// three clear tunes, picked at random: a fanfare, a "ta-da" bell run, and a happy skip
const tunes = [
  (ctx, t) => { [C5, E5, G5].forEach((hz, i) => note(ctx, hz, t + i * 0.13, 0.5)); [C5, E5, G5, C6].forEach((hz) => note(ctx, hz, t + 0.55, 1.2, 0.18)); claps(ctx, t + 0.7); },
  (ctx, t) => { [G, C5, E5, G5, E5, G5, C6].forEach((hz, i) => note(ctx, hz, t + i * 0.1, 0.45, 0.24, 'sine')); [C5, G5, C6].forEach((hz) => note(ctx, hz, t + 0.8, 1.3, 0.2, 'sine')); claps(ctx, t + 0.9, 2); },
  (ctx, t) => { [[C5, 0], [E5, 0.16], [C5, 0.32], [G5, 0.48], [G5, 0.64], [C6, 0.8]].forEach(([hz, d]) => note(ctx, hz, t + d, 0.4, 0.26)); note(ctx, C6, t + 1, 1.2, 0.22); claps(ctx, t + 0.4, 2.4); },
];
// a short spoken "well done" when the TV has a voice (many TV browsers do not, then it is simply skipped)
function say(text) {
  try {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.95; u.pitch = 1.25; u.lang = 'en-US'; u.volume = 1;
    setTimeout(() => window.speechSynthesis.speak(u), 900);
  } catch { /* no voice */ }
}
// a soft two-note chime when a nudge window opens
export function nudgeChime() {
  try {
    const ctx = audio();
    if (!ctx) return;
    const t = ctx.currentTime + 0.05;
    note(ctx, 659, t, 0.7, 0.22); note(ctx, 523, t + 0.35, 0.9, 0.22);
  } catch { /* no sound on this device */ }
}
// a soft, short, falling two-note sound when points are taken away (not scary)
export function sadSound() {
  try {
    const ctx = audio();
    if (!ctx) return;
    const t = ctx.currentTime + 0.05;
    note(ctx, 392, t, 0.6, 0.2, 'sine'); note(ctx, 294, t + 0.3, 0.9, 0.2, 'sine'); note(ctx, 220, t + 0.65, 1.1, 0.16, 'sine');
  } catch { /* no sound on this device */ }
}
export function celebrateSound(name, points) {
  try {
    const ctx = audio();
    if (!ctx) return;
    tunes[Math.floor(Math.random() * tunes.length)](ctx, ctx.currentTime + 0.05);
    say('Well done' + (name && name !== 'All' ? ', ' + name : ', everyone') + '! ' + (points ? points + ' points!' : ''));
  } catch { /* no sound on this device */ }
}
// Effects on a canvas: confetti, balloons (rise), cakes or your own emoji (fall). Runs for `ms`; returns a function that stops it.
const EMOJI = { balloons: ['🎈'], cakes: ['🎂'] };
export const EFFECTS = ['none', 'confetti', 'balloons', 'cakes', 'emoji'];
export function effect(canvas, kind, ms = 6000, emojis = []) {
  if (!EFFECTS.includes(kind) || kind === 'none') return () => {};
  const w = (canvas.width = canvas.clientWidth || window.innerWidth), h = (canvas.height = canvas.clientHeight || window.innerHeight);
  const ctx = canvas.getContext('2d');
  const colors = ['#ffc83d', '#fb7185', '#4ade80', '#60a5fa', '#c084fc', '#ffffff'];
  const glyphs = kind === 'emoji' ? (emojis.length ? emojis : ['⭐']) : EMOJI[kind];
  const rising = kind === 'balloons';
  const n = kind === 'confetti' ? 160 : 40;
  const bits = Array.from({ length: n }, () => ({
    x: Math.random() * w, y: rising ? h + Math.random() * h : -Math.random() * h,
    s: kind === 'confetti' ? 6 + Math.random() * 8 : 40 + Math.random() * 50,
    vy: (kind === 'confetti' ? 2 : 1.2) + Math.random() * (kind === 'confetti' ? 4 : 2.5), vx: -1.5 + Math.random() * 3,
    r: Math.random() * 6, vr: -0.2 + Math.random() * 0.4, ph: Math.random() * 6,
    c: colors[Math.floor(Math.random() * colors.length)], g: glyphs ? glyphs[Math.floor(Math.random() * glyphs.length)] : '',
  }));
  let raf = 0, stopped = false;
  const end = performance.now() + ms;
  function frame(now) {
    if (stopped) return;
    ctx.clearRect(0, 0, w, h);
    const live = now < end - 1200; // bits that leave the screen come back until the last moment
    for (const b of bits) {
      b.ph += 0.03;
      b.x += kind === 'confetti' ? b.vx : Math.sin(b.ph) * 1.2;
      b.y += rising ? -b.vy : b.vy;
      if (kind === 'confetti') b.r += b.vr;
      if (rising ? b.y < -b.s : b.y > h + b.s) { if (live) { b.y = rising ? h + b.s : -b.s; b.x = Math.random() * w; } }
      ctx.save(); ctx.translate(b.x, b.y);
      if (kind === 'confetti') { ctx.rotate(b.r); ctx.fillStyle = b.c; ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2); }
      else { ctx.font = Math.round(b.s) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(b.g, 0, 0); }
      ctx.restore();
    }
    if (now < end) raf = requestAnimationFrame(frame); else ctx.clearRect(0, 0, w, h);
  }
  raf = requestAnimationFrame(frame);
  return () => { stopped = true; cancelAnimationFrame(raf); ctx.clearRect(0, 0, w, h); };
}
export const confetti = (canvas, ms) => effect(canvas, 'confetti', ms);
