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
function applause(ctx, secs = 3.2) {
  const t0 = ctx.currentTime, src = noiseBuffer(ctx, 0.08);
  for (let i = 0; i < 90; i++) {
    const at = t0 + Math.random() * secs * (0.35 + 0.65 * Math.random());
    const bs = ctx.createBufferSource(); bs.buffer = src;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200 + Math.random() * 2600; f.Q.value = 0.8;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.35 * (1 - (at - t0) / (secs * 1.2)), at + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
    bs.connect(f); f.connect(g); g.connect(ctx.destination); bs.start(at);
  }
}
function cheer(ctx) {
  const t0 = ctx.currentTime;
  [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => { // a bright rising arpeggio
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = hz;
    const g = ctx.createGain(); const at = t0 + i * 0.12;
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.25, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    o.connect(g); g.connect(ctx.destination); o.start(at); o.stop(at + 1);
  });
  const bs = ctx.createBufferSource(); bs.buffer = noiseBuffer(ctx, 1.6); // a crowd whoosh
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(500, t0); f.frequency.linearRampToValueAtTime(2200, t0 + 1.2);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.6);
  bs.connect(f); f.connect(g); g.connect(ctx.destination); bs.start(t0);
}
// picks applause or cheer at random
export function celebrateSound() {
  try {
    const ctx = audio();
    if (!ctx) return;
    if (Math.random() < 0.5) applause(ctx); else { cheer(ctx); applause(ctx, 2); }
  } catch { /* no sound on this device */ }
}
// confetti on a canvas for a few seconds; returns a function that stops it
export function confetti(canvas, ms = 6000) {
  const w = (canvas.width = canvas.clientWidth || window.innerWidth), h = (canvas.height = canvas.clientHeight || window.innerHeight);
  const ctx = canvas.getContext('2d');
  const colors = ['#ffc83d', '#fb7185', '#4ade80', '#60a5fa', '#c084fc', '#ffffff'];
  const bits = Array.from({ length: 160 }, () => ({ x: Math.random() * w, y: -Math.random() * h, s: 6 + Math.random() * 8, vy: 2 + Math.random() * 4, vx: -1.5 + Math.random() * 3, r: Math.random() * 6, vr: -0.2 + Math.random() * 0.4, c: colors[Math.floor(Math.random() * colors.length)] }));
  let raf = 0, stopped = false;
  const end = performance.now() + ms;
  function frame(now) {
    if (stopped) return;
    ctx.clearRect(0, 0, w, h);
    for (const b of bits) {
      b.x += b.vx; b.y += b.vy; b.r += b.vr;
      if (b.y > h && now < end - 1200) { b.y = -10; b.x = Math.random() * w; }
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.r); ctx.fillStyle = b.c; ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2); ctx.restore();
    }
    if (now < end) raf = requestAnimationFrame(frame); else ctx.clearRect(0, 0, w, h);
  }
  raf = requestAnimationFrame(frame);
  return () => { stopped = true; cancelAnimationFrame(raf); ctx.clearRect(0, 0, w, h); };
}
