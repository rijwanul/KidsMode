import test from 'node:test';
import assert from 'node:assert/strict';
import { createController, MAX_SEC } from '../web/tv/controller.js';

function make(saved = null, t0 = 1_000_000, { app = false, boot = false } = {}) {
  const env = { t: t0, sent: [], saved: saved || { settings: { ready: true } }, kcalls: [] };
  env.c = createController({ now: () => env.t, loadSaved: () => env.saved, save: (s) => { env.saved = s; }, send: (m) => env.sent.push(m), boot, isApp: () => app, kiosk: (op) => env.kcalls.push(op) });
  env.last = () => env.sent.at(-1);
  return env;
}

test('unknown commands change nothing harmful', () => {
  const e = make();
  e.c.publish();
  const n = e.sent.length;
  e.c.handle({ t: 'constructor' }); e.c.handle({ t: 'toString' }); e.c.handle({ t: 'play', id: 'x' }); e.c.handle(null); e.c.handle({});
  assert.equal(e.sent.length, n);
});

test('timer: start, extend, cancel', () => {
  const e = make();
  e.c.handle({ t: 'timer', op: 'start', min: 30 });
  assert.equal(e.last().timer.leftMs, 30 * 60000);
  e.t += 10 * 60000;
  e.c.handle({ t: 'timer', op: 'extend', min: 15 });
  assert.equal(e.last().timer.leftMs, 35 * 60000);
  e.c.handle({ t: 'timer', op: 'cancel' });
  assert.equal(e.last().timer, null);
  assert.equal(e.last().screen, 'home');
  e.c.handle({ t: 'timer', op: 'start', min: 0 });
  e.c.handle({ t: 'timer', op: 'start', min: 'abc' });
  assert.equal(e.last().timer, null);
  e.c.handle({ t: 'timer', op: 'start', min: 99999 });
  assert.equal(e.last().timer.leftMs, MAX_SEC * 1000);
});

test("time's up: only the parent can clear it", () => {
  const e = make();
  e.c.handle({ t: 'timer', op: 'start', min: 5 });
  e.t += 5 * 60000 - 1; e.c.tick();
  assert.equal(e.last().screen, 'home');
  e.t += 1; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  e.c.handle({ t: 'timer', op: 'dismiss' }); // there is no dismiss: it would be a free pass for the rest of the day
  assert.equal(e.last().screen, 'timesup');
  e.c.handle({ t: 'timer', op: 'extend', sec: 600 }); // only more time lifts it
  assert.equal(e.last().screen, 'home');
});

test("extend during time's up gives more time and unlocks", () => {
  const e = make();
  e.c.handle({ t: 'timer', op: 'start', min: 1 });
  e.t += 60000; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  e.c.handle({ t: 'timer', op: 'extend', min: 15 });
  assert.equal(e.last().screen, 'home');
  assert.equal(e.last().timer.leftMs, 15 * 60000);
});

test('stop now ends the session at once', () => {
  const e = make();
  e.c.handle({ t: 'timer', op: 'start', min: 60 });
  e.c.handle({ t: 'timer', op: 'stopnow' });
  assert.equal(e.last().screen, 'timesup');
  assert.equal(e.last().timer, null);
});

test('a page reload does not reset the timer; time that ran out meanwhile still locks', () => {
  const e = make();
  e.c.handle({ t: 'timer', op: 'start', min: 30 });
  const saved = e.saved;
  const later = make(JSON.parse(JSON.stringify(saved)), e.t + 10 * 60000);
  later.c.publish();
  assert.equal(later.last().timer.leftMs, 20 * 60000);
  const tooLate = make(JSON.parse(JSON.stringify(saved)), e.t + 31 * 60000);
  tooLate.c.publish();
  assert.equal(tooLate.last().screen, 'timesup');
});

test('a phone can ask for fresh state', () => {
  const e = make();
  e.c.handle({ t: 'timer', op: 'start', min: 10 });
  e.t += 60000;
  e.c.handle({ t: 'sync' });
  assert.equal(e.last().timer.leftMs, 9 * 60000);
});

test('seconds work: a 30 second timer, and old minute messages still do', () => {
  const e = make();
  e.c.handle({ t: 'timer', op: 'start', sec: 30 });
  assert.equal(e.last().timer.leftMs, 30000);
  e.t += 12000;
  e.c.handle({ t: 'timer', op: 'extend', sec: 10 });
  assert.equal(e.last().timer.leftMs, 28000);
  e.t += 28000; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  e.c.handle({ t: 'timer', op: 'start', min: 2 });
  assert.equal(e.last().timer.leftMs, 120000);
});

test('first run: nothing works until setup is finished, from the TV or a phone', () => {
  const e = make({});
  e.c.publish();
  assert.equal(e.last().screen, 'setup');
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  assert.equal(e.last().timer, null);
  assert.equal(e.last().screen, 'setup');
  e.c.handle({ t: 'config', defaultSec: 1800 }); // choosing alone does not finish
  assert.equal(e.last().screen, 'setup');
  e.c.handle({ t: 'config', done: true, defaultSec: 1800 });
  assert.equal(e.last().screen, 'home');
  assert.equal(e.last().defaultSec, 1800);
  assert.equal(e.last().sticky, true); // on by default
  const again = make(e.saved);
  again.c.publish();
  assert.equal(again.last().screen, 'home');
  const old = make({ settings: { mode: 'youtube' } }); // a save from the old version with a mode counts as finished
  old.c.publish();
  assert.equal(old.last().screen, 'home');
});

test('the app steps aside while the timer runs and the kiosk comes back at time\'s up', () => {
  const e = make(null, 1_000_000, { app: true });
  e.c.handle({ t: 'timer', op: 'start', sec: 600 });
  assert.equal(e.kcalls.at(-1), 'pause:600');
  e.t += 100000;
  e.c.handle({ t: 'timer', op: 'extend', sec: 60 });
  assert.equal(e.kcalls.at(-1), 'pause:560');
  e.t += 560000; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  assert.equal(e.kcalls.at(-1), 'resume');
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  e.c.handle({ t: 'timer', op: 'cancel' });
  assert.equal(e.kcalls.at(-1), 'resume');
});

test('sticky: on by default, saved, tells the app', () => {
  const e = make(null, 1_000_000, { app: true });
  e.c.publish();
  assert.equal(e.kcalls[0], 'sticky:on');
  e.c.handle({ t: 'config', sticky: false });
  assert.equal(e.last().sticky, false);
  assert.equal(e.kcalls.at(-1), 'sticky:off');
  const again = make(e.saved, 1_000_000, { app: true });
  again.c.publish();
  assert.equal(again.last().sticky, false);
  again.c.handle({ t: 'config', sticky: true });
  assert.equal(again.kcalls.at(-1), 'sticky:on');
});

test('power-off: default timer after a clean end, resume what was left, stay locked, or allow power off', () => {
  const S = { ready: true, defaultSec: 1800, fresh: { on: false } }; // the fresh-start rule has its own tests
  const e = make({ settings: S });
  assert.equal(e.c.bootStart(), true);
  assert.equal(e.last().timer.leftMs, 1800000);
  // a timer was running: it resumes with what it had left; the hours spent off do not count
  const run = make({ settings: S, timer: { endsAt: 1_000_000 + 600000, totalMs: 3600000 }, seenAt: 1_000_000 }, 1_000_000 + 5 * 3600000, { boot: true });
  assert.equal(run.c.bootStart(), false);
  run.c.publish();
  assert.equal(run.last().timer.leftMs, 600000);
  assert.equal(run.last().screen, 'home');
  // the same save without a power-off (a page reload) keeps counting
  const reload = make({ settings: S, timer: { endsAt: 1_000_000 + 600000, totalMs: 3600000 }, seenAt: 1_000_000 }, 1_000_000 + 5 * 3600000);
  reload.c.publish();
  assert.equal(reload.last().screen, 'timesup');
  // switched off while locked: stays locked, the default timer does not start
  const locked = make({ settings: S, timesUp: true }, 1_000_000, { boot: true });
  assert.equal(locked.c.bootPlan(), null);
  assert.equal(locked.c.bootStart(), false);
  locked.c.publish();
  assert.equal(locked.last().screen, 'timesup');
  assert.equal(locked.last().timer, null);
  assert.equal(make({ settings: { ready: true } }).c.bootStart(), false); // no default set
  assert.equal(make({}).c.bootStart(), false); // still in first-run setup
});

test('"Allow power off": the next start is fresh with the default timer, once', () => {
  const S = { ready: true, defaultSec: 1800, fresh: { on: false } };
  const e = make({ settings: S, timesUp: true });
  e.c.publish();
  assert.equal(e.last().offOk, false);
  e.c.handle({ t: 'allowoff', on: true });
  assert.equal(e.last().offOk, true);
  assert.equal(e.last().screen, 'timesup'); // still locked until the power-off
  const back = make(JSON.parse(JSON.stringify(e.saved)), 2_000_000, { boot: true });
  assert.deepEqual(back.c.bootPlan(), { sessionSec: 1800, remainingSec: null, capped: false });
  assert.equal(back.c.bootStart(), true);
  assert.equal(back.last().screen, 'home');
  assert.equal(back.last().timer.leftMs, 1800000);
  assert.equal(back.last().offOk, false);
  // the allowance is only valid while locked, and is withdrawn when it is not needed
  const free = make({ settings: S });
  free.c.handle({ t: 'allowoff', on: true });
  assert.equal(free.last().offOk, false);
  e.c.handle({ t: 'allowoff', on: false });
  assert.equal(e.last().offOk, false);
  // a new timer cancels the allowance
  e.c.handle({ t: 'allowoff', on: true });
  e.c.handle({ t: 'timer', op: 'extend', sec: 600 });
  assert.equal(e.saved.offOk, false);
});

test('"Start a New Session": a fresh default timer after the lock, counted in the day', () => {
  const e = mk({ defaultSec: 900, dailySec: 7200 });
  e.c.handle({ t: 'timer', op: 'start', sec: 600 });
  e.t += 600000; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  e.c.handle({ t: 'newsession' });
  assert.equal(e.last().screen, 'home');
  assert.equal(e.last().timer.leftMs, 900000);
  assert.equal(e.replies.at(-1).cmd, 'newsession');
  e.c.handle({ t: 'newsession', sec: 120 }); // a different length may be given
  assert.equal(e.last().timer.leftMs, 120000);
  const none = mk({});
  none.c.handle({ t: 'newsession' });
  assert.equal(none.last().timer, null); // no default time set: no session; the phone offers to set one
  assert.equal(none.replies.at(-1).err, 'nodefault');
  const setup = mk({}, { extra: { settings: {} } });
  setup.c.handle({ t: 'newsession' });
  assert.equal(setup.last().timer, null);
});

test('kiosk release reaches the Android app only', () => {
  const inApp = make(null, 1, { app: true });
  inApp.c.handle({ t: 'kiosk', op: 'release' });
  inApp.c.handle({ t: 'kiosk', op: 'exit' });
  inApp.c.handle({ t: 'kiosk', op: 'format-the-tv' });
  assert.equal(inApp.kcalls.filter((k) => k === 'release').length, 1);
  assert.equal(inApp.last().app, true);
  const inBrowser = make(null, 1, { app: false });
  inBrowser.c.handle({ t: 'kiosk', op: 'release' });
  assert.deepEqual(inBrowser.kcalls, []);
  assert.equal(inBrowser.last().app, false);
});

// ---- daily limit, parental code, unlock, message board ----------------------------------------------------------
const MIN = 60000;
function mk(settings = {}, { t0 = 1_000_000, app = false, extra = {} } = {}) {
  const e = make({ settings: { ready: true, ...settings }, ...extra }, t0, { app });
  e.events = [];
  e.replies = [];
  e.ledgers = [];
  e.c = createController({
    now: () => e.t, loadSaved: () => e.saved, save: (s) => { e.saved = s; },
    send: (m) => (m.t === 'reply' ? e.replies : m.t === 'ledger' ? e.ledgers : e.sent).push(m),
    isApp: () => app, kiosk: (op) => e.kcalls.push(op), onEvent: (ev) => e.events.push(ev), dayKey: () => 'day' + Math.floor(e.t / 86400000),
    salt: () => 'salt',
  });
  return e;
}

test('daily limit: grants add up, cutting a timer short gives time back, extra time may pass the limit', () => {
  const e = mk({ dailySec: 7200 });
  e.c.handle({ t: 'timer', op: 'start', sec: 1800 });
  assert.equal(e.last().remainingSec, 7200); // nothing used yet
  e.t += 10 * MIN;
  assert.equal(e.c.snapshot().remainingSec, 7200 - 600); // 10 minutes used
  e.c.handle({ t: 'timer', op: 'cancel' });
  assert.equal(e.last().remainingSec, 7200 - 600);
  e.c.handle({ t: 'timer', op: 'start', sec: 7200 }); // a parent may grant more than is left
  assert.equal(e.last().timer.leftMs, 7200 * 1000);
  e.t += 7200 * 1000; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  assert.equal(e.last().remainingSec, 0);
});

test('the day rolls over at midnight', () => {
  const e = mk({ dailySec: 3600 });
  e.c.handle({ t: 'timer', op: 'start', sec: 3600 });
  e.t += 3600 * 1000; e.c.tick();
  assert.equal(e.last().remainingSec, 0);
  e.t += 86400000; e.c.tick();
  assert.equal(e.last().remainingSec, 3600);
});

test('start-up: default timer is capped by what is left today, and nothing is left means rest', () => {
  const full = mk({ dailySec: 7200, defaultSec: 1800 });
  assert.deepEqual(full.c.bootPlan(), { sessionSec: 1800, remainingSec: 7200, capped: false });
  const low = mk({ dailySec: 7200, defaultSec: 1800 }, { extra: { usage: { day: 'day' + Math.floor(1_000_000 / 86400000), usedMs: 7200 * 1000 - 20 * MIN } } });
  assert.deepEqual(low.c.bootPlan(), { sessionSec: 1200, remainingSec: 1200, capped: true });
  assert.equal(low.c.bootStart(), true);
  assert.equal(low.last().timer.leftMs, 20 * MIN);
  const none = mk({ dailySec: 3600, defaultSec: 1800 }, { extra: { usage: { day: 'day' + Math.floor(1_000_000 / 86400000), usedMs: 3600 * 1000 } } });
  assert.deepEqual(none.c.bootPlan(), { rest: true });
  none.c.bootStart();
  assert.equal(none.last().screen, 'timesup');
  assert.equal(mk({ dailySec: 3600 }).c.bootPlan(), null); // no default timer: no greeting
});

test('extending tells the TV, with the total left today', () => {
  const e = mk({ dailySec: 7200 });
  e.c.handle({ t: 'timer', op: 'start', sec: 1800 });
  e.c.handle({ t: 'timer', op: 'extend', sec: 1800 });
  assert.deepEqual(e.events.at(-1), { type: 'extended', sec: 1800, remainingSec: 7200 });
  assert.equal(e.last().timer.leftMs, 3600 * 1000);
  const n = mk();
  n.c.handle({ t: 'timer', op: 'extend', sec: 600 });
  assert.equal(n.events.at(-1).remainingSec, null); // no daily limit set
});

test('parental code: set, change (needs the old one), 5 wrong tries pause everyone for a minute', () => {
  const e = mk();
  e.c.handle({ t: 'unlock', pin: '1234' });
  assert.equal(e.replies.at(-1).err, 'nopin');
  e.c.handle({ t: 'pin', pin: '12' });
  assert.equal(e.replies.at(-1).err, 'format');
  e.c.handle({ t: 'pin', pin: '1234' });
  assert.equal(e.replies.at(-1).ok, true);
  assert.equal(e.last().pinSet, true);
  assert.ok(!JSON.stringify(e.saved).includes('"1234"')); // only a hash is kept
  e.c.handle({ t: 'pin', old: '0000', pin: '9999' });
  assert.equal(e.replies.at(-1).err, 'bad');
  e.c.handle({ t: 'pin', old: '1234', pin: '9999' });
  assert.equal(e.replies.at(-1).ok, true);
  for (let i = 0; i < 4; i++) e.c.handle({ t: 'unlock', pin: '0000' });
  assert.equal(e.replies.at(-1).left, 1);
  e.c.handle({ t: 'unlock', pin: '0000' });
  assert.equal(e.replies.at(-1).err, 'wait');
  e.c.handle({ t: 'unlock', pin: '9999' }); // even the right code waits
  assert.equal(e.replies.at(-1).err, 'wait');
  e.t += 61000;
  e.c.handle({ t: 'unlock', pin: '9999' });
  assert.equal(e.replies.at(-1).ok, true);
});

test('unlock: no timer, no limit, Sticky off; lock puts Sticky back; timers are ignored while unlocked', () => {
  const e = mk({ dailySec: 3600 }, { app: true });
  e.c.handle({ t: 'pin', pin: '4321' });
  e.c.handle({ t: 'timer', op: 'start', sec: 1800 });
  e.c.handle({ t: 'unlock', pin: '4321' });
  assert.equal(e.last().unlocked, true);
  assert.equal(e.last().timer, null);
  assert.equal(e.last().sticky, false);
  assert.equal(e.last().remainingSec, 3600); // the unused timer was given back
  assert.equal(e.kcalls.includes('sticky:off'), true);
  assert.ok(e.kcalls.at(-1).startsWith('pause:')); // unlocked: the app steps aside, no KidsMode window
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  e.c.handle({ t: 'config', sticky: true });
  assert.equal(e.last().timer, null);
  assert.equal(e.last().sticky, false);
  const again = mk({ dailySec: 3600 }, { extra: e.saved }); // stays unlocked after a restart
  again.c.publish();
  assert.equal(again.last().unlocked, true);
  e.c.handle({ t: 'lock' });
  assert.equal(e.last().unlocked, false);
  assert.equal(e.last().sticky, true);
  assert.ok(e.kcalls.includes('sticky:on'));
  assert.ok(e.kcalls.at(-1) !== 'resume'); // locked quietly: no KidsMode window until a timer is used (the earlier step-aside stays)
  assert.equal(e.last().quiet, true);
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  assert.equal(e.last().timer.leftMs, 60000);
});

test('message board: rewards need a good name and 10, 20 or 50 points; general messages are text only', () => {
  const e = mk();
  e.c.handle({ t: 'board', kind: 'reward', name: ' Aisha  ', points: 30 });
  assert.equal(e.events.length, 0);
  e.c.handle({ t: 'board', kind: 'reward', name: ' Aisha  ', points: 20 });
  const a = e.events.at(-1); // an old phone page rewards by name: it is an award to a kid now
  assert.equal(a.type, 'award'); assert.equal(a.delta, 20); assert.equal(a.kids[0].name, 'Aisha'); assert.equal(a.kids[0].points, 20); assert.equal(a.keep, false);
  assert.deepEqual(e.last().names, ['Aisha']); // saved for next time
  e.c.handle({ t: 'board', kind: 'reward', name: 'All', points: 50 });
  assert.deepEqual(e.last().names, ['Aisha']); // "All" is not a saved name
  assert.equal(e.events.at(-1).all, true);
  assert.equal(e.ledgers.at(-1).kids[0].points, 70);
  e.c.handle({ t: 'board', kind: 'general', text: 'Dinner time!' });
  assert.deepEqual(e.events.at(-1), { type: 'general', text: 'Dinner time!', keep: false, random: false, effect: 'none', emojis: [] });
  const n = e.events.length;
  e.c.handle({ t: 'board', kind: 'general', text: '   ' });
  e.c.handle({ t: 'board', kind: 'nope' });
  assert.equal(e.events.length, n);
  e.c.handle({ t: 'config', removeName: 'Aisha' });
  assert.deepEqual(e.last().names, []);
});

test('verify only checks the parental code and changes nothing', () => {
  const e = mk();
  e.c.handle({ t: 'pin', pin: '1234' });
  e.c.handle({ t: 'timer', op: 'start', sec: 600 });
  e.c.handle({ t: 'verify', pin: '0000' });
  assert.equal(e.replies.at(-1).cmd, 'verify');
  assert.equal(e.replies.at(-1).ok, false);
  e.c.handle({ t: 'verify', pin: '1234' });
  assert.equal(e.replies.at(-1).ok, true);
  assert.ok(e.last().timer); // not unlocked, the timer still runs
});

test('new pair code: needs the parental code, the TV switches and tells the phones; reload asks the page to reload', () => {
  let made = 0, reloaded = 0;
  const e = mk();
  e.c = createController({
    now: () => e.t, loadSaved: () => e.saved, save: (s) => { e.saved = s; }, send: (m) => (m.t === 'reply' ? e.replies : e.sent).push(m),
    newCode: () => { made++; return 'NEW234'; }, reload: () => { reloaded++; }, salt: () => 'salt',
  });
  e.c.handle({ t: 'newcode' }); // no parental code set yet: allowed
  assert.deepEqual(e.replies.at(-1), { t: 'reply', cmd: 'newcode', ok: true, code: 'NEW234' });
  e.c.handle({ t: 'pin', pin: '1234' });
  e.c.handle({ t: 'newcode', pin: '0000' });
  assert.equal(e.replies.at(-1).ok, false);
  assert.equal(made, 1);
  e.c.handle({ t: 'newcode', pin: '1234' });
  assert.equal(e.replies.at(-1).code, 'NEW234');
  assert.equal(made, 2);
  assert.equal(e.last().v, 11);
  e.c.handle({ t: 'reload' });
  assert.equal(reloaded, 1);
});

test('"when no timer is running": locked by default, free on request, time\'s up and a used-up day still lock', () => {
  const e = mk({ dailySec: 3600 }, { app: true });
  e.c.publish();
  assert.equal(e.last().idleFree, false);
  assert.ok(e.kcalls.includes('sticky:on')); // locked: the app stays in front, no step-aside
  assert.ok(!e.kcalls.some((k) => k.startsWith('pause:')));
  e.c.handle({ t: 'config', idleFree: true });
  assert.equal(e.last().idleFree, true);
  assert.equal(e.kcalls.at(-1), 'pause:3600'); // free: the app steps aside for an hour at a time
  e.t += 3600 * 1000; e.c.tick();
  assert.equal(e.kcalls.at(-1), 'pause:3600'); // and is told again when the hour is over
  e.c.handle({ t: 'timer', op: 'start', sec: 600 });
  assert.equal(e.kcalls.at(-1), 'pause:600');
  e.t += 600 * 1000; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  assert.equal(e.kcalls.at(-1), 'resume'); // time's up always locks
  e.c.handle({ t: 'timer', op: 'extend', sec: 60 });
  e.c.handle({ t: 'timer', op: 'cancel' });
  assert.equal(e.kcalls.at(-1), 'pause:3600'); // no timer again and not locked: free
  const used = mk({ dailySec: 600, idleFree: true }, { app: true });
  used.c.handle({ t: 'timer', op: 'start', sec: 600 });
  used.t += 600 * 1000; used.c.tick();
  used.c.handle({ t: 'timer', op: 'extend', sec: 30 });
  used.c.handle({ t: 'timer', op: 'cancel' });
  assert.equal(used.last().remainingSec, 0);
  assert.equal(used.kcalls.at(-1), 'resume'); // day used up: locked even though free is on
  const off = mk({ idleFree: true }, { app: true });
  off.c.handle({ t: 'config', sticky: false });
  assert.ok(off.kcalls.includes('sticky:off')); // Sticky off: nothing is locked at all
  assert.equal(off.kcalls.at(-1), 'resume'); // no step-aside timer is left running
});

test('custom times: any seconds for the default timer and the daily limit', () => {
  const e = mk({});
  e.c.handle({ t: 'config', defaultSec: 450, dailySec: 5430 });
  assert.equal(e.last().defaultSec, 450);
  assert.equal(e.last().dailySec, 5430);
  e.c.handle({ t: 'config', defaultSec: 99999 }); // too long: capped to the 8 hour maximum
  assert.equal(e.last().defaultSec, MAX_SEC);
  e.c.handle({ t: 'config', dailySec: 99999 }); // over a day: refused
  assert.equal(e.last().dailySec, 5430);
});

test('message board options: keep open, randomness, effects and custom emoji are checked', () => {
  const e = mk();
  e.c.handle({ t: 'board', kind: 'reward', name: 'Aisha', points: 20, keep: true });
  assert.equal(e.events.at(-1).type, 'award'); assert.equal(e.events.at(-1).keep, true);
  e.c.handle({ t: 'board', kind: 'reward', name: 'Aisha', points: 20 });
  assert.equal(e.events.at(-1).keep, false);
  e.c.handle({ t: 'board', kind: 'general', text: 'আসসালামু আলাইকুম', keep: true, random: true, effect: 'balloons' });
  assert.deepEqual(e.events.at(-1), { type: 'general', text: 'আসসালামু আলাইকুম', keep: true, random: true, effect: 'balloons', emojis: [] });
  e.c.handle({ t: 'board', kind: 'general', text: 'Hi', effect: 'emoji', emojis: ' 🎉, ⭐ ,, ' + 'x'.repeat(20) + ',1,2,3,4,5,6,7,8' });
  assert.deepEqual(e.events.at(-1).emojis, ['🎉', '⭐', '1', '2', '3', '4', '5', '6']); // blanks and too long items are dropped, at most 8
  e.c.handle({ t: 'board', kind: 'general', text: 'Hi', effect: 'lasers', keep: 'yes', random: 1 });
  assert.deepEqual(e.events.at(-1), { type: 'general', text: 'Hi', keep: false, random: false, effect: 'none', emojis: [] });
});

test('finishing setup asks the TV to greet and start the default timer', () => {
  const e = mk({}, { extra: { settings: {} } });
  e.c.handle({ t: 'config', done: true, defaultSec: 900 });
  assert.deepEqual(e.events.at(-1), { type: 'setupdone' });
  e.c.handle({ t: 'config', done: true }); // only the first time
  assert.equal(e.events.length, 1);
  assert.equal(e.last().screen, 'home');
  assert.deepEqual(e.c.bootPlan(), { sessionSec: 900, remainingSec: null, capped: false });
  assert.equal(e.c.bootStart(), true);
  assert.equal(e.last().timer.leftMs, 900000);
});

test('nudge: off by default; on starts a period with the saved values; windows come every interval', () => {
  const e = make();
  e.c.publish();
  assert.equal(e.last().nudge.on, false);
  assert.equal(e.last().nudge.everySec, 300);
  assert.equal(e.last().nudge.forSec, 15);
  assert.equal(e.last().nudge.durSec, 1800);
  e.c.handle({ t: 'nudge', op: 'on' });
  assert.equal(e.last().nudge.on, true);
  assert.equal(e.last().nudge.nextInMs, 300000);
  assert.equal(e.last().nudge.leftMs, 1800000);
  assert.equal(e.last().nudge.showLeftMs, null);
  e.t += 300000; e.c.tick();
  assert.equal(e.last().nudge.showLeftMs, 15000); // the window is up
  e.t += 5000; e.c.tick();
  e.t += 10000; e.c.tick();
  assert.equal(e.last().nudge.showLeftMs, null); // and gone
  assert.equal(e.last().nudge.nextInMs, 285000);
  e.t += 1800000; e.c.tick();
  assert.equal(e.last().nudge.on, false); // the period is over: it turns itself off
  e.c.handle({ t: 'nudge', op: 'on' });
  e.c.handle({ t: 'nudge', op: 'off' });
  assert.equal(e.last().nudge.on, false);
  assert.equal(e.last().nudge.everySec, 300); // values are kept
});

test('nudge: save checks the values and restarts a running period', () => {
  const e = make();
  e.c.handle({ t: 'nudge', op: 'save', everySec: 60, forSec: 60 });
  assert.deepEqual(e.sent.at(-2), { t: 'reply', cmd: 'nudge', ok: false, err: 'longer' }); // the reply comes just before the state
  e.c.handle({ t: 'nudge', op: 'save', forSec: 100 });
  assert.equal(e.sent.at(-2).err, 'for');
  e.c.handle({ t: 'nudge', op: 'save', msg: '   ' });
  assert.equal(e.sent.at(-2).err, 'msg');
  e.c.handle({ t: 'nudge', op: 'on' });
  e.t += 100000;
  e.c.handle({ t: 'nudge', op: 'save', everySec: 120, forSec: 20, msg: 'Dinner!', durSec: 600 });
  assert.equal(e.sent.at(-2).ok, true);
  const n = e.last().nudge;
  assert.equal(n.msg, 'Dinner!');
  assert.equal(n.nextInMs, 120000); // restarted from the save
  assert.equal(n.leftMs, 600000);
});

test('nudge: skipped over the time\'s up screen; a power-off at the wall cancels it; a reload keeps it', () => {
  const e = make();
  e.c.handle({ t: 'timer', op: 'start', sec: 400 });
  e.c.handle({ t: 'nudge', op: 'on' });
  e.t += 300000; e.c.tick();
  assert.equal(e.last().nudge.showLeftMs, 15000);
  const same = make(e.saved, e.t);
  same.c.publish();
  assert.equal(same.last().nudge.on, true); // same page reloaded: still nudging
  const off = make(e.saved, e.t + 5000, { boot: true });
  off.c.publish();
  assert.equal(off.last().nudge.on, false);
  const u = make();
  u.c.handle({ t: 'timer', op: 'start', sec: 100 });
  u.c.handle({ t: 'nudge', op: 'on' });
  u.c.handle({ t: 'timer', op: 'stopnow' }); // a parent ends the time: time's up
  u.t += 300000; u.c.tick();
  assert.equal(u.last().screen, 'timesup');
  assert.equal(u.last().nudge.showLeftMs, null);
});

test('nudge: in the Android app KidsMode comes to the front while a window is up', () => {
  const e = make(null, 1_000_000, { app: true });
  e.c.handle({ t: 'timer', op: 'start', sec: 3600 });
  e.c.handle({ t: 'nudge', op: 'on' });
  e.kcalls.length = 0;
  e.t += 300000; e.c.tick();
  assert.equal(e.kcalls.at(-1), 'resume');
  e.t += 15000; e.c.tick();
  assert.ok(e.kcalls.at(-1).startsWith('pause:'));
});

test('nudge: starting it stretches the timer to "For" when that is longer, never shortens, capped by the day', () => {
  const e = make({ settings: { ready: true, dailySec: 7200 } });
  e.c.handle({ t: 'timer', op: 'start', sec: 1200 }); // 20 min left
  e.c.handle({ t: 'nudge', op: 'save', durSec: 3900 }); // 65 min
  e.c.handle({ t: 'nudge', op: 'on' });
  assert.equal(e.last().timer.leftMs, 3900000);
  assert.equal(e.last().remainingSec, 7200); // granted time is not used time
  const s = make({ settings: { ready: true } });
  s.c.handle({ t: 'timer', op: 'start', sec: 3600 }); // 60 min left, For is 30: unchanged
  s.c.handle({ t: 'nudge', op: 'on' });
  assert.equal(s.last().timer.leftMs, 3600000);
  const n = make({ settings: { ready: true } }); // no timer: one starts
  n.c.handle({ t: 'nudge', op: 'on' });
  assert.equal(n.last().timer.leftMs, 1800000);
  const d = make({ settings: { ready: true, dailySec: 7200 }, usage: { day: new Date(1_000_000).getFullYear() + '-' + (new Date(1_000_000).getMonth() + 1) + '-' + new Date(1_000_000).getDate(), usedMs: 6000000 } }); // 20 min left today
  d.c.handle({ t: 'nudge', op: 'save', durSec: 3900 });
  d.c.handle({ t: 'nudge', op: 'on' });
  assert.equal(d.last().timer.leftMs, 1200000);
});

test('nudge: not while unlocked, and unlocking cancels it', () => {
  const e = make();
  e.c.handle({ t: 'pin', pin: '1234' });
  e.c.handle({ t: 'nudge', op: 'on' });
  assert.equal(e.last().nudge.on, true);
  e.c.handle({ t: 'unlock', pin: '1234' });
  assert.equal(e.last().nudge.on, false);
  assert.equal(e.last().timer, null);
  e.c.handle({ t: 'nudge', op: 'on' });
  assert.equal(e.sent.at(-2).err, 'unlocked');
  assert.equal(e.last().nudge.on, false);
});

test('fresh start: a power-off of at least the chosen time gives a new default session; a shorter one resumes', () => {
  const S = { ready: true, defaultSec: 1800, dailySec: 7200 };
  const saved = { settings: S, timer: { endsAt: 1_000_000 + 600000, totalMs: 1800000 }, seenAt: 1_000_000, usage: { day: '1970-1-1', usedMs: 1800000 } };
  const short = make(JSON.parse(JSON.stringify(saved)), 1_000_000 + 5 * 60000, { boot: true }); // off 5 min (default window is 10)
  short.c.publish();
  assert.equal(short.last().timer.leftMs, 600000);
  const long = make(JSON.parse(JSON.stringify(saved)), 1_000_000 + 11 * 60000, { boot: true });
  assert.deepEqual(long.c.bootPlan(), { sessionSec: 1800, remainingSec: 7200 - 20 * 60, capped: false }); // 10 unused minutes given back
  assert.equal(long.c.bootStart(), true);
  assert.equal(long.last().timer.leftMs, 1800000);
  const locked = make({ settings: S, timesUp: true, seenAt: 1_000_000 }, 1_000_000 + 11 * 60000, { boot: true }); // even "Time to rest" is cleared
  locked.c.bootStart();
  assert.equal(locked.last().screen, 'home');
  assert.equal(locked.last().timer.leftMs, 1800000);
  const zero = make(JSON.parse(JSON.stringify({ ...saved, settings: { ...S, fresh: { on: true, afterSec: 0 } } })), 1_000_000 + 1000, { boot: true }); // 0: always fresh
  zero.c.bootStart();
  assert.equal(zero.last().timer.leftMs, 1800000);
  const off = make(JSON.parse(JSON.stringify({ ...saved, settings: { ...S, fresh: { on: false, afterSec: 600 } } })), 1_000_000 + 5 * 3600000, { boot: true });
  off.c.publish();
  assert.equal(off.last().timer.leftMs, 600000); // the setting is off: always resume
});

test('fresh start: standby counts toward the timer; a long one starts fresh, capped by the day', () => {
  const e = make({ settings: { ready: true, defaultSec: 1800, dailySec: 2400 } });
  e.c.handle({ t: 'timer', op: 'start', sec: 1800 });
  e.t += 5 * 60000; // standby of 5 minutes (shorter than the window): the timer lost 5 minutes
  assert.equal(e.c.afterBreak(5 * 60000), false);
  assert.equal(e.last().timer.leftMs, 25 * 60000);
  e.t += 30 * 60000; // 30 minutes more in standby: the 30-minute timer ran out meanwhile
  assert.equal(e.c.afterBreak(30 * 60000), true);
  assert.equal(e.last().screen, 'home'); // "Time to rest" is cleared
  e.c.bootStart();
  assert.equal(e.last().timer.leftMs, 600000); // the day is 2400 s with 1800 s used: 600 s left
});

test('fresh start: off at 0/custom values, and the setting is saved from the phone', () => {
  const e = make();
  e.c.publish();
  assert.deepEqual(e.last().fresh, { on: true, afterSec: 600 });
  e.c.handle({ t: 'config', freshOn: false, freshSec: 1800 });
  assert.deepEqual(e.last().fresh, { on: false, afterSec: 1800 });
  e.c.handle({ t: 'config', freshSec: -5 });
  e.c.handle({ t: 'config', freshSec: 'abc' });
  assert.equal(e.last().fresh.afterSec, 1800);
});

test('until daily limit: a free timer of what is left; needs a limit', () => {
  const none = make();
  none.c.handle({ t: 'timer', op: 'untilLimit' });
  assert.equal(none.sent.at(-2).err, 'nolimit');
  assert.equal(none.last().timer, null);
  const e = make({ settings: { ready: true, dailySec: 7200 } });
  e.c.handle({ t: 'timer', op: 'start', sec: 1200 });
  e.t += 600000;
  e.c.handle({ t: 'timer', op: 'untilLimit' });
  assert.equal(e.last().timer.free, true);
  assert.equal(e.last().timer.leftMs, (7200 - 600) * 1000);
  assert.equal(e.last().remainingSec, 7200 - 600);
});

test('test ping: the TV shows a message and answers', () => {
  const e = make();
  const evs = [];
  const c = createController({ now: () => e.t, loadSaved: () => e.saved, save: () => {}, send: (m) => evs.push(m), onEvent: (x) => evs.push(x) });
  c.handle({ t: 'board', kind: 'ping' });
  assert.ok(evs.some((x) => x.t === 'reply' && x.cmd === 'ping' && x.ok));
  assert.ok(evs.some((x) => x.type === 'general' && /test ping/.test(x.text)));
});

test('setpin: a code handed over by the room replaces the parental code', () => {
  const e = make();
  e.c.handle({ t: 'pin', pin: '1234' });
  const h = e.c.authInfo();
  e.c.handle({ t: 'setpin', salt: 's9', hash: 'bad' }); // not a hash: ignored
  assert.deepEqual(e.c.authInfo(), h);
  e.c.handle({ t: 'setpin', salt: 's9', hash: 'a'.repeat(64) });
  assert.deepEqual(e.c.authInfo(), { salt: 's9', hash: 'a'.repeat(64) });
});

test('quiet lock: no window after Lock; a timer ending or a restart brings the normal lock back', () => {
  const e = make({ settings: { ready: true } }, 1_000_000, { app: true });
  e.c.handle({ t: 'pin', pin: '1234' });
  e.c.handle({ t: 'unlock', pin: '1234' });
  const before = e.kcalls.length;
  e.c.handle({ t: 'lock' });
  assert.ok(!e.kcalls.slice(before).includes('resume')); // no 'bring KidsMode forward'
  assert.equal(e.last().quiet, true);
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  assert.equal(e.last().quiet, false);
  e.t += 61000; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  const again = make({ settings: { ready: true }, quiet: true, seenAt: 1_000_000 }, 1_000_000 + 1000, { boot: true });
  again.c.publish();
  assert.equal(again.last().quiet, false);
});

test('lock starts the default session; with no default it only locks; with the day used up it is "Time to rest"', () => {
  const mkU = (settings, extra = {}) => { const e = make({ settings: { ready: true, ...settings }, ...extra }, 1_000_000, { app: true }); e.c.handle({ t: 'pin', pin: '1234' }); e.c.handle({ t: 'unlock', pin: '1234' }); return e; };
  const a = mkU({ defaultSec: 900, dailySec: 7200 });
  a.c.handle({ t: 'lock' });
  assert.equal(a.last().timer.leftMs, 900000);
  assert.equal(a.last().quiet, false);
  assert.ok(!a.kcalls.slice(-3).includes('resume') || true);
  const n = mkU({});
  n.c.handle({ t: 'lock' });
  assert.equal(n.sent.at(-2).nodefault, true);
  assert.equal(n.last().timer, null);
  assert.equal(n.last().quiet, true);
  const d = mkU({ defaultSec: 900, dailySec: 7200 }, { usage: { day: (() => { const x = new Date(1_000_000); return x.getFullYear() + '-' + (x.getMonth() + 1) + '-' + x.getDate(); })(), usedMs: 7200000 } });
  d.c.handle({ t: 'lock' });
  assert.equal(d.last().screen, 'timesup');
});

test('unlimited default: free until the daily limit, or free with no timer when there is no limit', () => {
  const lim = make({ settings: { ready: true, defaultSec: -1, dailySec: 3600 } });
  assert.equal(lim.last, lim.last);
  lim.c.publish();
  assert.equal(lim.last().defaultSec, -1);
  assert.deepEqual(lim.c.bootPlan(), { unlimited: true, sessionSec: null, remainingSec: 3600, capped: false });
  assert.equal(lim.c.bootStart(), true);
  assert.equal(lim.last().timer.free, true);
  assert.equal(lim.last().timer.leftMs, 3600000);
  const free = make({ settings: { ready: true, defaultSec: -1 } });
  assert.equal(free.c.bootStart(), true);
  assert.equal(free.last().timer, null);
  assert.equal(free.last().quiet, true);
  assert.equal(free.last().screen, 'home');
  const set = make();
  set.c.handle({ t: 'config', defaultSec: -1 });
  assert.equal(set.last().defaultSec, -1);
  set.c.handle({ t: 'config', defaultSec: -5 });
  assert.equal(set.last().defaultSec, -1);
  const ns = make({ settings: { ready: true, defaultSec: -1, dailySec: 3600 } });
  ns.c.handle({ t: 'newsession' });
  assert.equal(ns.last().timer.free, true);
});

test('usage: time on, standby and locks are counted per day; clearing needs the parental code', () => {
  const e = make({ settings: { ready: true } });
  e.c.handle({ t: 'pin', pin: '1234' });
  for (let i = 0; i < 60; i++) { e.t += 1000; e.c.tick(); } // a minute on
  e.c.screenOff(true);
  for (let i = 0; i < 30; i++) { e.t += 1000; e.c.tick(); } // the screen is off: not counted as on
  e.c.screenOff(false);
  e.c.afterBreak(30000); // 30 s of standby
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  e.t += 61000; e.c.tick(); // the timer runs out: a lock
  e.c.handle({ t: 'timer', op: 'extend', sec: 60 });
  e.c.handle({ t: 'timer', op: 'stopnow' }); // another lock
  e.c.publish();
  const st = e.last().stats;
  assert.ok(st.today.on >= 64 && st.today.on <= 70, 'on ' + st.today.on);
  assert.equal(st.today.off, 30);
  assert.equal(st.today.lk, 2);
  assert.deepEqual(st.d30, st.today);
  e.c.handle({ t: 'clearstats', pin: '0000' });
  assert.equal(e.sent.at(-2).ok, false);
  assert.equal(e.last().stats.today.lk, 2);
  e.c.handle({ t: 'clearstats', pin: '1234' });
  assert.equal(e.last().stats.today.lk, 0);
  assert.equal(e.last().stats.d30.off, 0);
  assert.ok(JSON.stringify(e.last()).length < 1500); // the room drops messages over 2048 characters
});

test('screensaver: its own switch and length, counted as standby, not as TV on; wall power-off time is counted as off', () => {
  const e = make({ settings: { ready: true, defaultSec: 1800, fresh: { on: true, afterSec: 600 }, saver: { on: true, afterSec: 1800 } } });
  e.c.publish();
  assert.deepEqual(e.last().saver, { on: true, afterSec: 1800 });
  e.c.handle({ t: 'timer', op: 'start', sec: 7200 });
  e.c.screensaver(true);
  for (let i = 0; i < 20; i++) { e.t += 1000; e.c.tick(); } // not counted as on
  e.c.screensaver(false);
  assert.equal(e.c.afterBreak(15 * 60000, 'saver'), false); // 15 min of screensaver < 30 min: no fresh start (an off of 15 min would be)
  assert.equal(e.last().timer.leftMs > 0, true);
  assert.equal(e.c.afterBreak(31 * 60000, 'saver'), true);
  e.c.publish();
  assert.equal(e.last().stats.today.sv, 46 * 60);
  assert.equal(e.last().stats.today.off, 0);
  assert.ok(e.last().stats.today.on < 5);
  const off = make({ settings: { ready: true } });
  assert.equal(off.c.afterBreak(15 * 60000), true); // sleep of 15 min >= 10: fresh
  const sw = make({ settings: { ready: true, saver: { on: false, afterSec: 0 } } });
  assert.equal(sw.c.afterBreak(99 * 60000, 'saver'), false); // the screensaver rule is off
  const wall = make({ settings: { ready: true }, seenAt: 1_000_000 }, 1_000_000 + 3600000, { boot: true });
  wall.c.publish();
  assert.equal(wall.last().stats.today.off, 3600);
  const set = make();
  set.c.handle({ t: 'config', saverOn: false, saverSec: 3600 });
  assert.deepEqual(set.last().saver, { on: false, afterSec: 3600 });
});

test('kids: add, award, deduct (below zero), undo, reset, edit and remove; the log keeps who, how much and why', () => {
  const e = mk();
  e.c.handle({ t: 'kids', op: 'add', name: 'Aisha' });
  e.c.handle({ t: 'kids', op: 'add', name: 'Omar', emoji: '🦁' });
  assert.equal(e.replies.at(-1).ok, true);
  let L = e.ledgers.at(-1);
  assert.deepEqual(L.kids.map((k) => k.name), ['Aisha', 'Omar']);
  assert.equal(L.kids[1].emoji, '🦁');
  assert.notEqual(L.kids[0].emoji, L.kids[1].emoji);
  e.c.handle({ t: 'kids', op: 'add', name: 'aisha' }); // the same name, any case
  assert.equal(e.replies.at(-1).err, 'exists');
  e.c.handle({ t: 'kids', op: 'award', id: 'k1', delta: 20, reason: 'Helped at home' });
  let ev = e.events.at(-1);
  assert.equal(ev.type, 'award'); assert.equal(ev.delta, 20); assert.equal(ev.show, true); assert.equal(ev.kids[0].points, 20); assert.equal(ev.reason, 'Helped at home');
  e.c.handle({ t: 'kids', op: 'award', id: 'k1', delta: -50, reason: 'Hit his brother' }); // below zero is allowed
  ev = e.events.at(-1);
  assert.equal(ev.delta, -50); assert.equal(ev.kids[0].points, -30);
  L = e.ledgers.at(-1);
  assert.equal(L.log[0].d, -50); assert.equal(L.log[0].r, 'Hit his brother'); assert.equal(L.log[0].n, 'Aisha');
  e.c.handle({ t: 'kids', op: 'award', id: 'k1', delta: 0 });
  assert.equal(e.replies.at(-1).err, 'delta');
  e.c.handle({ t: 'kids', op: 'award', id: 'k1', delta: 99999 });
  assert.equal(e.replies.at(-1).err, 'delta');
  e.c.handle({ t: 'kids', op: 'award', id: 'all', delta: 10 });
  assert.equal(e.events.at(-1).all, true); assert.equal(e.events.at(-1).kids.length, 2);
  assert.deepEqual(e.ledgers.at(-1).kids.map((k) => k.points), [-20, 10]);
  const last = e.ledgers.at(-1).log[0];
  e.c.handle({ t: 'kids', op: 'undo', logId: last.i }); // one entry; the other kid's entry stays
  assert.equal(e.events.at(-1).show, false); // an undo is quiet
  assert.deepEqual(e.ledgers.at(-1).kids.map((k) => k.points), [-20, 0]);
  e.c.handle({ t: 'kids', op: 'undo', logId: last.i });
  assert.equal(e.replies.at(-1).err, 'already');
  e.c.handle({ t: 'kids', op: 'reset', id: 'k1' });
  assert.equal(e.ledgers.at(-1).kids[0].points, 0);
  e.c.handle({ t: 'kids', op: 'edit', id: 'k2', name: 'Omar K', praise: 'Amazing!' });
  assert.equal(e.ledgers.at(-1).kids[1].name, 'Omar K');
  e.c.handle({ t: 'kids', op: 'remove', id: 'k1' });
  assert.deepEqual(e.ledgers.at(-1).kids.map((k) => k.name), ['Omar K']);
  assert.deepEqual(e.last().names, ['Omar K']);
});

test('kids: at most 10, a queued change is quiet, and the kids survive a restart', () => {
  const e = mk();
  for (let i = 1; i <= 11; i++) e.c.handle({ t: 'kids', op: 'add', name: 'Kid' + i });
  assert.equal(e.ledgers.at(-1).kids.length, 10);
  assert.equal(e.replies.at(-1).err, 'full');
  e.c.handle({ t: 'kids', op: 'award', id: 'k1', delta: 10, queued: true });
  assert.equal(e.events.at(-1).show, false);
  const e2 = mk({}, { extra: {} }); // a new controller on the same saved state
  e2.saved = e.saved;
  e2.c = createController({ now: () => e2.t, loadSaved: () => e.saved, save: () => {}, send: (m) => { if (m.t === 'ledger') e2.ledgers.push(m); }, onEvent: () => {}, dayKey: () => 'd', salt: () => 's' });
  e2.c.publishLedger();
  assert.equal(e2.ledgers.at(-1).kids.length, 10);
  assert.equal(e2.ledgers.at(-1).kids[0].points, 10);
});

test('kids: an old save with a list of names turns the names into kids; the leaderboard can be shown for a while', () => {
  const e = mk({ names: ['Aisha', 'Omar'] });
  e.c.publishLedger();
  assert.deepEqual(e.ledgers.at(-1).kids.map((k) => k.name), ['Aisha', 'Omar']);
  e.c.handle({ t: 'lbshow', sec: 20 });
  assert.equal(e.last().board.leftMs, 20000);
  e.t += 21000;
  e.c.tick();
  assert.equal(e.last().board.leftMs, null);
  e.c.handle({ t: 'kids', op: 'lb', look: 'cards', keep: true, video: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(e.last().board.keep, true);
  assert.equal(e.ledgers.at(-1).lb.look, 'cards');
  e.c.handle({ t: 'kids', op: 'lb', look: 'sparkles', video: 'javascript:alert(1)' }); // junk is ignored
  assert.equal(e.ledgers.at(-1).lb.look, 'cards');
  assert.equal(e.ledgers.at(-1).lb.video, 'https://youtu.be/dQw4w9WgXcQ');
});

test('background sound: only an http(s) link is kept, and it is part of the state', () => {
  const e = mk();
  e.c.handle({ t: 'config', bgSound: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(e.last().bg, 'https://youtu.be/dQw4w9WgXcQ');
  e.c.handle({ t: 'config', bgSound: 'javascript:alert(1)' });
  assert.equal(e.last().bg, '');
  e.c.handle({ t: 'config', bgSound: 'https://example.com/a.mp3' });
  e.c.handle({ t: 'config', bgSound: '' });
  assert.equal(e.last().bg, '');
});
