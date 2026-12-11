import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stateKey, dedupeKey } from '../../../oauth-proxy/src/keys';

describe('oauth state key namespace', () => {
  // Scenario: one KV namespace holds three kinds of key. The rate limiter writes
  // `rate:<ip>`, the webhook dedupe writes `dedup:<athlete>:<type>:<id>` and the
  // PKCE exchange writes `exchange:<code>`, but the OAuth `state` was stored
  // under the raw client-supplied string. A client choosing its own state can
  // therefore write or read either of the other two.
  //
  // Expected behaviour: every key in the namespace carries a prefix that says
  // what it is, the state included, so no client-supplied value can name
  // another kind of key.

  describe('the OAuth state key', () => {
    it('carries a prefix of its own', () => {
      expect(stateKey('abc')).toBe('state:abc');
    });

    it('cannot be made to name a rate-limit, dedupe or exchange key', () => {
      expect(stateKey('rate:1.2.3.4')).toBe('state:rate:1.2.3.4');
      expect(stateKey('dedup:i1:ACTIVITY:9')).toBe('state:dedup:i1:ACTIVITY:9');
      expect(stateKey('exchange:xyz')).toBe('state:exchange:xyz');
    });
  });

  describe('the app manifest', () => {
    const appJson = JSON.parse(readFileSync(resolve(__dirname, '../../../app.json'), 'utf8')) as {
      expo: Record<string, unknown>;
    };

    /// expo-camera's plugin defaults `recordAudioAndroid` to true, and with no
    /// entry in app.json a prebuild wrote RECORD_AUDIO into the manifest. The
    /// only camera use is the QR scanner, which records nothing.
    vaultIt('turns off the camera plugin audio permission', () => {
      const plugins = appJson.expo.plugins as (string | [string, Record<string, unknown>])[];
      const camera = plugins.find((p) => Array.isArray(p) && p[0] === 'expo-camera');
      expect(camera).toBeDefined();
      expect((camera as [string, Record<string, unknown>])[1]).toEqual({
        recordAudioAndroid: false,
      });
    });

    /// Passkeys are out of the app, so it claims no domain. An Associated Domains
    /// entry needs a matching entitlement in every provisioning profile, and the
    /// iOS release signing check refuses a profile that lacks one.
    vaultIt('declares no associated domain', () => {
      expect((appJson.expo.ios as Record<string, unknown>).associatedDomains).toBeUndefined();
    });
  });
});

describe('webhook dedupe timestamp', () => {
  // Scenario: wellness, fitness and sport-settings events carry no activity, so
  // a key built from athlete, type and activity alone is the same for every such
  // event in the dedupe window. A weight entry at 07:00 and an HRV entry at
  // 07:03 then read as one event delivered twice, and the second sends no push.
  //
  // Expected behaviour: the event timestamp is part of the key, so two distinct
  // events differ while a re-delivery of one event still matches itself.

  describe('the webhook dedupe key', () => {
    it('separates two events of one type with no activity', () => {
      const weight = dedupeKey('i123', 'WELLNESS_UPDATED', undefined, '2026-10-10T07:00:00Z');
      const hrv = dedupeKey('i123', 'WELLNESS_UPDATED', undefined, '2026-10-10T07:03:00Z');
      expect(weight).not.toBe(hrv);
    });

    it('separates two analyses of one activity', () => {
      const first = dedupeKey('i123', 'ACTIVITY_ANALYZED', '9001', '2026-10-10T07:00:00Z');
      const second = dedupeKey('i123', 'ACTIVITY_ANALYZED', '9001', '2026-10-10T07:02:00Z');
      expect(first).not.toBe(second);
    });

    it('matches a re-delivery of the same event', () => {
      const delivered = dedupeKey('i123', 'ACTIVITY_UPLOADED', '9001', '2026-10-10T07:00:00Z');
      const redelivered = dedupeKey('i123', 'ACTIVITY_UPLOADED', '9001', '2026-10-10T07:00:00Z');
      expect(redelivered).toBe(delivered);
    });

    vaultIt('stays stable when the event has no timestamp', () => {
      const once = dedupeKey('i123', 'FITNESS_UPDATED', undefined, undefined);
      const twice = dedupeKey('i123', 'FITNESS_UPDATED', undefined, undefined);
      expect(once).toBe(twice);
      expect(once).toBe('dedup:i123:FITNESS_UPDATED:none:none');
    });
  });
});
