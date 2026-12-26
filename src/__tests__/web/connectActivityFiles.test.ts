/**
 * Scenario: an activity's GPX or FIT is saved from the phone's answer to its export method, by the
 * activity's id, wherever the page offers it.
 *
 * Expected behaviour: the method is asked with the activity's id; a GPX is saved as the text the
 * phone wrote and a FIT as the bytes its base64 text holds, with no text decoding over them; an
 * answer that is not ready, a track the export privacy trim removed or an activity with no samples,
 * saves nothing; a method the phone does not list is reported as absent so the page offers no action
 * for it.
 */

import { activityExports, exportActivityFile } from '../../../web/connect/activityFiles';
import { saveBytes, saveText } from '../../../web/connect/download';
import type { QueryClient } from '../../../web/connect/query';

jest.mock('../../../web/connect/download', () => ({ saveText: jest.fn(), saveBytes: jest.fn() }));

function queriesOf(
  answers: Record<string, unknown>,
  listed: readonly string[] = Object.keys(answers)
) {
  const asked: [string, object][] = [];
  const queries = {
    lists: (method: string) => listed.includes(method),
    fetch: async (method: string, args: object) => {
      asked.push([method, args]);
      return answers[method];
    },
  } as unknown as QueryClient;
  return { queries, asked };
}

beforeEach(() => {
  jest.mocked(saveText).mockClear();
  jest.mocked(saveBytes).mockClear();
});

describe('exporting an activity file', () => {
  it('asks the GPX method with the activity id and saves the file as text', async () => {
    const { queries, asked } = queriesOf({
      'export.activityGpx': { outcome: 'ready', file: { filename: 'a1.gpx', content: '<gpx/>' } },
    });
    await exportActivityFile(queries, 'gpx', 'a1');
    expect(asked).toEqual([['export.activityGpx', { id: 'a1' }]]);
    expect(saveText).toHaveBeenCalledWith('a1.gpx', 'application/gpx+xml', '<gpx/>');
    expect(saveBytes).not.toHaveBeenCalled();
  });

  it('saves a FIT as the bytes its base64 text holds, high bit included', async () => {
    const { queries, asked } = queriesOf({
      'export.activityFit': { outcome: 'ready', file: { filename: 'a1.fit', content: 'AP+A' } },
    });
    await exportActivityFile(queries, 'fit', 'a1');
    expect(asked).toEqual([['export.activityFit', { id: 'a1' }]]);
    expect(saveBytes).toHaveBeenCalledWith(
      'a1.fit',
      'application/vnd.ant.fit',
      Uint8Array.from([0x00, 0xff, 0x80])
    );
    expect(saveText).not.toHaveBeenCalled();
  });

  it.each([
    ['gpx', 'export.activityGpx', 'noTrack'],
    ['fit', 'export.activityFit', 'noRows'],
    ['fit', 'export.activityFit', 'noTimes'],
    ['gpx', 'export.activityGpx', 'trimmedAway'],
    ['fit', 'export.activityFit', 'trimmedAway'],
  ] as const)(
    'saves nothing and reports the %s answer %s as its own outcome',
    async (format, method, outcome) => {
      const { queries } = queriesOf({ [method]: { outcome, file: null } });
      expect(await exportActivityFile(queries, format, 'a1')).toEqual({ outcome });
      expect(saveText).not.toHaveBeenCalled();
      expect(saveBytes).not.toHaveBeenCalled();
    }
  );

  it('reports a rejected read as failed without throwing', async () => {
    const queries = {
      fetch: async () => {
        throw new Error('timed out');
      },
    } as unknown as QueryClient;
    expect(await exportActivityFile(queries, 'gpx', 'a1')).toEqual({
      outcome: 'failed',
      error: 'timed out',
    });
    expect(saveText).not.toHaveBeenCalled();
  });
});

describe('which activity files are offered', () => {
  const both = { gpx: true, fit: true };

  it('offers FIT and disables GPX with its reason for samples without a track', () => {
    expect(activityExports({ hasGpsTrack: false, hasSamples: true }, both)).toEqual({
      gpx: { available: false, reason: 'noTrack' },
      fit: { available: true },
    });
  });

  it('names the missing times for a track with none, ahead of the missing samples', () => {
    expect(
      activityExports({ hasGpsTrack: true, hasSamples: false, trackWithoutTimes: true }, both)
    ).toEqual({
      gpx: { available: true },
      fit: { available: false, reason: 'noTimes' },
    });
  });
});
