import test from 'node:test';
import assert from 'node:assert/strict';
import { createController, MAX_SEC } from '../web/tv/controller.js';

const ID = 'dQw4w9WgXcQ';
function make(saved = null, t0 = 1_000_000, { app = false, mode = 'youtube' } = {}) {
  const env = { t: t0, sent: [], saved: saved || { settings: { mode } }, calls: [], kcalls: [] };
  const player = { load: (id) => env.calls.push('load:' + id), stop: () => env.calls.push('stop'), pause: () => env.calls.push('pause'), resume: () => env.calls.push('resume') };
  env.c = createController({ now: () => env.t, loadSaved: () => env.saved, save: (s) => { env.saved = s; }, send: (m) => env.sent.push(m), player, isApp: () => app, kiosk: (op) => env.kcalls.push(op) });
  env.last = () => env.sent.at(-1);
  return env;
}

test('play shows the video; stop and ended go home', () => {
  const e = make();
  e.c.handle({ t: 'play', id: ID, title: 'Song' });
  assert.deepEqual(e.calls, ['load:' + ID]);
  assert.equal(e.last().screen, 'playing');
  assert.deepEqual(e.last().video, { id: ID, title: 'Song' });
  e.c.handle({ t: 'pause' }); e.c.handle({ t: 'resume' });
  assert.deepEqual(e.calls, ['load:' + ID, 'pause', 'resume']);
  e.c.handle({ t: 'stop' });
  assert.equal(e.last().screen, 'home');
  e.c.handle({ t: 'play', id: ID });
  e.c.playerState('ended');
  assert.equal(e.last().screen, 'home');
});

test('bad ids and unknown commands change nothing harmful', () => {
  const e = make();
  e.c.handle({ t: 'play', id: 'nope' });
  assert.equal(e.last().screen, 'home');
  assert.equal(e.last().error.code, 2);
  assert.deepEqual(e.calls, []);
  const n = e.sent.length;
  e.c.handle({ t: 'constructor' }); e.c.handle({ t: 'toString' }); e.c.handle(null); e.c.handle({});
  assert.equal(e.sent.length, n);
});

test('an embed-blocked video is reported and the TV goes to the neutral home screen', () => {
  const e = make();
  e.c.handle({ t: 'play', id: ID });
  e.c.playerError(101);
  assert.equal(e.last().screen, 'home');
  assert.deepEqual(e.last().error, { code: 101, id: ID });
  assert.ok(e.calls.includes('stop'));
  e.c.handle({ t: 'play', id: ID }); // the next play clears the error
  assert.equal(e.last().error, null);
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

test("time's up: stops the video, locks play, only the parent can clear it", () => {
  const e = make();
  e.c.handle({ t: 'play', id: ID });
  e.c.handle({ t: 'timer', op: 'start', min: 5 });
  e.t += 5 * 60000 - 1; e.c.tick();
  assert.equal(e.last().screen, 'playing');
  e.t += 1; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  assert.equal(e.last().video, null);
  assert.ok(e.calls.includes('stop'));
  e.c.handle({ t: 'play', id: ID });
  assert.equal(e.last().screen, 'timesup');
  assert.equal(e.last().error.code, 'timesup');
  e.c.handle({ t: 'timer', op: 'dismiss' }); // there is no dismiss: it would be a free pass for the rest of the day
  assert.equal(e.last().screen, 'timesup');
  e.c.handle({ t: 'timer', op: 'extend', sec: 600 }); // only more time lifts it
  assert.equal(e.last().screen, 'home');
  assert.equal(e.last().error, null); // the warning goes away with the lock
  e.c.handle({ t: 'play', id: ID });
  assert.equal(e.last().screen, 'playing');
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
  e.c.handle({ t: 'play', id: ID });
  e.c.handle({ t: 'timer', op: 'start', min: 60 });
  e.c.handle({ t: 'timer', op: 'stopnow' });
  assert.equal(e.last().screen, 'timesup');
  assert.equal(e.last().timer, null);
});

test('a restart does not reset the timer, and time that ran out while off still locks', () => {
  const e = make();
  e.c.handle({ t: 'timer', op: 'start', min: 30 });
  const saved = e.saved;
  const later = make(JSON.parse(JSON.stringify(saved)), e.t + 10 * 60000); // TV came back 10 minutes later
  later.c.publish();
  assert.equal(later.last().timer.leftMs, 20 * 60000);
  const tooLate = make(JSON.parse(JSON.stringify(saved)), e.t + 31 * 60000);
  tooLate.c.publish();
  assert.equal(tooLate.last().screen, 'timesup');
  const unlocked = make({ timer: null, timesUp: true, settings: { mode: 'youtube' } });
  unlocked.c.publish();
  assert.equal(unlocked.last().screen, 'timesup'); // power-cycling the TV does not clear it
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

test('first run: nothing works until a mode is chosen, from the TV or a phone', () => {
  const e = make({});
  e.c.publish();
  assert.equal(e.last().screen, 'setup');
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  e.c.handle({ t: 'play', id: ID });
  e.c.handle({ t: 'break', sec: 60 });
  assert.equal(e.last().timer, null);
  assert.equal(e.last().screen, 'setup');
  e.c.handle({ t: 'config', mode: 'nonsense' });
  assert.equal(e.last().screen, 'setup');
  e.c.handle({ t: 'config', mode: 'youtube', defaultSec: 1800 });
  assert.equal(e.last().screen, 'home');
  assert.equal(e.last().mode, 'youtube');
  assert.equal(e.last().defaultSec, 1800);
  assert.equal(e.last().sticky, true); // on by default
  const again = make(e.saved); // a restart keeps the choice
  again.c.publish();
  assert.equal(again.last().mode, 'youtube');
});

test('timer-only mode: no videos, and the app steps aside while the timer runs', () => {
  const e = make(null, 1_000_000, { app: true, mode: 'timer' });
  e.c.handle({ t: 'play', id: ID });
  assert.equal(e.last().error.code, 'timermode');
  assert.deepEqual(e.calls, []);
  e.c.handle({ t: 'timer', op: 'start', sec: 600 });
  assert.equal(e.kcalls.at(-1), 'pause:600');
  e.t += 100000;
  e.c.handle({ t: 'timer', op: 'extend', sec: 60 });
  assert.equal(e.kcalls.at(-1), 'pause:560');
  e.t += 560000; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  assert.equal(e.kcalls.at(-1), 'resume'); // the kiosk comes back with the time's up screen
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  e.c.handle({ t: 'timer', op: 'cancel' });
  assert.equal(e.kcalls.at(-1), 'resume');
});

test('youtube mode: the timer does not make the app step aside', () => {
  const e = make(null, 1_000_000, { app: true });
  e.c.handle({ t: 'timer', op: 'start', sec: 600 });
  assert.ok(!e.kcalls.some((k) => k.startsWith('pause:')));
});

test('take a break: steps aside, pauses the video, ends by itself or on request', () => {
  const e = make(null, 1_000_000, { app: true });
  e.c.handle({ t: 'play', id: ID });
  e.c.handle({ t: 'break', sec: 900 });
  assert.equal(e.kcalls.at(-1), 'pause:900');
  assert.ok(e.calls.includes('pause'));
  assert.equal(e.last().paused, true);
  assert.equal(e.last().brk.leftMs, 900000);
  e.t += 900000; e.c.tick();
  assert.equal(e.last().brk, null);
  assert.equal(e.kcalls.at(-1), 'resume');
  e.c.handle({ t: 'break', sec: 600 });
  e.c.handle({ t: 'break', op: 'end' });
  assert.equal(e.last().brk, null);
  assert.equal(e.kcalls.at(-1), 'resume');
  e.c.handle({ t: 'break', sec: 0 }); e.c.handle({ t: 'break', sec: 'x' });
  assert.equal(e.last().brk, null);
});

test('sticky: on by default, saved, tells the app, and a break does nothing when it is off', () => {
  const e = make(null, 1_000_000, { app: true });
  e.c.publish();
  assert.equal(e.kcalls[0], 'sticky:on');
  e.c.handle({ t: 'play', id: ID });
  e.c.handle({ t: 'config', sticky: false });
  assert.equal(e.last().sticky, false);
  assert.equal(e.kcalls.at(-1), 'sticky:off');
  assert.equal(e.last().paused, true); // the video must not play on behind other apps
  e.c.handle({ t: 'break', sec: 300 });
  assert.ok(!e.kcalls.some((k) => k.startsWith('pause:')));
  const again = make(e.saved, 1_000_000, { app: true });
  again.c.publish();
  assert.equal(again.last().sticky, false);
  again.c.handle({ t: 'config', sticky: true });
  assert.equal(again.kcalls.at(-1), 'sticky:on');
});

test('default timer starts after a power-off, but never replaces a running timer or time\'s up', () => {
  const e = make({ settings: { mode: 'youtube', defaultSec: 1800 } });
  assert.equal(e.c.bootStart(), true);
  assert.equal(e.last().timer.leftMs, 1800000);
  const running = make({ settings: { mode: 'youtube', defaultSec: 1800 }, timer: { endsAt: 1_000_000 + 600000, totalMs: 3600000 } });
  assert.equal(running.c.bootStart(), false);
  running.c.publish();
  assert.equal(running.last().timer.leftMs, 600000); // the phone's timer continues as is
  const locked = make({ settings: { mode: 'youtube', defaultSec: 1800 }, timesUp: true });
  assert.equal(locked.c.bootStart(), false);
  assert.equal(make({ settings: { mode: 'youtube' } }).c.bootStart(), false); // no default set
  assert.equal(make({}).c.bootStart(), false); // still in first-run setup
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
  const e = make({ settings: { mode: 'youtube', ...settings }, ...extra }, t0, { app });
  e.events = [];
  e.replies = [];
  e.c = createController({
    now: () => e.t, loadSaved: () => e.saved, save: (s) => { e.saved = s; },
    send: (m) => (m.t === 'reply' ? e.replies : e.sent).push(m), player: { load() {}, stop() {}, pause() {}, resume() {} },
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

test('a break counts toward the day and is allowed even when the limit is used up', () => {
  const e = mk({ dailySec: 1800 }, { app: true });
  e.c.handle({ t: 'timer', op: 'start', sec: 1800 });
  e.t += 1800 * 1000; e.c.tick();
  assert.equal(e.last().screen, 'timesup');
  e.c.handle({ t: 'break', sec: 600 });
  assert.equal(e.last().brk.leftMs, 600000);
  assert.equal(e.kcalls.at(-1), 'pause:600');
  e.c.handle({ t: 'break', op: 'end' }); // cut short: the unused time is given back
  assert.equal(e.last().remainingSec, 0);
  const f = mk({ dailySec: 7200 }, { app: true });
  f.c.handle({ t: 'break', sec: 900 });
  assert.equal(f.last().remainingSec, 7200); // time not yet used still counts as left
  f.t += 900 * 1000; f.c.tick();
  assert.equal(f.last().remainingSec, 7200 - 900);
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
  assert.equal(e.kcalls.at(-1) === 'resume' || e.kcalls.includes('sticky:off'), true);
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  e.c.handle({ t: 'break', sec: 60 });
  e.c.handle({ t: 'config', sticky: true });
  assert.equal(e.last().timer, null);
  assert.equal(e.last().brk, null);
  assert.equal(e.last().sticky, false);
  e.c.handle({ t: 'play', id: ID });
  assert.equal(e.last().screen, 'playing');
  const again = mk({ dailySec: 3600 }, { extra: e.saved }); // stays unlocked after a restart
  again.c.publish();
  assert.equal(again.last().unlocked, true);
  e.c.handle({ t: 'lock' });
  assert.equal(e.last().unlocked, false);
  assert.equal(e.last().sticky, true);
  assert.equal(e.kcalls.at(-1), 'sticky:on');
  e.c.handle({ t: 'timer', op: 'start', sec: 60 });
  assert.equal(e.last().timer.leftMs, 60000);
});

test('message board: rewards need a good name and 10, 20 or 50 points; general messages are text only', () => {
  const e = mk();
  e.c.handle({ t: 'board', kind: 'reward', name: ' Aisha  ', points: 30 });
  assert.equal(e.events.length, 0);
  e.c.handle({ t: 'board', kind: 'reward', name: ' Aisha  ', points: 20 });
  assert.deepEqual(e.events.at(-1), { type: 'reward', name: 'Aisha', points: 20 });
  assert.deepEqual(e.last().names, ['Aisha']); // saved for next time
  e.c.handle({ t: 'board', kind: 'reward', name: 'All', points: 50 });
  assert.deepEqual(e.last().names, ['Aisha']); // "All" is not a saved name
  e.c.handle({ t: 'board', kind: 'general', text: 'Dinner time!' });
  assert.deepEqual(e.events.at(-1), { type: 'general', text: 'Dinner time!' });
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
