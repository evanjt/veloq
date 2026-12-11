/**
 * Scenario: a library filled from imported files and recordings, signed in
 * with no intervals.icu account, and a ride imported into an intervals.icu
 * library.
 *
 * Expected behaviour: copy and figure labels follow the sources the library
 * holds and where the ride's figures were worked out, not the sign-in method.
 */
import { FfiActivityProvenance, FfiSourceKind } from 'veloqrs';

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
    expect(origin).toEqual({ intervals: false, garmin: false });
  });

  it('keeps an intervals.icu account listed beside imported files', () => {
    const origin = libraryOriginOf(
      [entry(FfiSourceKind.Intervals), entry(FfiSourceKind.Files)],
      'intervals'
    );
    expect(origin).toEqual({ intervals: true, garmin: false });
  });

  it('ignores a removed source', () => {
    const origin = libraryOriginOf([entry(FfiSourceKind.Garmin, false)], 'garmin');
    expect(origin).toEqual({ intervals: false, garmin: false });
  });

  it('falls back on the session source while the engine gives no list', () => {
    expect(libraryOriginOf(null, 'garmin')).toEqual({ intervals: false, garmin: true });
    expect(libraryOriginOf(undefined, 'intervals')).toEqual({ intervals: true, garmin: false });
    expect(libraryOriginOf(undefined, null)).toEqual({ intervals: false, garmin: false });
  });
});

describe('figuresWorkedOutHere', () => {
  it('labels an imported ride in an intervals.icu library', () => {
    expect(figuresWorkedOutHere(FfiActivityProvenance.FileOnPhone, false)).toBe(true);
    expect(figuresWorkedOutHere(FfiActivityProvenance.GarminOnPhone, false)).toBe(true);
  });

  it('leaves an intervals.icu ride unlabelled', () => {
    expect(figuresWorkedOutHere(FfiActivityProvenance.Intervals, false)).toBe(false);
    expect(figuresWorkedOutHere(null, false)).toBe(false);
  });

  it('labels every ride of a Garmin-only library', () => {
    expect(figuresWorkedOutHere(null, true)).toBe(true);
  });
});
