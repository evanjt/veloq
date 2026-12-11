/**
 * Scenario: a route's or section's course is saved from the phone's answer to its export method.
 *
 * Expected behaviour: the method is asked with the course's id and sport; a GPX is saved as the
 * text the phone wrote and a FIT as the bytes its base64 text holds, with no text decoding over
 * them; a course the phone answers with no file saves nothing; a method the phone does not list
 * is reported as absent so the page offers no action for it.
 */

import { courseListed, exportCourse } from '../../../web/connect/courses';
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

describe('exporting a course', () => {
  it('asks the section GPX method with its id and sport, and saves the file as text', async () => {
    const { queries, asked } = queriesOf({
      'export.sectionGpx': { file: { filename: 's1.gpx', content: '<gpx/>' } },
    });
    await exportCourse(queries, 'section', 'gpx', 's1', 'Ride');
    expect(asked).toEqual([['export.sectionGpx', { id: 's1', sport: 'Ride' }]]);
    expect(saveText).toHaveBeenCalledWith('s1.gpx', 'application/gpx+xml', '<gpx/>');
    expect(saveBytes).not.toHaveBeenCalled();
  });

  it('saves a route FIT as the bytes its base64 text holds, high bit included', async () => {
    const { queries, asked } = queriesOf({
      'export.routeFit': { file: { filename: 'r1.fit', content: 'AP+A' } },
    });
    await exportCourse(queries, 'route', 'fit', 'r1', null);
    expect(asked).toEqual([['export.routeFit', { id: 'r1', sport: null }]]);
    expect(saveBytes).toHaveBeenCalledWith(
      'r1.fit',
      'application/vnd.ant.fit',
      Uint8Array.from([0x00, 0xff, 0x80])
    );
    expect(saveText).not.toHaveBeenCalled();
  });

  vaultIt('reports the saved file name', async () => {
    const { queries } = queriesOf({
      'export.routeGpx': { file: { filename: 'r1.gpx', content: '<gpx/>' } },
    });
    expect(await exportCourse(queries, 'route', 'gpx', 'r1', null)).toEqual({
      outcome: 'saved',
      filename: 'r1.gpx',
    });
  });

  it('saves nothing and reports noFile when the phone answers with no file', async () => {
    const { queries } = queriesOf({
      'export.routeGpx': { file: null },
      'export.sectionFit': { file: null },
    });
    expect(await exportCourse(queries, 'route', 'gpx', 'r1', null)).toEqual({ outcome: 'noFile' });
    expect(await exportCourse(queries, 'section', 'fit', 's1', null)).toEqual({
      outcome: 'noFile',
    });
    expect(saveText).not.toHaveBeenCalled();
    expect(saveBytes).not.toHaveBeenCalled();
  });

  it('reports a rejected read as failed without throwing', async () => {
    const queries = {
      fetch: async () => {
        throw new Error('phone offline');
      },
    } as unknown as QueryClient;
    expect(await exportCourse(queries, 'section', 'gpx', 's1', null)).toEqual({
      outcome: 'failed',
      error: 'phone offline',
    });
  });
});

describe('whether a course export is offered', () => {
  vaultIt('is true only for a method the phone lists', () => {
    const { queries } = queriesOf({}, ['export.sectionFit']);
    expect(courseListed(queries, 'section', 'fit')).toBe(true);
    expect(courseListed(queries, 'section', 'gpx')).toBe(false);
    expect(courseListed(queries, 'route', 'fit')).toBe(false);
  });

  vaultIt('is false with no client before the page has one', () => {
    expect(courseListed(undefined, 'route', 'gpx')).toBe(false);
  });
});
