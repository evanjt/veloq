import { sportCountFor, isSportOffered } from '@/features/routes/lib/sectionSport';

/**
 * Scenario: a section taken in several sports.
 *
 * Expected behaviour: the sport menu lists every offered sport, the most
 * traversed first.
 */
describe('section sport menu', () => {
  describe('sportCountFor', () => {
    const counts = [
      { sportType: 'Run', count: 28 },
      { sportType: 'Ride', count: 3 },
    ];

    it('is the count the dropdown shows for the sport on screen', () => {
      expect(sportCountFor(counts, 'Run')).toBe(28);
      expect(sportCountFor(counts, 'Ride')).toBe(3);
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
