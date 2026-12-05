import test from 'node:test';
import assert from 'node:assert/strict';
import { createController, MAX_MIN } from '../web/tv/controller.js';

const ID = 'dQw4w9WgXcQ';
function make(saved = null, t0 = 1_000_000) {
  const env = { t: t0, sent: [], saved, calls: [] };
  const player = { load: (id) => env.calls.push('load:' + id), stop: () => env.calls.push('stop'), pause: () => env.calls.push('pause'), resume: () => env.calls.push('resume') };
  env.c = createController({ now: () => env.t, loadSaved: () => env.saved, save: (s) => { env.saved = s; }, send: (m) => env.sent.push(m), player });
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
  assert.equal(e.last().timer.leftMs, MAX_MIN * 60000);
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
  const unlocked = make({ timer: null, timesUp: true });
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

test('kiosk commands reach the Android app only, and only the two known ones', () => {
  const asked = [];
  const mk = (isApp) => {
    const sent = [];
    const c = createController({ now: () => 1, send: (m) => sent.push(m), player: { load() {}, stop() {}, pause() {}, resume() {} }, isApp: () => isApp, kiosk: (op) => asked.push(op) });
    return { c, sent };
  };
  const inApp = mk(true);
  inApp.c.handle({ t: 'kiosk', op: 'exit' });
  inApp.c.handle({ t: 'kiosk', op: 'resume' });
  inApp.c.handle({ t: 'kiosk', op: 'release' });
  inApp.c.handle({ t: 'kiosk', op: 'format-the-tv' });
  assert.deepEqual(asked, ['exit', 'resume', 'release']);
  assert.equal(inApp.sent.at(-1).app, true);
  const inBrowser = mk(false);
  inBrowser.c.handle({ t: 'kiosk', op: 'exit' });
  assert.deepEqual(asked, ['exit', 'resume', 'release']);
  assert.equal(inBrowser.sent.at(-1).app, false);
});
