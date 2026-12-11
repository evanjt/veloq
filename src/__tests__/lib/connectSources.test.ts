/**
 * Scenario: the Sources table is built from the library's totals by source, the account reads and
 * the Garmin connector's state.
 *
 * Expected behaviour: an account source always has a row; a file or recording source has one only
 * when the library holds activities from it; each row carries its count and newest ride.
 */

import { sourceRows } from '../../../web/connect/sources';

const total = (source: string, activities: number, lastStart = 1_700_000_000) => ({
  year: null,
  source,
  activities,
  withTrack: 0,
  withStreams: 0,
  withOriginal: 0,
  streamBytes: 0,
  originalBytes: 0,
  firstStart: 1_600_000_000,
  lastStart,
});

describe('sourceRows', () => {
  it('lists the account sources and only the file sources that hold activities', () => {
    const rows = sourceRows({
      library: { bySource: [total('garmin', 40), total('file', 3, 1_710_000_000)] } as never,
      garmin: { status: 'keyNeeded', account: null, pull: null },
      profile: { name: 'Sam' } as never,
    });
    expect(rows.map((row) => row.id)).toEqual(['intervals', 'garmin', 'file']);
    expect(rows.find((row) => row.id === 'garmin')).toMatchObject({
      state: 'keyNeeded',
      activities: 40,
    });
    expect(rows.find((row) => row.id === 'file')).toMatchObject({
      activities: 3,
      newest: 1_710_000_000,
    });
    expect(rows.find((row) => row.id === 'intervals')).toMatchObject({
      account: 'Sam',
      activities: 0,
      newest: null,
    });
  });

  it('keeps the account rows when no reads have answered', () => {
    const rows = sourceRows({ library: undefined, garmin: undefined, profile: undefined });
    expect(rows.map((row) => row.id)).toEqual(['intervals', 'garmin']);
  });
});
