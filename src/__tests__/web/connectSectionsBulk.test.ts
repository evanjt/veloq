/**
 * Scenario: the sections table offers Merge for a pair and Retire for any number of chosen rows.
 *
 * Expected behaviour: Merge is available for exactly two rows and says why not for one and for
 * three; Retire sends one delete per row and its undo one restore per row; a map click on a
 * line toggles that row in the chosen set.
 */

import {
  mergeAvailability,
  retireUndoWrites,
  retireWrites,
  toggleChosen,
} from '../../../web/connect/sectionsBulk';

describe('mergeAvailability', () => {
  it('is on for exactly two chosen rows', () => {
    expect(mergeAvailability(2)).toEqual({ enabled: true, reason: null });
  });

  vaultIt.each([0, 1, 3, 8])('is off for %i chosen rows, with its reason', (count) => {
    const { enabled, reason } = mergeAvailability(count);
    expect(enabled).toBe(false);
    expect(reason).toBe(count < 2 ? 'needTwo' : 'tooMany');
  });
});

describe('retire writes', () => {
  it('sends one delete per chosen id, in order', () => {
    expect(retireWrites(['a', 'b', 'c'])).toEqual([
      { method: 'section.delete', params: { id: 'a' } },
      { method: 'section.delete', params: { id: 'b' } },
      { method: 'section.delete', params: { id: 'c' } },
    ]);
  });

  it('undoes with one restore per id', () => {
    expect(retireUndoWrites(['a', 'b'])).toEqual([
      { method: 'section.restore', params: { id: 'a' } },
      { method: 'section.restore', params: { id: 'b' } },
    ]);
  });

  vaultIt('writes nothing for no ids', () => {
    expect(retireWrites([])).toEqual([]);
    expect(retireUndoWrites([])).toEqual([]);
  });
});

describe('toggleChosen', () => {
  it('adds an id that is not chosen, keeping order', () => {
    expect(toggleChosen(['a'], 'b')).toEqual(['a', 'b']);
  });

  vaultIt('removes one that is chosen', () => {
    expect(toggleChosen(['a', 'b'], 'a')).toEqual(['b']);
  });

  vaultIt('does not change the list it was given', () => {
    const held = ['a'];
    toggleChosen(held, 'b');
    expect(held).toEqual(['a']);
  });
});
