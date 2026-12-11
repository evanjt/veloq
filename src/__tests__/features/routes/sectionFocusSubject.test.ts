/**
 * Scenario: History "Show on map" holds a version selection on the card's host and the section
 * map draws and frames that version; the chart's chosen attempt is the host's effort selection
 * when the card sits over a map, so opening another card and coming back keeps it.
 */
import { selectionFrame } from '@/features/maps/lib/selectionFrame';
import {
  chosenAttemptPoint,
  focusedVersion,
  versionSelection,
} from '@/features/routes/lib/sectionFocusSubject';
import type { MapSelection } from '@/shared/app/mapSelection';

describe('focusedVersion', () => {
  it('reads the version a selection holds', () => {
    expect(focusedVersion(versionSelection(4), undefined)).toBe(4);
  });

  it('falls back to a previewed version when no version is held', () => {
    expect(focusedVersion(null, '2')).toBe(2);
    expect(focusedVersion({ kind: 'effort', id: 'a1' }, '2')).toBe(2);
  });

  vaultIt('is null for neither, or for a version that is not a whole number', () => {
    expect(focusedVersion(null, undefined)).toBeNull();
    expect(focusedVersion({ kind: 'version', id: 'x' }, undefined)).toBeNull();
    expect(focusedVersion(null, '1.5')).toBeNull();
  });

  it('prefers the held version over a preview', () => {
    expect(focusedVersion(versionSelection(7), '2')).toBe(7);
  });
});

describe('selectionFrame for a version', () => {
  it('frames every point of the version line', () => {
    const bounds = selectionFrame(versionSelection(3), [
      [8.0, 47.0],
      [8.2, 47.1],
      [8.1, 46.9],
    ]);
    expect(bounds).toEqual({ sw: [8.0, 46.9], ne: [8.2, 47.1] });
  });

  vaultIt('is null for a version with no line', () => {
    expect(selectionFrame(versionSelection(3), [])).toBeNull();
  });
});

describe('chosenAttemptPoint', () => {
  const shown = [
    { id: 'p1', activityId: 'a1' },
    { id: 'p2', activityId: 'a2' },
    { id: 'p3', activityId: 'a2' },
  ];
  const effort = (id: string): MapSelection => ({ kind: 'effort', id });

  it('over a map, takes the host selection and ignores the local pick', () => {
    expect(chosenAttemptPoint(shown, effort('a1'), 'p2', true)?.id).toBe('p1');
  });

  it('over a map, keeps the pick when the card was left and returned to', () => {
    expect(chosenAttemptPoint(shown, effort('a2'), null, true)?.activityId).toBe('a2');
  });

  it('over a map with a non-effort selection, nothing is chosen', () => {
    expect(chosenAttemptPoint(shown, versionSelection(2), 'p1', true)).toBeUndefined();
  });

  it('with no map, the local pick stands', () => {
    expect(chosenAttemptPoint(shown, null, 'p3', false)?.id).toBe('p3');
    expect(chosenAttemptPoint(shown, null, null, false)).toBeUndefined();
  });

  vaultIt('is undefined when the selected attempt is not on the chart', () => {
    expect(chosenAttemptPoint(shown, effort('gone'), null, true)).toBeUndefined();
  });
});
