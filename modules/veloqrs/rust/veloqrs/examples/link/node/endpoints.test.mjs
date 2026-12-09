// The relay and STUN server a client names, and the invitation that carries them to the phone.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { RELAY, STUN, invitation, namedEndpoints, relayBase, stunUrl } from './link.mjs';

const own = { VELOQ_RELAY: ' wss://relay.example.org/rooms/ ', VELOQ_STUN: '203.0.113.9:3478' };

test('the relay and STUN server default to Veloqs and follow the environment', () => {
  assert.equal(relayBase({}), RELAY);
  assert.equal(stunUrl({}), STUN);
  assert.deepEqual(namedEndpoints({}), {});
  assert.equal(relayBase(own), 'wss://relay.example.org/rooms/');
  assert.equal(stunUrl(own), 'stun:203.0.113.9:3478');
  assert.deepEqual(namedEndpoints(own), {
    relay: 'wss://relay.example.org/rooms/',
    stun: '203.0.113.9:3478',
  });
});

test('an address of the wrong shape is refused rather than sent to a phone that cannot meet it', () => {
  for (const env of [
    { VELOQ_RELAY: 'https://relay.example.org/link/' },
    { VELOQ_RELAY: 'wss://relay.example.org/link' },
    { VELOQ_STUN: 'stun.example.org' },
    { VELOQ_STUN: 'stun.example.org:0' },
  ]) {
    assert.throws(() => namedEndpoints(env), /VELOQ_(RELAY|STUN)/);
  }
});

test('an invitation names the addresses only when the client has its own', () => {
  const base = { room: 'r', secret: Buffer.alloc(32, 7), fp: 'sha-256 AA:AA', now: 1000 };
  const plain = JSON.parse(invitation(base, {}));
  assert.equal(plain.v, 2);
  assert.equal('relay' in plain, false);
  assert.equal('stun' in plain, false);
  const named = JSON.parse(invitation(base, own));
  assert.equal(named.relay, 'wss://relay.example.org/rooms/');
  assert.equal(named.stun, '203.0.113.9:3478');
});
