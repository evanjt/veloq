import type { TFunction } from 'i18next';
import { i18n, initialiseI18n } from '@/i18n';
import { mapStatusLine } from '@/features/maps/lib/mapStatusLine';

const t = i18n.t.bind(i18n) as unknown as TFunction;
const range = 'Mar 2021 – Nov 2026';

beforeAll(async () => {
  await initialiseI18n('en-AU');
});

describe('mapStatusLine', () => {
  it('leads with the library count and then the mapped subset, the causes and the range behind a tap', () => {
    const status = mapStatusLine(
      {
        totalCount: 347,
        mapped: 80,
        unmapped: { withoutGps: 12, downloading: 3 },
        dateRange: range,
      },
      t
    );
    expect(status.line).toBe('347 activities · 80 on the map');
    expect(status.detail).toEqual(['12 without GPS', '3 downloading', range]);
  });

  it('names the whole sentence for a screen reader, the line then each detail part', () => {
    const status = mapStatusLine(
      {
        totalCount: 347,
        mapped: 80,
        unmapped: { withoutGps: 12, downloading: 3 },
        dateRange: range,
      },
      t
    );
    expect(status.sentence).toBe(
      `347 activities · 80 on the map · 12 without GPS · 3 downloading · ${range}`
    );
  });

  it('holds only the range in the detail when nothing is unmapped', () => {
    const status = mapStatusLine(
      {
        totalCount: 347,
        mapped: 347,
        unmapped: { withoutGps: 0, downloading: 0 },
        dateRange: range,
      },
      t
    );
    expect(status.line).toBe('347 activities · 347 on the map');
    expect(status.detail).toEqual([range]);
  });

  it('has no detail, and a sentence of the line alone, when nothing is unmapped and no range is synced', () => {
    const status = mapStatusLine(
      {
        totalCount: 0,
        mapped: 0,
        unmapped: { withoutGps: 0, downloading: 0 },
        dateRange: '',
      },
      t
    );
    expect(status.detail).toEqual([]);
    expect(status.sentence).toBe(status.line);
  });
});
