/**
 * Scenario: a table's selection is exported as one zip of the chosen format.
 *
 * Expected behaviour: each selected id is asked of the phone's own export method; the files the
 * phone answers are written into one zip, GPX as the text the phone wrote and FIT as the bytes
 * its base64 text holds; a row with no file (no track, or a track the export privacy trim
 * removed) or whose request fails is skipped and named; when no row has a file nothing is saved.
 * The zip is a valid archive: its entries hold the stored bytes and carry their CRC-32. The
 * archive is named for the day it was exported, which the caller passes in.
 */

import { saveBytes } from '../../../web/connect/download';
import type { QueryClient } from '../../../web/connect/query';
import { exportBuilderHref } from '../../../web/connect/exportBuilder';
import {
  builderHrefOf,
  exportSelection,
  selectionListed,
} from '../../../web/connect/selectionExport';
import { crc32, zipOf } from '../../../web/connect/zip';

jest.mock('../../../web/connect/download', () => ({ saveText: jest.fn(), saveBytes: jest.fn() }));

function phoneOf(answers: Record<string, (args: { id: string }) => unknown>, listed?: string[]) {
  const asked: [string, object][] = [];
  const queries = {
    lists: (method: string) => (listed ?? Object.keys(answers)).includes(method),
    fetch: async (method: string, args: { id: string }) => {
      asked.push([method, args]);
      return answers[method]?.(args);
    },
  } as unknown as QueryClient;
  return { queries, asked };
}

const DAY = '2026-05-02';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** Reads a stored archive back through its central directory, checking each entry's CRC-32. */
function unzipStored(archive: Uint8Array): { name: string; bytes: Uint8Array }[] {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = archive.byteLength - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries: { name: string; bytes: Uint8Array }[] = [];
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = text(archive.subarray(at + 46, at + 46 + nameLength));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const bytes = archive.subarray(start, start + size);
    expect(crc32(bytes)).toBe(crc);
    entries.push({ name, bytes });
    at += 46 + nameLength + extra;
  }
  return entries;
}

function saved() {
  const [call] = jest.mocked(saveBytes).mock.calls;
  if (!call) throw new Error('nothing saved');
  return { name: call[0], mime: call[1], files: unzipStored(call[2]) };
}

beforeEach(() => jest.mocked(saveBytes).mockClear());

describe('the zip writer', () => {
  it('checksums the standard test string', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('round-trips entries byte for byte, high bytes and an empty entry included', () => {
    const entries = [
      { name: 'a.fit', bytes: Uint8Array.from([0, 255, 128]) },
      { name: 'b.gpx', bytes: new TextEncoder().encode('<gpx>é</gpx>') },
      { name: 'empty.txt', bytes: new Uint8Array(0) },
    ];
    expect(unzipStored(zipOf(entries))).toEqual(entries);
  });

  vaultIt('is a valid empty archive with no entries', () => {
    expect(unzipStored(zipOf([]))).toEqual([]);
  });
});

describe('exporting a selection', () => {
  it('saves a zip of two GPX files and reports the activity without a track as skipped', async () => {
    const { queries, asked } = phoneOf({
      'export.activityGpx': ({ id }) =>
        id === 'a2'
          ? { outcome: 'noTrack', file: null }
          : { outcome: 'ready', file: { filename: `${id}.gpx`, content: `<gpx id="${id}"/>` } },
    });
    const result = await exportSelection(
      queries,
      'activity',
      'gpx',
      [
        { id: 'a1', label: 'Morning ride' },
        { id: 'a2', label: 'Gym' },
        { id: 'a3', label: 'Evening ride' },
      ],
      { day: DAY }
    );
    expect(asked.map(([, args]) => args)).toEqual([{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }]);
    expect(result).toEqual(expect.objectContaining({ saved: 2, noFile: ['Gym'], failed: [] }));
    const zip = saved();
    expect(zip.name).toBe('veloq-activities-gpx-2026-05-02.zip');
    expect(zip.mime).toBe('application/zip');
    expect(zip.files.map((file) => file.name)).toEqual(['a1.gpx', 'a3.gpx']);
    expect(text(zip.files[0]!.bytes)).toBe('<gpx id="a1"/>');
  });

  it('writes a route FIT as the bytes its base64 text holds, with the course sport left to the phone', async () => {
    const { queries, asked } = phoneOf({
      'export.routeFit': () => ({ file: { filename: 'r1.fit', content: 'AP+A' } }),
    });
    const result = await exportSelection(queries, 'route', 'fit', [{ id: 'r1', label: 'Loop' }], {
      day: DAY,
    });
    expect(asked).toEqual([['export.routeFit', { id: 'r1', sport: null }]]);
    expect(result).toEqual(expect.objectContaining({ saved: 1, noFile: [], failed: [] }));
    expect(saved().name).toBe('veloq-routes-fit-2026-05-02.zip');
    expect(Array.from(saved().files[0]!.bytes)).toEqual([0x00, 0xff, 0x80]);
  });

  it('saves an export from another day under another name, so the earlier archive is not replaced', async () => {
    const { queries } = phoneOf({
      'export.routeGpx': () => ({ file: { filename: 'r1.gpx', content: '<gpx/>' } }),
    });
    const rows = [{ id: 'r1', label: 'Loop' }];
    await exportSelection(queries, 'route', 'gpx', rows, { day: '2026-05-02' });
    await exportSelection(queries, 'route', 'gpx', rows, { day: '2026-05-03' });
    const names = jest.mocked(saveBytes).mock.calls.map(([name]) => name);
    expect(names).toEqual(['veloq-routes-gpx-2026-05-02.zip', 'veloq-routes-gpx-2026-05-03.zip']);
  });

  it('names a section whose request fails as failed, not as without a file, and still saves the others', async () => {
    const { queries } = phoneOf({
      'export.sectionGpx': ({ id }) => {
        if (id === 's2') throw new Error('refused');
        return { file: { filename: `${id}.gpx`, content: '<gpx/>' } };
      },
    });
    const result = await exportSelection(
      queries,
      'section',
      'gpx',
      [
        { id: 's1', label: 'Climb' },
        { id: 's2', label: 'Sprint' },
      ],
      { day: DAY }
    );
    expect(result).toEqual(expect.objectContaining({ saved: 1, noFile: [], failed: ['Sprint'] }));
    expect(saved().files.map((file) => file.name)).toEqual(['s1.gpx']);
  });

  it('names a row with no id as skipped, and never asks the phone for it', async () => {
    const { queries, asked } = phoneOf({
      'export.activityGpx': ({ id }) => ({
        outcome: 'ready',
        file: { filename: `${id}.gpx`, content: '<gpx/>' },
      }),
    });
    const result = await exportSelection(
      queries,
      'activity',
      'gpx',
      [
        { id: 'a1', label: 'Morning ride' },
        { id: null, label: 'Harbour ride' },
      ],
      { day: DAY }
    );
    expect(asked.map(([, args]) => args)).toEqual([{ id: 'a1' }]);
    expect(result).toEqual({
      saved: 1,
      noFile: ['Harbour ride'],
      failed: [],
      failedRows: [],
      cancelled: false,
    });
  });

  it('keeps two files of one name apart in the zip', async () => {
    const { queries } = phoneOf({
      'export.routeGpx': () => ({ file: { filename: 'same.gpx', content: '<gpx/>' } }),
    });
    await exportSelection(
      queries,
      'route',
      'gpx',
      [
        { id: 'r1', label: 'One' },
        { id: 'r2', label: 'Two' },
      ],
      { day: DAY }
    );
    const names = saved().files.map((file) => file.name);
    expect(new Set(names).size).toBe(2);
  });

  vaultIt('saves nothing when no row has a file', async () => {
    const { queries } = phoneOf({ 'export.routeGpx': () => ({ file: null }) });
    const result = await exportSelection(queries, 'route', 'gpx', [{ id: 'r1', label: 'Loop' }], {
      day: DAY,
    });
    expect(result).toEqual(expect.objectContaining({ saved: 0, noFile: ['Loop'], failed: [] }));
    expect(saveBytes).not.toHaveBeenCalled();
  });
});

describe('progress and cancel', () => {
  const rows = [
    { id: 'r1', label: 'One' },
    { id: 'r2', label: 'Two' },
    { id: 'r3', label: 'Three' },
  ];

  it('separates a row with no file from a failed read and reports each settled row', async () => {
    const { queries } = phoneOf({
      'export.routeGpx': ({ id }) => {
        if (id === 'r3') throw new Error('link dropped');
        return id === 'r2' ? { file: null } : { file: { filename: 'one.gpx', content: '<gpx/>' } };
      },
    });
    const onProgress = jest.fn();
    const result = await exportSelection(queries, 'route', 'gpx', rows, { day: DAY, onProgress });
    expect(result).toEqual({
      saved: 1,
      noFile: ['Two'],
      failed: ['Three'],
      failedRows: [rows[2]],
      cancelled: false,
    });
    expect(onProgress.mock.calls).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('stops after an abort, asks for no more rows and saves nothing', async () => {
    const { queries, asked } = phoneOf({
      'export.routeGpx': () => ({ file: { filename: 'f.gpx', content: '<gpx/>' } }),
    });
    const controller = new AbortController();
    const result = await exportSelection(queries, 'route', 'gpx', rows, {
      day: DAY,
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    expect(asked).toHaveLength(1);
    expect(result.cancelled).toBe(true);
    expect(result.saved).toBe(0);
    expect(saveBytes).not.toHaveBeenCalled();
  });

  vaultIt('saves nothing when aborted after the last row', async () => {
    const { queries } = phoneOf({
      'export.routeGpx': () => ({ file: { filename: 'f.gpx', content: '<gpx/>' } }),
    });
    const controller = new AbortController();
    const result = await exportSelection(queries, 'route', 'gpx', [rows[0]!], {
      day: DAY,
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    expect(result.cancelled).toBe(true);
    expect(saveBytes).not.toHaveBeenCalled();
  });
});

describe('whether a selection export is offered', () => {
  vaultIt('is true only for a method the phone lists', () => {
    const { queries } = phoneOf({}, ['export.activityFit']);
    expect(selectionListed(queries, 'activity', 'fit')).toBe(true);
    expect(selectionListed(queries, 'activity', 'gpx')).toBe(false);
    expect(selectionListed(undefined, 'route', 'gpx')).toBe(false);
  });
});

describe('a selection the export builder takes', () => {
  const rows = [
    { id: 'ride-a', label: 'Morning' },
    { id: 'ride-b', label: 'Evening' },
    { id: null, label: 'Imported' },
  ];

  it('opens the builder with the keyed rows and the format on a phone that estimates', () => {
    const { queries, asked } = phoneOf({}, ['export.activityGpx', 'export.estimate']);
    expect(builderHrefOf(queries, 'activity', 'gpx', rows)).toBe(
      exportBuilderHref(['ride-a', 'ride-b'], 'gpx')
    );
    expect(asked).toHaveLength(0);
  });

  it('leaves one activity, routes, sections and a phone without the estimate to the row-by-row export', () => {
    const { queries } = phoneOf({}, ['export.activityFit', 'export.routeFit', 'export.estimate']);
    expect(builderHrefOf(queries, 'activity', 'fit', rows.slice(0, 1))).toBeNull();
    expect(builderHrefOf(queries, 'activity', 'fit', [rows[0], rows[2]])).toBeNull();
    expect(builderHrefOf(queries, 'route', 'fit', rows)).toBeNull();
    const older = phoneOf({}, ['export.activityFit']).queries;
    expect(builderHrefOf(older, 'activity', 'fit', rows)).toBeNull();
  });
});
