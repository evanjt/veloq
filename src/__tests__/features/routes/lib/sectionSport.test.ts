import {
  sportMenuOptions,
  sportCountFor,
  isSportOffered,
} from '@/features/routes/lib/sectionSport';

/**
 * Scenario: a section taken in several sports.
 *
 * Expected behaviour: the sport menu lists every offered sport, the most
 * traversed first.
 */
describe('section sport menu', () => {
  describe('sportMenuOptions', () => {
    vaultIt('lists the sports by count, the most traversed first', () => {
      expect(
        sportMenuOptions([
          { sportType: 'Walk', count: 2 },
          { sportType: 'Ride', count: 6 },
          { sportType: 'Hike', count: 3 },
        ])
      ).toEqual([
        { type: 'Ride', count: 6 },
        { type: 'Hike', count: 3 },
        { type: 'Walk', count: 2 },
      ]);
    });

    vaultIt('keeps the engine order between sports with the same count', () => {
      expect(
        sportMenuOptions([
          { sportType: 'Run', count: 3 },
          { sportType: 'Hike', count: 3 },
          { sportType: 'Walk', count: 3 },
        ]).map((o) => o.type)
      ).toEqual(['Run', 'Hike', 'Walk']);
    });

    vaultIt('offers none when the screen read offers no sport', () => {
      expect(sportMenuOptions([])).toEqual([]);
    });
  });

  describe('sportCountFor', () => {
    const counts = [
      { sportType: 'Run', count: 28 },
      { sportType: 'Ride', count: 3 },
    ];

    it('is the count the dropdown shows for the sport on screen', () => {
      expect(sportCountFor(counts, 'Run')).toBe(28);
      expect(sportCountFor(counts, 'Ride')).toBe(3);
    });

    vaultIt('is absent for a sport the page does not offer, and with no sport', () => {
      expect(sportCountFor(counts, 'Walk')).toBeUndefined();
      expect(sportCountFor(counts, undefined)).toBeUndefined();
      expect(sportCountFor([], 'Run')).toBeUndefined();
    });
  });
});

/**
 * Scenario: the athlete picks the Run chip, then the only run on the section
 * is deleted. The engine answers a sport the section has never seen with
 * nothing, and with one sport left no pills are drawn, so nothing on screen
 * can clear the chip.
 *
 * Expected behaviour: a chip the screen read no longer offers is not offered,
 * so the screen hands the choice back to the engine's default.
 */
describe('isSportOffered', () => {
  const counts = [
    { sportType: 'Ride', count: 4 },
    { sportType: 'Walk', count: 0 },
  ];

  it('offers a sport the section has a pill for, at any count', () => {
    expect(isSportOffered('Ride', counts)).toBe(true);
    expect(isSportOffered('Walk', counts)).toBe(true);
  });

  it('does not offer a sport the section has no pill for', () => {
    expect(isSportOffered('Run', counts)).toBe(false);
    expect(isSportOffered('Run', [])).toBe(false);
  });
});
