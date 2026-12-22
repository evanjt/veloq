/**
 * Scenario: a database that could not be opened is renamed aside and a fresh
 * one takes its place. The athlete opens the app to an empty feed, an empty
 * routes tab and a sync starting from nothing, which reads as a first install
 * and as their history being gone. Their sections, ledger, pins and
 * suppressions all came across and nothing says so.
 *
 * Expected behaviour: the notice names only what was actually kept. A count of
 * zero is left out rather than printed, because "0 pins kept" reads as a loss
 * to an athlete who never had one. A report with nothing in it is still a
 * quarantine, and answers an empty list rather than no notice, because the
 * athlete who lost everything is the one who most needs telling.
 */

import {
  quarantineNoticeParts,
  quarantineRidesLost,
  quarantineSettingsUnread,
} from '@/features/settings/lib/backup/quarantineNotice';

const none = {
  history: 0,
  geometry: 0,
  pins: 0,
  sections: 0,
  intents: 0,
  recordings: 0,
  routeNames: 0,
  ridesCarried: 0,
  ridesLost: 0,
  settings: 0,
  settingsUnread: false,
};

describe('quarantineNoticeParts', () => {
  it('is nothing when there was no quarantine', () => {
    expect(quarantineNoticeParts(null)).toBeNull();
  });

  it('names only the counts that are not zero', () => {
    expect(quarantineNoticeParts({ ...none, sections: 14, history: 92 })).toEqual([
      { key: 'sections', count: 14 },
      { key: 'history', count: 92 },
    ]);
  });

  it('names salvaged pending recordings and route names even without section rows', () => {
    const report = { ...none, recordings: 2, routeNames: 3 };
    expect(quarantineNoticeParts(report)).toEqual([
      { key: 'recordings', count: 2 },
      { key: 'routeNames', count: 3 },
    ]);
  });

  it('keeps a fixed order, so the sentence does not reshuffle between athletes', () => {
    const all = { ...none, history: 1, geometry: 2, pins: 3, sections: 4, intents: 5 };
    expect(quarantineNoticeParts(all)?.map((p) => p.key)).toEqual([
      'sections',
      'history',
      'geometry',
      'pins',
      'intents',
    ]);
  });

  it("leads with the athlete's own sections, which is what they would miss", () => {
    expect(quarantineNoticeParts({ ...none, pins: 3, sections: 1 })?.[0]).toEqual({
      key: 'sections',
      count: 1,
    });
  });

  it('leads with the rides no sync brings back, ahead of the sections', () => {
    expect(quarantineNoticeParts({ ...none, sections: 2, ridesCarried: 3 })).toEqual([
      { key: 'ridesCarried', count: 3 },
      { key: 'sections', count: 2 },
    ]);
  });

  it('names the export and backup choices among what was kept', () => {
    expect(quarantineNoticeParts({ ...none, settings: 6 })).toEqual([
      { key: 'settings', count: 6 },
    ]);
  });

  it('says the choices could not be read only when the settings table could not be', () => {
    expect(quarantineSettingsUnread({ ...none, settingsUnread: true })).toBe(true);
    expect(quarantineSettingsUnread({ ...none, settings: 6 })).toBe(false);
    expect(quarantineSettingsUnread(none)).toBe(false);
    expect(quarantineSettingsUnread(null)).toBe(false);
  });

  it('counts the rides lost apart from what was kept', () => {
    const report = { ...none, ridesLost: 4 };
    expect(quarantineNoticeParts(report)).toEqual([]);
    expect(quarantineRidesLost(report)).toBe(4);
    expect(quarantineRidesLost(none)).toBe(0);
    expect(quarantineRidesLost(null)).toBe(0);
    expect(quarantineRidesLost({ ...none, ridesLost: Number.NaN })).toBe(0);
  });
});
