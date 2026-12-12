import React from 'react';
import { StyleSheet } from 'react-native';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { PowerZonesChart } from '@/features/activity/components/PowerZonesChart';
import { typography } from '@/theme';
import { PowerCurveChart } from '@/features/stats/components/PowerCurveChart';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { FitnessMilestoneContent } from '@/features/insights/components/content/FitnessMilestoneContent';
import { initialiseI18n, i18n } from '@/i18n';
import type { PowerCurve } from '@/types';
import type { TFunc } from '@/features/insights/types';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/charts', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/charts',
    [
      () => jest.requireActual('@/shared/charts'),
      () => ({
        ...jest.requireActual('@/shared/charts'),
        ZoneHistogram: ({ bands }: { bands: { secondary?: string }[] }) => {
          mockBands.push(bands);
          return null;
        },
      }),
    ],
    1
  )
);

jest.mock('@/features/stats/hooks/usePowerCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/stats/hooks/usePowerCurve',
    [
      () => jest.requireActual('@/features/stats/hooks/usePowerCurve'),
      () => ({
        usePowerCurve: () => ({ data: mockCurve.current, isLoading: false, error: null }),
      }),
    ],
    1
  )
);

const bands = [
  { zone: 1, minWatts: 0, maxWatts: 85, seconds: 600, percent: 60, share: 60 },
  { zone: 2, minWatts: 85, maxWatts: 116, seconds: 300, percent: 30, share: 30 },
  { zone: 3, minWatts: 116, maxWatts: 140, seconds: 0, percent: 0, share: 0 },
  { zone: 4, minWatts: 140, maxWatts: 163, seconds: 0, percent: 0, share: 0 },
  { zone: 5, minWatts: 163, maxWatts: 186, seconds: 0, percent: 0, share: 0 },
  { zone: 6, minWatts: 186, maxWatts: 233, seconds: 0, percent: 0, share: 0 },
  { zone: 7, minWatts: 233, seconds: 100, percent: 10, share: 10 },
];

function allText(node: Awaited<ReturnType<typeof render>>): string[] {
  return node.UNSAFE_root.findAll((n) => typeof n.props.children === 'string').map(
    (n) => n.props.children as string
  );
}

const mockBands: { secondary?: string }[][] = [];

const mockCurve: { current: PowerCurve } = {
  current: {
    type: 'power',
    sport: 'Ride',
    secs: [5, 60, 300, 1200, 3600],
    watts: [800, 500, 350, 300, 260],
    watts_per_kg: [10, 6.25, 4.375, 3.75, 3.25],
    weight: 80,
  },
};

function textOf(node: unknown): string[] {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(textOf);
  const { children } = node as { children?: unknown[] };
  return (children ?? []).flatMap(textOf);
}

afterAll(settleVariants);

describe('powerZonesChartWatts', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/charts', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 0);
  });

  /**
   * Scenario: intervals.icu sends power zone bounds as percent of FTP, and the
   * chart printed them as watts, so a 155 W FTP rider's Z2 read '55-75W' and the
   * top zone '150-999W'.
   *
   * Expected behaviour: the card prints the watt bands the engine resolved, the
   * top zone open, every value with a space before its unit, and the time spent
   * in the zones beside the moving time.
   */

  it('prints the engine watt bands with an open top zone', async () => {
    const view = await render(<PowerZonesChart powerZones={bands} ftp={155} />);

    expect(view.getByText('0-85 W')).toBeTruthy();
    expect(view.getByText('85-116 W')).toBeTruthy();
    expect(view.getByText('233+ W')).toBeTruthy();
    expect(view.getByText('Z7')).toBeTruthy();
    const text = allText(view);
    expect(text.some((t) => t.includes('55-75W'))).toBe(false);
    expect(text.some((t) => t.includes('999'))).toBe(false);
  });

  it('joins the engine zone time and the FTP into one subtitle, with no totals row', async () => {
    const view = await render(
      <PowerZonesChart powerZones={bands} ftp={155} powerZoneSeconds={1000} />
    );

    expect(
      view.getByText(
        'activity.powerZoneTotal:{"duration":"16 min 40 s"} · activity.ftp:{"value":"155 W"}'
      )
    ).toBeTruthy();
    expect(view.getAllByText(/activity\.powerZoneTotal/)).toHaveLength(1);
    expect(view.queryByText(/activity\.movingTime/)).toBeNull();
  });

  it('leaves the time out of the subtitle when the engine totals none', async () => {
    const view = await render(<PowerZonesChart powerZones={bands} ftp={155} />);

    expect(view.getByText('activity.ftp:{"value":"155 W"}')).toBeTruthy();
    expect(view.queryByText(/activity\.powerZoneTotal/)).toBeNull();
  });

  it('leaves the FTP label out when the activity has none', async () => {
    const view = await render(<PowerZonesChart powerZones={bands} />);
    expect(view.queryByText(/activity\.ftp/)).toBeNull();
  });

  vaultIt('renders nothing with no bands', async () => {
    const view = await render(<PowerZonesChart powerZones={[]} ftp={155} />);
    expect(view.toJSON()).toBeNull();
  });

  vaultIt('titles the card as a header in the card title role', () => {
    const view = render(<PowerZonesChart powerZones={bands} ftp={155} />);

    const title = view.getByRole('header', { name: 'activity.timeInPowerZones' });
    const style = StyleSheet.flatten(title.props.style);
    expect(style.fontSize).toBe(typography.cardTitle.fontSize);
    expect(style.fontWeight).toBe(typography.cardTitle.fontWeight);
  });
});

vaultDescribe('PowerZonesChart', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/charts', 1);
    useVariant('@/features/stats/hooks/usePowerCurve', 1);
  });

  /**
   * Scenario: an athlete with a 280 W setting and power zones up to 300 W reads
   * the zone chart, the power curve and the eFTP milestone. The zone chart said
   * 'FTP: 280W' over '200-250W' and '300W+', the curve's FTP label 'FTP 300w', and
   * the milestone 'Cycling eFTP: 252W (+12W)', each written by hand.
   *
   * Expected behaviour: every power value goes through the one formatter, so it
   * reads '280 W' wherever it is, and the strings take the formatted value.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  describe('the power zone chart', () => {
    const edges = [0, 150, 200, 250, 300];
    const powerZones = edges.map((minWatts, i) => ({
      zone: i + 1,
      minWatts,
      ...(i + 1 < edges.length ? { maxWatts: edges[i + 1] } : {}),
      seconds: 100,
      percent: 20,
      share: 20,
    }));

    it('prints the FTP setting and each zone range with the symbol spaced', () => {
      render(<PowerZonesChart powerZones={powerZones} ftp={280} />);

      expect(screen.getByText('FTP setting: 280 W')).toBeTruthy();
      expect(mockBands[mockBands.length - 1].map((b) => b.secondary)).toEqual([
        '0-150 W',
        '150-200 W',
        '200-250 W',
        '250-300 W',
        '300+ W',
      ]);
    });
  });

  describe('the power curve FTP label', () => {
    it('prints the FTP setting in watts, and in W/kg under the toggle', async () => {
      const tree = await render(<PowerCurveChart ftp={300} />);
      await layoutViews(tree, 300, 200);

      expect(screen.getByTestId('power-curve-ftp-label')).toHaveTextContent('FTP setting 300 W');

      await fireEvent.press(screen.getByTestId('power-curve-unit-per-kg'));
      expect(screen.getByTestId('power-curve-ftp-label')).toHaveTextContent(
        /^FTP setting 3\.75 W\/kg /
      );
    });
  });

  describe('the eFTP milestone', () => {
    const NOW = Date.UTC(2026, 8, 20);
    const POWER = {
      latestFtp: 252,
      previousFtp: 240,
      deltaWatts: 12,
      latestDate: NOW / 1000,
      previousDate: NOW / 1000 - 30 * 86_400,
      sampleCount: 31,
    };

    function power(deltaWatts: number) {
      const t = i18n.t.bind(i18n) as unknown as TFunc;
      const trend = { ...POWER, deltaWatts, previousFtp: POWER.latestFtp - deltaWatts };
      const [insight] = generateFitnessMilestoneInsights(trend, null, null, NOW, t);
      if (!insight) throw new Error('no power milestone');
      return insight;
    }

    it('spaces the symbol in the row sentence for a rise and a fall', () => {
      expect(power(12).line).toBe('Cycling eFTP +12 W to 252 W, from 240 W');
      expect(power(-12).line).toBe('Cycling eFTP -12 W to 252 W, from 264 W');
    });

    it('spaces the symbol on the sheet', () => {
      const text = textOf(render(<FitnessMilestoneContent insight={power(12)} />).toJSON()).join(
        ' '
      );

      expect(text).toMatch(/\+12 W/);
      expect(text).toMatch(/240\s+W/);
      expect(text).not.toMatch(/\dW\b/);
    });
  });
});
