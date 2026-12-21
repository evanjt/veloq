/**
 * Scenario: seven lists said which sports are cycling, across two languages,
 * with memberships of two to nine, so an e-bike ride moved the FTP chart and
 * counted for nothing in the fitness gain the chart explains.
 *
 * Expected behaviour: the engine's `sport.rs` is the one owner, the TypeScript
 * copy is generated from it, and a change to either without the other fails.
 */

import {
  SPORT_FAMILIES,
  SPORT_FAMILY_MEMBERS,
  SPORT_SHADES,
} from '@/shared/native/sportTaxonomy.generated';

describe('the sport taxonomy', () => {
  it('puts no sport in two families', () => {
    const seen = new Set<string>();
    for (const family of ['cycling', 'running', 'walking', 'swimming'] as const) {
      for (const sport of SPORT_FAMILIES[family]) {
        expect(seen.has(sport)).toBe(false);
        seen.add(sport);
      }
    }
  });

  it('gives every named sport one drawn family, with snowshoe in winter and hiking on foot', () => {
    const seen = new Set<string>();
    for (const sports of Object.values(SPORT_FAMILY_MEMBERS)) {
      for (const sport of sports) {
        expect(seen.has(sport)).toBe(false);
        seen.add(sport);
      }
    }
    expect(SPORT_FAMILY_MEMBERS.Winter).toContain('Snowshoe');
    expect(SPORT_FAMILY_MEMBERS.Winter).toContain('IceSkate');
    expect(SPORT_FAMILY_MEMBERS.Foot).toEqual(expect.arrayContaining(['Walk', 'Hike']));
    expect(SPORT_FAMILY_MEMBERS.Water).toEqual(expect.arrayContaining(['Swim', 'Rowing']));
    expect(SPORT_SHADES[3]).toContain('IceSkate');
    expect(SPORT_SHADES[2]).toContain('Hike');
    for (const sport of ['StandUpPaddling', 'VirtualRow', 'Surfing', 'RollerSki', 'Squash']) {
      expect(seen.has(sport)).toBe(true);
    }
  });
});
