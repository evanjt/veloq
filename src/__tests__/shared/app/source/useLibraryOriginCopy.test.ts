/**
 * Scenario: a library filled from imported files and recordings, signed in
 * with no intervals.icu account, and a ride imported into an intervals.icu
 * library.
 *
 * Expected behaviour: copy and figure labels follow the sources the library
 * holds and where the ride's figures were worked out, not the sign-in method.
 */
import { FfiSourceKind } from 'veloqrs';

import { libraryOriginOf } from '@/shared/app/source/useLibraryOrigin';
import { figuresWorkedOutHere } from '@/features/activity/components/stats/figureOrigin';

const entry = (kind: FfiSourceKind, enabled = true) =>
  ({ kind, enabled }) as Parameters<typeof libraryOriginOf>[0] extends
    readonly (infer E)[] | null | undefined
    ? E
    : never;

describe('libraryOriginOf', () => {
  it('names no account for a files and recordings library, whatever the session says', () => {
    const origin = libraryOriginOf(
      [entry(FfiSourceKind.Files), entry(FfiSourceKind.Phone)],
      'files'
    );
    expect(origin).toEqual({
      intervals: false,
      garmin: false,
      healthConnect: false,
      appleHealth: false,
    });
  });

  it('keeps an intervals.icu account listed beside imported files', () => {
    const origin = libraryOriginOf(
      [entry(FfiSourceKind.Intervals), entry(FfiSourceKind.Files)],
      'intervals'
    );
    expect(origin).toEqual({
      intervals: true,
      garmin: false,
      healthConnect: false,
      appleHealth: false,
    });
  });

  it('ignores a removed source', () => {
    const origin = libraryOriginOf([entry(FfiSourceKind.Garmin, false)], 'garmin');
    expect(origin).toEqual({
      intervals: false,
      garmin: false,
      healthConnect: false,
      appleHealth: false,
    });
  });

  it('falls back on the session source while the engine gives no list', () => {
    expect(libraryOriginOf(null, 'garmin')).toEqual({
      intervals: false,
      garmin: true,
      healthConnect: false,
      appleHealth: false,
    });
    expect(libraryOriginOf(undefined, 'intervals')).toEqual({
      intervals: true,
      garmin: false,
      healthConnect: false,
      appleHealth: false,
    });
    expect(libraryOriginOf(undefined, null)).toEqual({
      intervals: false,
      garmin: false,
      healthConnect: false,
      appleHealth: false,
    });
  });
});

describe('figuresWorkedOutHere', () => {
  it('follows the detail read and names nothing before it answers', () => {
    expect(figuresWorkedOutHere({ figuresComputedHere: true })).toBe(true);
    expect(figuresWorkedOutHere({ figuresComputedHere: false })).toBe(false);
    expect(figuresWorkedOutHere(null)).toBe(false);
    expect(figuresWorkedOutHere(undefined)).toBe(false);
  });
});
