import type { TFunction } from 'i18next';
import { MapDistanceBand } from 'veloqrs';
import { formatDistance } from '@/shared/format/format';
import { i18n, initialiseI18n } from '@/i18n';
import { mapDistanceOptions } from '@/features/maps/lib/mapDistanceBand';

const t = i18n.t.bind(i18n) as unknown as TFunction;

const labelOf = (isMetric: boolean, band: MapDistanceBand) =>
  mapDistanceOptions(isMetric, t).find(({ value }) => value === String(band))?.label;

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

describe('mapDistanceOptions', () => {
  it('names the imperial bands with the shared distance formatter at the bounds the engine filters on', () => {
    expect(labelOf(false, MapDistanceBand.XShort)).toContain(formatDistance(4_828, false));
    expect(labelOf(false, MapDistanceBand.Short)).toContain(formatDistance(9_656, false));
    expect(labelOf(false, MapDistanceBand.Long)).toContain(formatDistance(48_280, false));
    expect(labelOf(false, MapDistanceBand.XShort)).not.toContain('km');
  });

  it('names the metric bands with the shared distance formatter', () => {
    const medium = labelOf(true, MapDistanceBand.Medium);
    expect(medium).toContain(formatDistance(10_000, true));
    expect(medium).toContain(formatDistance(50_000, true));
  });

  it('offers every band once, Any first', () => {
    const options = mapDistanceOptions(true, t);
    expect(options.map(({ value }) => value)).toEqual(
      [
        MapDistanceBand.All,
        MapDistanceBand.XShort,
        MapDistanceBand.Short,
        MapDistanceBand.Medium,
        MapDistanceBand.Long,
      ].map(String)
    );
    expect(options.at(0)?.label).toBe(i18n.t('mapScreen.distanceAny'));
  });
});
