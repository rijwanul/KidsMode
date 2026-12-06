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
  e.c.handle({ t: 'timer', op: 'dismiss' });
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
  e.c.handle({ t: 'timer', op: 'dismiss' });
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
  e.c.handle({ t: 'timer', op: 'dismiss' });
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
