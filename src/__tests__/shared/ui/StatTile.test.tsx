import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import { StatTile } from '@/shared/ui/StatTile';
import { CardHeader } from '@/shared/ui/CardHeader';
import { ChartReadout } from '@/shared/ui/ChartReadout';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { ABSENT } from '@/shared/format/absent';
import { colors, darkColors, typography, verdictColor } from '@/theme';
import { RangeCoverage } from 'veloqrs';
import { DecouplingChart } from '@/features/stats/components/DecouplingChart';
import { FitnessTrendSections } from '@/features/fitness/components/sections/FitnessTrendSections';
import { formatPercent } from '@/shared/format';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

let mockIsDark = false;

let mockOrigin = { intervals: true, garmin: false };

jest.mock('@/shared/app/source/useLibraryOrigin', () => ({
  ...jest.requireActual('@/shared/app/source/useLibraryOrigin'),
  useLibraryOrigin: () => mockOrigin,
}));

const flat = (node: { props: { style?: unknown } }): Record<string, unknown> =>
  (StyleSheet.flatten(node.props.style as never) as Record<string, unknown>) ?? {};

const SOURCE = {
  activityId: 'ride-7',
  name: 'Harbour loop',
  date: '2026-06-02T07:30:00',
  decoupling: 4.37,
  computedHere: false,
};

const PRINTED = formatPercent(SOURCE.decoupling, 1);

afterAll(settleVariants);

describe('StatTile', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: a value over a label was drawn by hand at each site, each with its own
   * size, weight, colour and figure style, and a change stated by colour alone.
   *
   * Expected behaviour: one `StatTile` draws the value, its unit, the label, a delta
   * and a caption from props. The delta carries a glyph and words beside its tone, the
   * value is a standalone figure in proportional digits, and every line takes the dense
   * cap and wraps rather than clipping.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  afterEach(() => {
    mockIsDark = false;
  });

  describe('StatTile', () => {
    vaultIt('sets a card title no larger than the header value and the readout value', async () => {
      const view = await render(
        <>
          <CardHeader testID="header" title="Fitness" value="82 TSS" />
          <ChartReadout
            testID="readout"
            items={[{ key: 'a', label: 'Load', value: '410', testID: 'readout-a' }]}
          />
        </>
      );

      const title = flat(view.getByTestId('header-title')).fontSize as number;
      expect(
        flat(view.getByTestId('header-value', { hidden: true })).fontSize
      ).toBeGreaterThanOrEqual(title);
      expect(flat(view.getByTestId('readout-a-value')).fontSize).toBeGreaterThanOrEqual(title);
    });

    vaultIt('draws the value, unit, label, delta and caption it is given', async () => {
      const view = await render(
        <StatTile
          testID="tile"
          label="Distance"
          value="44.2"
          unit="km"
          delta={{ glyph: '↑', text: '12%', tone: 'positive', spoken: 'Up' }}
          caption="vs last week"
        />
      );

      expect(view.getByTestId('tile-value').props.children).toContain('44.2');
      expect(view.getByText('km')).toBeTruthy();
      expect(view.getByText('Distance')).toBeTruthy();
      expect(view.getByText('vs last week')).toBeTruthy();
      expect(view.getByTestId('tile-delta')).toBeTruthy();
    });

    vaultIt(
      'states the delta with a glyph and words beside its tone, never the colour alone',
      async () => {
        const view = await render(
          <StatTile
            testID="tile"
            label="Load"
            value="410"
            delta={{ glyph: '↓', text: '8%', tone: 'negative', spoken: 'Down' }}
          />
        );
        const delta = view.getByTestId('tile-delta');

        expect(delta).toHaveTextContent('↓ 8%');
        expect(flat(delta).color).toBe(verdictColor('negative', false));
        expect(delta.props.accessibilityLabel).toBe('Down, 8%');
      }
    );

    vaultIt('speaks a delta drawn as a glyph alone in words', async () => {
      const view = await render(
        <StatTile
          testID="tile"
          label="Load"
          value="410"
          delta={{ glyph: '→', tone: 'neutral', spoken: 'No change' }}
        />
      );
      const delta = view.getByTestId('tile-delta');

      expect(delta).toHaveTextContent('→');
      expect(delta.props.accessibilityLabel).toBe('No change');
    });

    vaultIt(
      'draws the value in proportional figures, since a tile value never updates in place',
      async () => {
        const view = await render(<StatTile testID="tile" label="Distance" value="44.2" />);
        const value = flat(view.getByTestId('tile-value'));

        expect(value.fontVariant ?? []).not.toContain('tabular-nums');
        expect(value.fontSize).toBe(typography.statsValue.fontSize);
        expect(value.fontWeight).toBe(typography.statsValue.fontWeight);
      }
    );

    vaultIt('draws the large value at the large stat size, still proportional', async () => {
      const view = await render(<StatTile testID="tile" size="lg" label="Count" value="7" />);
      const value = flat(view.getByTestId('tile-value'));

      expect(value.fontSize).toBe(typography.statsValueLarge.fontSize);
      expect(value.fontVariant ?? []).not.toContain('tabular-nums');
    });

    vaultIt('caps every line at 1.3 and lets none clip at that size', async () => {
      const view = await render(
        <StatTile
          testID="tile"
          label="A label long enough to wrap onto a second line at the cap"
          value="1,234,567"
          unit="kJ"
          delta={{ glyph: '↑', text: '120%', tone: 'positive', spoken: 'Up' }}
          caption="A caption long enough to wrap as well"
        />
      );
      const lines = view.UNSAFE_getAllByType(Text);

      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
        expect(line.props.numberOfLines).toBeUndefined();
        expect(line.props.adjustsFontSizeToFit).toBeUndefined();
      }
    });

    vaultIt('draws the label and value in the dark theme roles', async () => {
      mockIsDark = true;
      const view = await render(<StatTile testID="tile" label="Distance" value="44.2" />);

      expect(flat(view.getByTestId('tile-value')).color).toBe(darkColors.textPrimary);
      expect(flat(view.getByText('Distance')).color).toBe(darkColors.textSecondary);
    });

    it('is one button when it takes a press, its label in the secondary ink', async () => {
      const onPress = jest.fn();
      const view = await render(
        <StatTile testID="tile" label="Activities" value="490" onPress={onPress} />
      );
      const tile = view.getByTestId('tile');

      expect(tile.props.accessibilityRole).toBe('button');
      expect(tile.props.accessibilityLabel).toBe('Activities, 490');
      expect(flat(view.getByText('Activities')).color).toBe(colors.textSecondary);
      fireEvent.press(tile);
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('draws a disabled press as a plain label that takes no press', async () => {
      const onPress = jest.fn();
      const view = await render(
        <StatTile testID="tile" label="Routes" value="–" onPress={onPress} disabled />
      );

      expect(flat(view.getByText('Routes')).color).toBe(colors.textSecondary);
      fireEvent.press(view.getByTestId('tile'));
      expect(onPress).not.toHaveBeenCalled();
    });

    vaultIt('reads as one element without a press, its parts in order', async () => {
      const view = await render(
        <StatTile
          testID="tile"
          label="Distance"
          value="44.2"
          unit="km"
          delta={{ glyph: '↑', text: '12%', tone: 'positive', spoken: 'Up' }}
          caption="vs last week"
        />
      );
      const tile = view.getByTestId('tile');

      expect(tile.props.accessible).toBe(true);
      expect(tile.props.accessibilityLabel).toBe('Distance, 44.2 km, Up, 12%, vs last week');
    });

    vaultIt('speaks an absent value as no data rather than as minus', async () => {
      const view = await render(<StatTile testID="tile" label="HRV" value={ABSENT} />);
      const spoken = view.getByTestId('tile').props.accessibilityLabel;

      expect(spoken).toBe('HRV, No data');
      expect(spoken).not.toContain(ABSENT);
    });

    vaultIt(
      'speaks an absent delta as no data, and leaves a value with a sign spoken as printed',
      async () => {
        const absent = await render(
          <StatTile
            testID="tile"
            label="Load"
            value="410"
            delta={{ glyph: '→', text: ABSENT, tone: 'neutral', spoken: 'No change' }}
          />
        );
        expect(absent.getByTestId('tile').props.accessibilityLabel).toBe(
          'Load, 410, No change, No data'
        );
        expect(absent.getByTestId('tile-delta').props.accessibilityLabel).toBe(
          'No change, No data'
        );

        const signed = await render(<StatTile testID="tile" label="Power" value="-3" unit="W" />);
        expect(signed.getByTestId('tile').props.accessibilityLabel).toBe('Power, -3 W');
      }
    );

    vaultIt('is no second stop inside a parent that already speaks it', async () => {
      const view = await render(
        <StatTile testID="tile" label="Distance" value="44.2" accessible={false} />
      );
      const tile = view.getByTestId('tile');

      expect(tile.props.accessible).toBe(false);
      expect(tile.props.accessibilityLabel).toBeUndefined();
    });
  });
});

vaultDescribe('StatTileDecoupling', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('react-i18next', 1);
  });

  // Mock split: react-i18next returns keys and @/shared/app is the real module
  /**
   * Scenario: the decoupling card drew its one figure by hand at the screen title size
   * under a title that repeats the section's, and the section header printed the same
   * figure again above it.
   *
   * Expected behaviour: the card's figure is a `StatTile` under no title of its own, and
   * the efficiency section prints the figure once whether it is open or closed: in the
   * header while closed, in the tile while open.
   */

  describe('the decoupling card', () => {
    it('draws its figure as a stat tile', async () => {
      const view = await render(<DecouplingChart source={SOURCE} />);
      const tile = view.UNSAFE_getByType(StatTile);

      expect(tile.props.value).toBe(PRINTED);
      expect(view.getAllByText(PRINTED)).toHaveLength(1);
    });

    it('carries no title repeating the section it sits in', async () => {
      const view = await render(<DecouplingChart source={SOURCE} />);

      expect(view.queryByText('stats.aerobicDecoupling')).toBeNull();
    });

    it('credits intervals.icu for a ride it served, whatever else the library holds', async () => {
      mockOrigin = { intervals: false, garmin: true };
      const view = await render(<DecouplingChart source={SOURCE} />);

      expect(view.getByText('stats.decouplingProvenance')).toBeTruthy();
      expect(view.queryByText('stats.decouplingProvenanceVeloq')).toBeNull();
    });

    it('credits Veloq for a ride it scored in a library with an intervals.icu account', async () => {
      mockOrigin = { intervals: true, garmin: false };
      const view = await render(<DecouplingChart source={{ ...SOURCE, computedHere: true }} />);

      expect(view.getByText('stats.decouplingProvenanceVeloq')).toBeTruthy();
      expect(view.queryByText('stats.decouplingProvenance')).toBeNull();
    });
  });

  describe('the efficiency section', () => {
    function section() {
      return render(
        <FitnessTrendSections
          sportMode="Cycling"
          timeRange="1m"
          powerZones={undefined}
          hrZones={undefined}
          periodCoverage={RangeCoverage.Loaded}
          eftpTrend={undefined}
          eftpCoverage={RangeCoverage.Loaded}
          thresholdPace={undefined}
          runLthr={undefined}
          decouplingSource={SOURCE}
        />
      );
    }

    it('prints the figure once, in the tile', async () => {
      const view = await section();

      expect(view.getAllByText(PRINTED)).toHaveLength(1);
      expect(view.UNSAFE_getByType(StatTile).props.value).toBe(PRINTED);
    });
  });
});
