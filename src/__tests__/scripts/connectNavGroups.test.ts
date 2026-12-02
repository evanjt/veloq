/**
 * Scenario: the sidebar groups its pages by what each one holds, and the settings page sits apart
 * at the foot of the sidebar.
 *
 * Expected behaviour: settings is the only entry in the last group, which has no title and holds
 * nothing else; recordings sits with the activities entry, since both hold the athlete's own data;
 * the strength pages share a group; every page keeps one chord and no two pages share a chord.
 */

import { NAV } from '../../../web/connect/pages';

const groupOf = (key: string) => NAV.find((group) => group.entries.some((e) => e.key === key));

describe('the sidebar groups', () => {
  it('leaves settings alone in the last group, which has no title', () => {
    const last = NAV[NAV.length - 1];
    expect(last.title).toBeNull();
    expect(last.entries.map((entry) => entry.key)).toEqual(['settings']);
  });

  it('keeps settings out of every content group', () => {
    const content = NAV.slice(0, -1).flatMap((group) => group.entries.map((entry) => entry.key));
    expect(content).not.toContain('settings');
  });

  it('puts recordings with the activities entry', () => {
    const keys = groupOf('recordings')?.entries.map((entry) => entry.key);
    expect(keys).toContain('feed');
  });

  it('puts the strength page and the workouts page in one group', () => {
    expect(groupOf('strength')?.entries.map((entry) => entry.key)).toEqual([
      'strength',
      'workouts',
    ]);
  });

  it('gives every page one chord and no two pages a shared chord', () => {
    const chords = NAV.flatMap((group) => group.entries.map((entry) => entry.chord));
    expect(new Set(chords).size).toBe(chords.length);
    expect(chords).toHaveLength(10);
  });
});
