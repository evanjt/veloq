/**
 * Scenario: the Maps hub row and the per-activity sub-screen both need to say how many
 * sports leave the defaults, and the hub row must read like the Maps screen in every locale.
 *
 * Expected behaviour: the count is one per sport family whose style or 3D mode differs, plus
 * the Explore Map style, and the hub subtitle is the locale's own `settings.terrain3DMode`.
 */

import { countMapOverrides, mapsHubSubtitle } from '@/features/settings/lib/mapOverrides';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';

const base = {
  defaultStyle: 'light' as const,
  activityTypeStyles: {},
  terrain3DMode: 'smart' as const,
  terrain3DModeByType: {},
};

describe('countMapOverrides', () => {
  it('counts nothing when every choice follows the defaults', () => {
    expect(countMapOverrides(base)).toBe(0);
  });

  it('counts the Explore Map style and each family once, however many choices it has', () => {
    expect(
      countMapOverrides({
        ...base,
        globalMapStyle: 'dark',
        activityTypeStyles: { Ride: 'satellite', VirtualRide: 'satellite' },
        terrain3DModeByType: { Ride: 'off', Run: 'always' },
      })
    ).toBe(3);
  });

  it('does not count a 3D mode that equals the global mode', () => {
    expect(countMapOverrides({ ...base, terrain3DModeByType: { Ride: 'smart' } })).toBe(0);
  });
});

describe('mapsHubSubtitle', () => {
  it.each(['en-GB', 'de-DE'])('uses the %s Maps screen wording for the 3D mode', (locale) => {
    const strings = resolvedLocale(locale) as unknown as {
      settings: Record<string, string>;
    };
    const t = (key: string, values?: Record<string, string>) => {
      const value = key.split('.').reduce<unknown>((o, k) => (o as never)?.[k], strings);
      return String(value).replace('{{mode}}', values?.mode ?? '');
    };
    const subtitle = mapsHubSubtitle(t as never, base);
    expect(subtitle).toBe(
      `${strings.settings.light}, ${strings.settings.terrain3DMode.replace('{{mode}}', strings.settings.terrain3DSmart)}`
    );
  });
});
