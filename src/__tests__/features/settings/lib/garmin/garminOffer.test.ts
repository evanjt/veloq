/**
 * Scenario: a download brings rides that intervals.icu holds back from Garmin
 * while the connector is off. The feed offers the connector once, with the count.
 * An athlete whose intervals.icu syncs Garmin is told before any ride arrives, and
 * one who holds a key while intervals.icu does not sync Garmin is pointed at the
 * intervals.icu connection that would bring Garmin activities in.
 *
 * Expected behaviour: a held-back offer is eligible only with the connector off and
 * at least one such ride. Not now holds it until a later download brings more such
 * rides than the count it was declined at. With no key held and intervals.icu
 * syncing Garmin, the offer is the standby line, which a decline does not hide. With
 * a key held and intervals.icu not syncing Garmin, the offer is the Sources line.
 */

import {
  afterGarminOfferDeclined,
  garminOffer,
  parseGarminOfferRecord,
} from '@/features/settings/lib/garmin/garminOffer';

const base = {
  connected: false,
  heldBack: 14,
  declinedAt: null as number | null,
  garminSyncs: null as boolean | null,
};

describe('the Garmin offer', () => {
  vaultIt('names the held-back rides while the connector is off', () => {
    expect(garminOffer(base)).toEqual({ kind: 'heldBack', count: 14 });
  });

  vaultIt('is ineligible with the connector on and intervals.icu not read', () => {
    expect(garminOffer({ ...base, connected: true })).toBeNull();
  });

  vaultIt('is ineligible when no ride was held back', () => {
    expect(garminOffer({ ...base, heldBack: 0 })).toBeNull();
  });

  vaultIt('is ineligible while the connection is unread', () => {
    expect(garminOffer({ ...base, connected: null })).toBeNull();
  });

  vaultIt('gives the standby line with no key when intervals.icu syncs Garmin', () => {
    expect(garminOffer({ ...base, heldBack: 0, garminSyncs: true })).toEqual({
      kind: 'usesGarmin',
    });
  });

  vaultIt('gives nothing with a key held while intervals.icu syncs Garmin', () => {
    expect(garminOffer({ ...base, connected: true, garminSyncs: true })).toBeNull();
  });

  vaultIt('gives the Sources line with a key held and intervals.icu not syncing Garmin', () => {
    expect(garminOffer({ ...base, connected: true, heldBack: 0, garminSyncs: false })).toEqual({
      kind: 'linkInIntervals',
    });
  });

  vaultIt('gives nothing with a key held before the intervals.icu record is read', () => {
    expect(garminOffer({ ...base, connected: true, garminSyncs: null })).toBeNull();
  });

  vaultIt('gives the held-back offer ahead of the standby line', () => {
    expect(garminOffer({ ...base, garminSyncs: true })).toEqual({ kind: 'heldBack', count: 14 });
  });

  it('holds after Not now until a later download brings more', () => {
    const declinedAt = afterGarminOfferDeclined(14);
    expect(garminOffer({ ...base, declinedAt })).toBeNull();
    expect(garminOffer({ ...base, heldBack: 13, declinedAt })).toBeNull();
    expect(garminOffer({ ...base, heldBack: 15, declinedAt })).toEqual({
      kind: 'heldBack',
      count: 15,
    });
  });

  it('keeps the standby line after Not now, since the decline is for the held-back card', () => {
    const declinedAt = afterGarminOfferDeclined(14);
    expect(garminOffer({ ...base, declinedAt, garminSyncs: true })).toEqual({
      kind: 'usesGarmin',
    });
  });

  it('keeps the highest count declined at', () => {
    expect(afterGarminOfferDeclined(3, 14)).toBe(14);
    expect(afterGarminOfferDeclined(20, 14)).toBe(20);
  });

  vaultIt('reads a stored record leniently', () => {
    expect(parseGarminOfferRecord('14')).toBe(14);
    expect(parseGarminOfferRecord(null)).toBeNull();
    expect(parseGarminOfferRecord('x')).toBeNull();
    expect(parseGarminOfferRecord('-2')).toBeNull();
  });
});
