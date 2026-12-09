// Held reads: a read asked again carries the digest of the result it holds, and a phone that
// finds the result unchanged answers `same`. The phone here is a fixture on a fake data channel,
// so the session's own code answers the reads.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { session } from './link.mjs';
import * as protocol from './protocol.mjs';

const vectors = JSON.parse(readFileSync(new URL('../vectors.json', import.meta.url), 'utf8'));
const digestOf = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const RESULT = '{"cards": [{"id": "i1", "name": "Morning loop \\u00e9"}],  "matchedCount": 1}';

/** A phone that answers each method from `results`, as text, and `same` when the ask's `have` names it. */
function phoneWith(results, { sameAlways = false } = {}) {
  const asked = [];
  let deliver = () => {};
  const channel = {
    onOpen: (opened) => opened(),
    onClosed: () => {},
    onMessage: (handler) => {
      deliver = handler;
    },
    sendMessage(text) {
      const ask = JSON.parse(text);
      asked.push(ask);
      const body = results[ask.method];
      const same = sameAlways || ask.have === digestOf(body);
      const reply = same
        ? `{"id": ${ask.id}, "same": true}`
        : `{"id": ${ask.id}, "ok": true, "result": ${body}}`;
      queueMicrotask(() => deliver(reply));
    },
  };
  return { asked, channel };
}

test('a read asked again sends the digest of its result and takes the held result on same', async () => {
  const { asked, channel } = phoneWith({ 'feed.summary': RESULT });
  const s = session({ close() {} }, channel);
  const first = await s.read('feed.summary', { nowWallSeconds: 5 }, 1000);
  const second = await s.read('feed.summary', { nowWallSeconds: 5 }, 1000);
  assert.deepEqual(first, JSON.parse(RESULT));
  assert.deepEqual(second, first);
  assert.equal(asked[0].have, undefined);
  assert.equal(asked[1].have, digestOf(RESULT));
  assert.equal(asked[1].protocol, 4);
});

test('a read with other arguments is not answered from the hold', async () => {
  const { asked, channel } = phoneWith({ 'feed.summary': RESULT });
  const s = session({ close() {} }, channel);
  await s.read('feed.summary', { nowWallSeconds: 5 }, 1000);
  assert.deepEqual(await s.read('feed.summary', { nowWallSeconds: 6 }, 1000), JSON.parse(RESULT));
  assert.equal(asked[1].have, undefined);
});

test('same with nothing held is refused', async () => {
  const { channel } = phoneWith({ 'feed.summary': RESULT }, { sameAlways: true });
  const s = session({ close() {} }, channel);
  await assert.rejects(s.read('feed.summary', { nowWallSeconds: 5 }, 1000), /nothing held/);
});

test('the digest is of the result text as the phone sent it, not a re-serialised value', () => {
  assert.equal(
    protocol.rawMember('{"result": {"a" : "é"},  "id": 2}', 'result'),
    '{"a" : "é"}'
  );
  assert.throws(() => protocol.rawMember('{"id": 2}', 'result'), /carries no result/);
});

test('the raw result is found past nested brackets and strings', () => {
  const text = '{"id": 2, "result": {"s": "}{ \\" ]", "n": [1, {"x": 2}]}, "ok": true}';
  assert.equal(protocol.rawMember(text, 'result'), '{"s": "}{ \\" ]", "n": [1, {"x": 2}]}');
  assert.equal(protocol.rawMember('{"result":"short","id":7}', 'result'), '"short"');
});

test('the digest rule is the engines vector', () => {
  assert.equal(protocol.resultDigest(vectors.inputs.resultText), vectors.outputs.resultDigest);
});
