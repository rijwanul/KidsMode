import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoId, describeError, checkEmbeddable } from '../web/shared/yt.js';

const ID = 'dQw4w9WgXcQ';

test('parseVideoId accepts the common link shapes', () => {
  for (const s of [
    ID,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=42s&list=PL123`,
    `http://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `youtu.be/${ID}`,
    `www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=share`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `  https://youtu.be/${ID}  `,
  ]) assert.equal(parseVideoId(s), ID, s);
});

test('parseVideoId rejects everything else', () => {
  for (const s of ['', null, undefined, 'hello', 'https://example.com/watch?v=' + ID, 'https://youtube.com/watch?v=short',
    'https://youtube.com/playlist?list=PL123', 'https://evil.com/youtu.be/' + ID, 'javascript:alert(1)', ID + 'x'])
    assert.equal(parseVideoId(s), null, String(s));
});

test('describeError explains embed blocks and our own codes', () => {
  assert.match(describeError(101), /doesn't allow/);
  assert.match(describeError('150'), /doesn't allow/);
  assert.match(describeError(100), /not found/);
  assert.match(describeError('timesup'), /Time's up/);
  assert.match(describeError('network'), /internet/);
  assert.match(describeError(999), /could not be played/);
});

test('checkEmbeddable maps oEmbed answers', async () => {
  const f = (status, body = {}) => async () => ({ status, json: async () => body });
  assert.deepEqual(await checkEmbeddable(ID, f(200, { title: 'Song' })), { ok: true, title: 'Song' });
  assert.deepEqual(await checkEmbeddable(ID, f(401)), { ok: false, reason: 'noembed' });
  assert.deepEqual(await checkEmbeddable(ID, f(404)), { ok: false, reason: 'notfound' });
  assert.deepEqual(await checkEmbeddable(ID, f(500)), { ok: null });
  assert.deepEqual(await checkEmbeddable(ID, async () => { throw new Error('offline'); }), { ok: null });
});
