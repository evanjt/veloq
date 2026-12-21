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

import { afterGarminOfferDeclined, garminOffer } from '@/features/settings/lib/garmin/garminOffer';

const base = {
  connected: false,
  heldBack: 14,
  declinedAt: null as number | null,
  garminSyncs: null as boolean | null,
};

describe('the Garmin offer', () => {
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
});
