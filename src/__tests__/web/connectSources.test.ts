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
      library: { bySource: [total('garmin', 40), total('files', 3, 1_710_000_000)] } as never,
      garmin: { status: 'keyNeeded', account: null, pull: null },
      profile: { name: 'Sam' } as never,
    });
    expect(rows.map((row) => row.id)).toEqual(['files', 'intervals', 'garmin']);
    expect(rows.find((row) => row.id === 'garmin')).toMatchObject({
      state: { kind: 'connector', status: 'keyNeeded' },
      activities: 40,
    });
    expect(rows.find((row) => row.id === 'files')).toMatchObject({
      activities: 3,
      newest: 1_710_000_000,
    });
    expect(rows.find((row) => row.id === 'intervals')).toMatchObject({
      account: 'Sam',
      activities: 0,
      newest: null,
    });
  });

  it('gives health sessions and phone recordings their own rows', () => {
    const rows = sourceRows({
      library: { bySource: [total('phone', 2), total('healthConnect', 5)] } as never,
      garmin: undefined,
      profile: undefined,
    });
    expect(rows.slice(0, 2).map((row) => [row.id, row.activities])).toEqual([
      ['phone', 2],
      ['healthConnect', 5],
    ]);
  });

  it('keeps the account rows when no reads have answered', () => {
    const rows = sourceRows({ library: undefined, garmin: undefined, profile: undefined });
    expect(rows.map((row) => row.id)).toEqual(['intervals', 'garmin']);
  });

  describe('each row reads its own source', () => {
    const entry = (kind: string, over: object = {}) => ({
      kind,
      scheme: null,
      accountRef: null,
      enabled: true,
      addedAt: 1,
      removedAt: null,
      lastSuccessAt: null,
      lastError: null,
      lastErrorReason: null,
      run: 'idle',
      ...over,
    });
    const rowsOf = (sources: object[]) =>
      sourceRows({
        library: { bySource: [total('files', 3)], sources } as never,
        garmin: { status: 'connected', account: '77', pull: null },
        profile: { name: 'Sam' } as never,
      });
    const state = (rows: ReturnType<typeof sourceRows>, id: string) =>
      rows.find((row) => row.id === id)?.state;

    it('does not give the running intervals.icu sync to an idle Garmin row', () => {
      const rows = rowsOf([entry('intervals', { run: 'running' }), entry('garmin')]);
      expect(state(rows, 'intervals')).toEqual({ kind: 'running' });
      expect(state(rows, 'garmin')).toEqual({ kind: 'connector', status: 'connected' });
    });

    it('puts a reason on the row of the source that failed and on no other', () => {
      const rows = rowsOf([
        entry('intervals'),
        entry('garmin', { lastError: 'key_rejected', lastErrorReason: 'unauthorized' }),
      ]);
      expect(state(rows, 'garmin')).toEqual({ kind: 'reason', reason: 'unauthorized' });
      expect(state(rows, 'intervals')).toEqual({ kind: 'connected' });
    });

    it('shows a paused source with the time it resumes', () => {
      const rows = rowsOf([
        entry('garmin', { run: { paused: { resumesAtMs: 1_700_000_000_000 } } }),
      ]);
      expect(state(rows, 'garmin')).toEqual({ kind: 'paused', resumesAtMs: 1_700_000_000_000 });
    });

    it('shows no reason for a removed source', () => {
      const rows = rowsOf([
        entry('garmin', {
          enabled: false,
          removedAt: 5,
          lastError: 'x',
          lastErrorReason: 'internal',
        }),
      ]);
      expect(state(rows, 'garmin')).toEqual({ kind: 'connector', status: 'connected' });
    });

    it('gives a files row no sync state, whatever the other sources are doing', () => {
      const rows = rowsOf([entry('intervals', { run: 'running' }), entry('files')]);
      expect(state(rows, 'files')).toEqual({ kind: 'imported' });
    });
  });

  describe('the rows the engine lists', () => {
    const entry = (kind: string, over: object = {}) => ({
      kind,
      enabled: true,
      needsAccess: false,
      lastErrorReason: null,
      run: 'idle',
      ...over,
    });
    const rowsOf = (sources: object[], bySource: object[] = []) =>
      sourceRows({
        library: { bySource, sources } as never,
        garmin: undefined,
        profile: undefined,
      });

    vaultIt('shows a connected Health Connect row whose read failed, with its reason', () => {
      const rows = rowsOf([entry('healthConnect', { lastErrorReason: 'internal' })]);
      expect(rows[0]).toMatchObject({
        id: 'healthConnect',
        state: { kind: 'reason', reason: 'internal' },
        activities: 0,
      });
    });

    vaultIt('keeps the engine order, then ride kinds, then the accounts not connected', () => {
      const rows = rowsOf(
        [entry('appleHealth'), entry('intervals'), entry('garmin', { enabled: false })],
        [total('phone', 1)]
      );
      expect(rows.map((row) => row.id)).toEqual(['appleHealth', 'intervals', 'phone', 'garmin']);
    });

    vaultIt('says a health source needs access or was removed', () => {
      const rows = rowsOf([
        entry('healthConnect', { needsAccess: true }),
        entry('appleHealth', { enabled: false }),
      ]);
      expect(rows.slice(0, 2).map((row) => row.state)).toEqual([
        { kind: 'accessNeeded' },
        { kind: 'removed' },
      ]);
    });
  });
});
