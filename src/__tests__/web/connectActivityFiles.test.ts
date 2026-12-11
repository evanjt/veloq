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

import {
  activityExports,
  activityFormatListed,
  exportActivityFile,
} from '../../../web/connect/activityFiles';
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

  vaultIt('reports the saved file name', async () => {
    const { queries } = queriesOf({
      'export.activityGpx': { outcome: 'ready', file: { filename: 'a1.gpx', content: '<gpx/>' } },
    });
    expect(await exportActivityFile(queries, 'gpx', 'a1')).toEqual({
      outcome: 'saved',
      filename: 'a1.gpx',
    });
  });

  it.each([
    ['gpx', 'export.activityGpx', 'noTrack'],
    ['fit', 'export.activityFit', 'noRows'],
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

describe('whether an activity file export is offered', () => {
  vaultIt('is true only for a method the phone lists', () => {
    const { queries } = queriesOf({}, ['export.activityFit']);
    expect(activityFormatListed(queries, 'fit')).toBe(true);
    expect(activityFormatListed(queries, 'gpx')).toBe(false);
  });

  vaultIt('is false with no client before the page has one', () => {
    expect(activityFormatListed(undefined, 'gpx')).toBe(false);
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

  vaultIt('offers both for an activity with a track and samples', () => {
    expect(activityExports({ hasGpsTrack: true, hasSamples: true }, both)).toEqual({
      gpx: { available: true },
      fit: { available: true },
    });
  });

  vaultIt('disables FIT for an activity with no samples, and both for an empty one', () => {
    expect(activityExports({ hasGpsTrack: true, hasSamples: false }, both).fit).toEqual({
      available: false,
      reason: 'noSamples',
    });
    expect(activityExports({ hasGpsTrack: false, hasSamples: false }, both)).toEqual({
      gpx: { available: false, reason: 'noTrack' },
      fit: { available: false, reason: 'noSamples' },
    });
  });

  vaultIt('names an update, not the data, for a method the phone does not list', () => {
    expect(
      activityExports({ hasGpsTrack: false, hasSamples: true }, { gpx: true, fit: false })
    ).toEqual({
      gpx: { available: false, reason: 'noTrack' },
      fit: { available: false, reason: 'needsUpdate' },
    });
    expect(
      activityExports({ hasGpsTrack: true, hasSamples: true }, { gpx: false, fit: true }).gpx
    ).toEqual({ available: false, reason: 'needsUpdate' });
  });
});
