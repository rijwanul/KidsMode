import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256 } from '../web/shared/sha256.js';

test('sha256 matches Node for short, block-edge and long inputs', () => {
  for (const t of ['', 'abc', 'salt:1234', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000), 'äöü']) {
    assert.equal(sha256(t), createHash('sha256').update(t).digest('hex'));
  }
});
