import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import {
  DataFieldGrid,
  tileBorders,
  tileValueRole,
} from '@/features/recording/components/DataFieldGrid';
import { formatRecordingSpeed } from '@/features/recording/lib/formatRecordingSpeed';
import { i18n, initialiseI18n } from '@/i18n';
import { ABSENT } from '@/shared/format/absent';
import type { ActivityType, DataFieldType } from '@/types';
import { recordings } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { colors, colorWithOpacity, darkColors, opacity } from '@/theme';
import { zoneColour, zoneTint } from '@/theme/zoneColour';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('react-native-paper', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-paper',
    [
      () => jest.requireActual('react-native-paper'),
      () => {
        const actual = jest.requireActual('react-native-paper');
        const React = require('react');
        return {
          ...actual,
          Text: (props: { children: React.ReactNode }) => {
            mockTextRender(props.children);
            return React.createElement(actual.Text, props);
          },
        };
      },
    ],
    1
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        useTheme: () => ({
          isDark: false,
          colors: { text: '#111', textSecondary: '#666' },
        }),
      }),
      () => ({
        ...jest.requireActual('@/shared/app'),
        useTheme: () => {
          const theme = jest.requireActual('@/theme');
          const palette = mockDark ? theme.darkColors : theme.colors;
          return {
            isDark: mockDark,
            colors: { text: palette.textPrimary, textSecondary: palette.textSecondary },
          };
        },
      }),
    ],
    1
  )
);

jest.mock('@/shared/ui', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/ui',
    [
      () => jest.requireActual('@/shared/ui'),
      () => ({
        accessibleActions: jest.requireActual('@/shared/ui/accessibleActions').accessibleActions,
        PressTarget: require('react-native').Pressable,
      }),
    ],
    1
  )
);

const METRICS = {
  speed: 5,
  avgSpeed: 5,
  distance: 1000,
  heartrate: 0,
  power: 210,
  cadence: 0,
  elevation: 450,
  elevationGain: 20,
  calories: 10,
  lapDistance: 1000,
  lapTime: 200,
  elapsedTime: 200,
  movingTime: 200,
};

function renderGrid(onLongPressField?: (index: number, field: string) => void) {
  return render(
    <DataFieldGrid
      fields={['heartrate', 'power', 'speed']}
      metrics={METRICS}
      isMetric
      onEmptySensorTap={onLongPressField ? jest.fn() : undefined}
      onLongPressField={onLongPressField}
    />
  );
}

const mockTextRender = jest.fn();

const fields = ['speed', 'distance', 'heartrate', 'power'] as const;

const metrics = {
  speed: 4,
  avgSpeed: 4,
  distance: 1000,
  heartrate: 135,
  power: 220,
  cadence: 80,
  elevation: 100,
  elevationGain: 10,
  calories: 100,
  lapDistance: 100,
  lapTime: 10,
  elapsedTime: 20,
  movingTime: 20,
};

let mockDark = false;

function flat(style: unknown): Record<string, unknown> {
  return Object.assign({}, ...[style].flat(5).filter(Boolean));
}

afterAll(settleVariants);

describe('DataFieldGrid', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('react-native-paper', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/ui', 0);
  });

  describe('DataFieldGrid', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
    });

    describe('DataFieldGrid pace tiles', () => {
      /**
       * Scenario: a runner holds 3 m/s. The metrics hook reports the current and
       * average speed, and beside them a pace in seconds per km. The pace tiles
       * format from metres per second, so handing them seconds per km read 0:03 /km.
       */

      // The engine owns the pace rule, so each answer here is text no formatter in
      // the app would print for the speed: a tile that formats it itself fails.
      const livePace = recordings.livePace as jest.Mock;
      beforeEach(() => {
        livePace.mockReset();
        livePace.mockImplementation(
          (speed: number, sport: string | undefined, isMetric: boolean) => ({
            text: `engine ${speed} ${sport ?? 'none'} ${isMetric ? 'metric' : 'imperial'}`,
            seconds: undefined,
          })
        );
      });

      function metricsAt(speed: number, avgSpeed: number) {
        // The shape `useRecordingMetrics` returns, pace included.
        return {
          speed,
          avgSpeed,
          distance: 1000,
          heartrate: 0,
          power: 0,
          cadence: 0,
          elevation: null,
          elevationGain: 0,
          pace: speed > 0 ? 1000 / speed : 0,
          avgPace: avgSpeed > 0 ? 1000 / avgSpeed : 0,
          calories: 0,
          lapDistance: 0,
          lapTime: 0,
          elapsedTime: 0,
          movingTime: 0,
        };
      }

      async function tile(
        field: DataFieldType,
        speed: number,
        avgSpeed: number,
        isMetric: boolean,
        activityType?: ActivityType
      ): Promise<string> {
        const tree = await render(
          <DataFieldGrid
            fields={[field]}
            metrics={metricsAt(speed, avgSpeed)}
            isMetric={isMetric}
            activityType={activityType}
          />
        );
        return tree
          .getByTestId(`data-field-${field}`)
          .findAll((n) => typeof n.children[0] === 'string')[0].children[0] as string;
      }

      it('reads the current pace tile from the engine, for the speed and unit system', async () => {
        expect(await tile('pace', 3, 2.5, true, 'Run')).toBe('engine 3 Run metric');
        expect(await tile('pace', 3, 2.5, false, 'Run')).toBe('engine 3 Run imperial');
      });

      it('reads the average pace tile from the engine for the average speed, not the current one', async () => {
        expect(await tile('avgPace', 2.5, 3, true, 'Run')).toBe('engine 3 Run metric');
        expect(await tile('avgPace', 2.5, 3, false, 'Run')).toBe('engine 3 Run imperial');
      });

      it('hands the engine no sport when the recording has none', async () => {
        expect(await tile('pace', 3, 2.5, true)).toBe('engine 3 none metric');
      });

      describe('an open-water swim', () => {
        it('asks the engine for the swim pace on both pace tiles', async () => {
          expect(await tile('pace', 0.833, 0.833, true, 'OpenWaterSwim')).toBe(
            'engine 0.833 OpenWaterSwim metric'
          );
          expect(await tile('avgPace', 0.833, 0.833, false, 'OpenWaterSwim')).toBe(
            'engine 0.833 OpenWaterSwim imperial'
          );
        });

        it('reads the notification and live activity text from the same engine pace', () => {
          expect(formatRecordingSpeed('OpenWaterSwim', 0.833, true)).toBe(
            'engine 0.833 OpenWaterSwim metric'
          );
        });

        it('reads run pace from the engine and ride speed in the app', () => {
          expect(formatRecordingSpeed('Run', 3, true)).toBe('engine 3 Run metric');
          expect(formatRecordingSpeed('Ride', 10, true)).toBe('36.0 km/h');
          expect(livePace).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('DataFieldGrid elevation tile', () => {
      /**
       * Scenario: riding at 450 m, the GPS stops reporting altitude. The current
       * altitude tile must not invent sea level for a reading that does not exist.
       */
      const METRICS = {
        speed: 5,
        avgSpeed: 5,
        distance: 1000,
        heartrate: 0,
        power: 0,
        cadence: 0,
        elevation: 450 as number | null,
        elevationGain: 20,
        pace: 200,
        avgPace: 200,
        calories: 10,
        lapDistance: 1000,
        lapTime: 200,
        elapsedTime: 200,
        movingTime: 200,
      };

      async function tile(elevation: number | null, isMetric = true): Promise<string> {
        const tree = await render(
          <DataFieldGrid
            fields={['elevation']}
            metrics={{ ...METRICS, elevation }}
            isMetric={isMetric}
          />
        );
        return tree
          .getByTestId('data-field-elevation')
          .findAll((n) => typeof n.children[0] === 'string')[0].children[0] as string;
      }

      it('shows the absent mark, not 0 m, when there is no altitude reading', async () => {
        expect(await tile(null)).toBe(ABSENT);
        expect(await tile(null, false)).toBe(ABSENT);
      });

      it('shows a real reading, sea level included', async () => {
        expect(await tile(450)).toBe('450 m');
        expect(await tile(0)).toBe('0 m');
      });
    });

    describe('DataFieldGrid sensor taps', () => {
      /**
       * Scenario: a ride is recording with no power meter or strap connected.
       * Expected behaviour: tapping an empty heart rate, power or cadence tile asks
       * to open sensor pairing for that kind; a tile with a value, or any other
       * tile, does nothing on tap, and the long press still reaches the field picker.
       */
      const METRICS = {
        speed: 5,
        avgSpeed: 5,
        distance: 1000,
        heartrate: 0,
        power: 0,
        cadence: 0,
        elevation: 450,
        elevationGain: 20,
        calories: 10,
        lapDistance: 1000,
        lapTime: 200,
        elapsedTime: 200,
        movingTime: 200,
      };

      async function renderGrid(metrics = METRICS) {
        const onEmptySensorTap = jest.fn();
        const onLongPressField = jest.fn();
        const tree = await render(
          <DataFieldGrid
            fields={['heartrate', 'power', 'cadence', 'speed']}
            metrics={metrics}
            isMetric
            onEmptySensorTap={onEmptySensorTap}
            onLongPressField={onLongPressField}
          />
        );
        return { tree, onEmptySensorTap, onLongPressField };
      }

      it.each([
        ['heartrate', 'heartRate'],
        ['power', 'power'],
        ['cadence', 'cadence'],
      ])('opens pairing for %s when the tile is empty', async (field, kind) => {
        const { tree, onEmptySensorTap } = await renderGrid();
        await fireEvent.press(tree.getByTestId(`data-field-${field}`));
        expect(onEmptySensorTap).toHaveBeenCalledWith(kind);
      });

      it('does nothing on a tap when the sensor tile has a value', async () => {
        const { tree, onEmptySensorTap } = await renderGrid({
          ...METRICS,
          heartrate: 140,
          power: 200,
        });
        await fireEvent.press(tree.getByTestId('data-field-heartrate'));
        await fireEvent.press(tree.getByTestId('data-field-power'));
        expect(onEmptySensorTap).not.toHaveBeenCalled();
      });

      it('does nothing on a tap for a non-sensor tile', async () => {
        const { tree, onEmptySensorTap } = await renderGrid();
        await fireEvent.press(tree.getByTestId('data-field-speed'));
        expect(onEmptySensorTap).not.toHaveBeenCalled();
      });

      vaultIt('announces a tile as a button only when a tap does something', async () => {
        const { tree } = await renderGrid({ ...METRICS, power: 200 });
        expect(tree.getByTestId('data-field-heartrate').props.accessibilityRole).toBe('button');
        expect(tree.getByTestId('data-field-power').props.accessibilityRole).toBeUndefined();
        expect(tree.getByTestId('data-field-speed').props.accessibilityRole).toBeUndefined();
      });

      it('keeps the long press on an empty sensor tile for the field picker', async () => {
        const { tree, onEmptySensorTap, onLongPressField } = await renderGrid();
        await fireEvent(tree.getByTestId('data-field-power'), 'longPress');
        expect(onLongPressField).toHaveBeenCalledWith(1, 'power');
        expect(onEmptySensorTap).not.toHaveBeenCalled();
      });

      it('waits through a riding bump before opening the field picker', async () => {
        jest.useFakeTimers();
        try {
          const { tree, onLongPressField } = await renderGrid();
          await fireEvent(tree.getByTestId('data-field-power'), 'onResponderGrant', {
            persist: jest.fn(),
            nativeEvent: { pageX: 0, pageY: 0, locationX: 0, locationY: 0, timestamp: 0 },
          });
          await act(() => jest.advanceTimersByTime(400));
          expect(onLongPressField).not.toHaveBeenCalled();
          await act(() => jest.advanceTimersByTime(100));
          expect(onLongPressField).toHaveBeenCalledWith(1, 'power');
        } finally {
          jest.useRealTimers();
        }
      });
    });

    describe('DataFieldGrid zone badge', () => {
      /**
       * Scenario: a strap reports a zone 4 heart rate on a tile whose translated
       * label is long enough to overflow a half-width cell.
       * Expected behaviour: the zone is its own element, so cutting the label at its
       * end never cuts the zone, and the value shrinks to fit rather than ellipsising.
       */
      const METRICS = {
        speed: 5,
        avgSpeed: 5,
        distance: 1000,
        heartrate: 162,
        power: 0,
        cadence: 0,
        elevation: 450,
        elevationGain: 20,
        calories: 10,
        lapDistance: 1000,
        lapTime: 200,
        elapsedTime: 200,
        movingTime: 200,
      };

      function textNodes(tree: Awaited<ReturnType<typeof render>>, testID: string) {
        return tree.getByTestId(testID).findAll((n) => n.type === Text);
      }

      function content(node: { props: { children?: unknown } }): string {
        return [node.props.children]
          .flat(5)
          .filter((c) => typeof c === 'string' || typeof c === 'number')
          .join('');
      }

      vaultIt('renders the heart rate zone in its own text, apart from the label', async () => {
        const tree = await render(
          <DataFieldGrid fields={['heartrate']} metrics={METRICS} isMetric hrZone={{ zone: 4 }} />
        );
        const texts = textNodes(tree, 'data-field-heartrate');
        const zone = texts.filter((n) => content(n) === 'Z4');
        expect(zone).toHaveLength(1);
        const label = texts.find(
          (n) =>
            n.props.numberOfLines === 1 &&
            content(n).length > 0 &&
            content(n) !== 'Z4' &&
            content(n) !== '162 bpm'
        );
        expect(label).toBeDefined();
        expect(content(label!)).not.toContain('Z4');
      });

      vaultIt('shows no zone element when no zone is known', async () => {
        const tree = await render(
          <DataFieldGrid fields={['heartrate']} metrics={METRICS} isMetric />
        );
        const texts = textNodes(tree, 'data-field-heartrate');
        expect(texts.some((n) => /^Z\d$/.test(content(n)))).toBe(false);
      });

      vaultIt.each(['heartrate', 'speed', 'timer'] as const)(
        'shrinks the %s value to fit with a floor instead of ellipsising',
        async (field) => {
          const tree = await render(
            <DataFieldGrid fields={[field]} metrics={METRICS} isMetric hrZone={{ zone: 4 }} />
          );
          const value = textNodes(tree, `data-field-${field}`)[0];
          expect(value.props.adjustsFontSizeToFit).toBe(true);
          expect(value.props.minimumFontScale).toBeGreaterThan(0);
          expect(value.props.minimumFontScale).toBeLessThan(1);
        }
      );
    });

    describe('DataFieldGrid calories estimate', () => {
      /**
       * Scenario: the live calories tile shows a number the app estimated from heart
       * rate or a MET table at an assumed age and, without a profile weight, an
       * assumed weight. Expected behaviour: the tile's label says it is an estimate,
       * and a measured field beside it keeps its plain label.
       */
      const METRICS = {
        speed: 5,
        avgSpeed: 5,
        distance: 1000,
        heartrate: 140,
        power: 0,
        cadence: 0,
        elevation: 450,
        elevationGain: 20,
        calories: 412,
        lapDistance: 1000,
        lapTime: 200,
        elapsedTime: 200,
        movingTime: 200,
      };

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      function labelOf(tree: Awaited<ReturnType<typeof render>>, field: string): string {
        const texts = tree
          .getByTestId(`data-field-${field}`)
          .findAll((n) => typeof n.children[0] === 'string')
          .map((n) => n.children[0] as string);
        return texts[texts.length - 1]!;
      }

      vaultIt('labels the calories tile as an estimate', async () => {
        const tree = await render(
          <DataFieldGrid fields={['calories', 'distance']} metrics={METRICS} isMetric />
        );
        expect(labelOf(tree, 'calories')).toBe('Calories (est.)');
        expect(labelOf(tree, 'distance')).toBe(i18n.t('recording.fields.distance'));
        expect(tree.getByTestId('data-field-calories').props.accessibilityLabel).toBe(
          'Calories (est.), 412 kcal'
        );
      });
    });
  });

  describe('DataFieldGridKeysOnly', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
    });

    // Mock split: react-i18next returns keys only
    /**
     * Scenario: a screen reader user wants to change a live data field. The only
     * way in is a hold on the tile, which nothing announces.
     * Expected behaviour: each tile offers a change-field action that opens the
     * same picker the hold does, a tile that does nothing on tap is not a button,
     * and a locked screen offers no action.
     */

    describe('DataFieldGrid accessibility actions', () => {
      it('offers a change-field action on a filled tile that is not a button', () => {
        const onLongPressField = jest.fn();
        const tree = renderGrid(onLongPressField);
        const power = tree.getByTestId('data-field-power');

        expect(power.props.accessibilityRole).not.toBe('button');
        expect(power.props.accessibilityLabel).toBe('recording.fields.power, 210 W');
        expect(power.props.accessibilityActions).toEqual([
          { name: 'changeField', label: 'recording.changeField' },
        ]);

        fireEvent(power, 'accessibilityAction', { nativeEvent: { actionName: 'changeField' } });
        expect(onLongPressField).toHaveBeenCalledWith(1, 'power');
      });

      vaultIt('keeps the button role on an empty sensor tile, which a tap pairs', () => {
        const tree = renderGrid(jest.fn());
        const heartrate = tree.getByTestId('data-field-heartrate');

        expect(heartrate.props.accessibilityRole).toBe('button');
        expect(heartrate.props.accessibilityActions).toEqual([
          { name: 'changeField', label: 'recording.changeField' },
        ]);
      });

      vaultIt('offers no action on a locked screen', () => {
        const tree = renderGrid(undefined);

        for (const field of ['heartrate', 'power', 'speed']) {
          expect(
            tree.getByTestId(`data-field-${field}`).props.accessibilityActions
          ).toBeUndefined();
        }
      });
    });
  });
});

vaultDescribe('DataFieldGrid', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('react-native-paper', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/ui', 1);
  });

  describe('DataFieldGridMemo', () => {
    beforeAll(() => {
      useVariant('react-native-paper', 1);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app', 1);
      useVariant('@/shared/ui', 1);
    });

    // Mock split: react-native-paper, @/shared/app and @/shared/ui are replaced

    describe('DataFieldGrid memoisation', () => {
      it('renders only a tile whose displayed value changes', async () => {
        const props = { fields: [...fields], metrics, isMetric: true };
        const { rerender } = await render(<DataFieldGrid {...props} />);
        expect(mockTextRender).toHaveBeenCalledTimes(8);

        mockTextRender.mockClear();
        await rerender(
          <DataFieldGrid
            {...props}
            metrics={{ ...metrics, elapsedTime: 21, movingTime: 21, lapTime: 11 }}
          />
        );
        expect(mockTextRender).not.toHaveBeenCalled();

        await rerender(<DataFieldGrid {...props} metrics={{ ...metrics, speed: 5 }} />);
        expect(mockTextRender).toHaveBeenCalledTimes(2);
        expect(mockTextRender).toHaveBeenCalledWith('recording.fields.speed');
      });
    });
  });

  describe('DataFieldGridTheme', () => {
    beforeAll(() => {
      useVariant('react-native-paper', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 2);
      useVariant('@/shared/ui', 0);
    });

    // Mock split: useTheme is mocked per zone colour

    beforeEach(() => {
      mockDark = false;
    });

    describe('DataFieldGrid heart rate zone in the dark theme', () => {
      /**
       * Scenario: a strap reports a zone 7 heart rate in the dark theme.
       * Expected behaviour: the tile is tinted from the dark zone fill, the same
       * step the zone chips elsewhere draw, not from the light ladder.
       */
      const METRICS = {
        speed: 5,
        avgSpeed: 5,
        distance: 1000,
        heartrate: 192,
        power: 0,
        cadence: 0,
        elevation: 450,
        elevationGain: 20,
        calories: 10,
        lapDistance: 1000,
        lapTime: 200,
        elapsedTime: 200,
        movingTime: 200,
      };

      beforeEach(() => {
        mockDark = true;
      });

      function tileStyle(tree: Awaited<ReturnType<typeof render>>) {
        return flat(tree.getByTestId('data-field-heartrate').props.style);
      }

      it('tints the heart rate tile from the dark zone fill', async () => {
        const tree = await render(
          <DataFieldGrid fields={['heartrate']} metrics={METRICS} isMetric hrZone={{ zone: 7 }} />
        );
        expect(tileStyle(tree).backgroundColor).toBe(
          colorWithOpacity(zoneColour(7, true), opacity.tint3)
        );
        expect(zoneColour(7, true)).not.toBe(zoneColour(7, false));
      });

      it('takes the nearer end of the ladder for a zone past it', async () => {
        const tree = await render(
          <DataFieldGrid fields={['heartrate']} metrics={METRICS} isMetric hrZone={{ zone: 9 }} />
        );
        expect(tileStyle(tree).backgroundColor).toBe(
          colorWithOpacity(zoneColour(7, true), opacity.tint3)
        );
      });

      it('leaves the tile untinted when no zone is known', async () => {
        const tree = await render(
          <DataFieldGrid fields={['heartrate']} metrics={METRICS} isMetric />
        );
        expect(tileStyle(tree).backgroundColor).not.toBe(
          colorWithOpacity(zoneColour(7, true), opacity.tint3)
        );
      });
    });

    describe('DataFieldGrid heart rate zone text and tint', () => {
      /**
       * Scenario: a strap reports a zone 4 heart rate.
       * Expected behaviour: the tile is washed in the zone's tint, faint in light and
       * one step stronger in dark, the number is set in primary text, and the zone
       * name sits beside a dot in the zone's fill, never set in a zone colour itself.
       */
      const METRICS = {
        speed: 5,
        avgSpeed: 5,
        distance: 1000,
        heartrate: 165,
        power: 0,
        cadence: 0,
        elevation: 450,
        elevationGain: 20,
        calories: 10,
        lapDistance: 1000,
        lapTime: 200,
        elapsedTime: 200,
        movingTime: 200,
      };

      describe.each([
        ['light', false, opacity.tint2],
        ['dark', true, opacity.tint3],
      ])('a zoned heart rate tile in %s', (_name, isDark, alpha) => {
        beforeEach(() => {
          mockDark = isDark;
        });

        it('washes the tile in the zone tint', async () => {
          const tree = await render(
            <DataFieldGrid fields={['heartrate']} metrics={METRICS} isMetric hrZone={{ zone: 4 }} />
          );
          const tint = flat(tree.getByTestId('data-field-heartrate').props.style).backgroundColor;
          expect(tint).toBe(zoneTint(4, isDark));
          expect(tint).toBe(colorWithOpacity(zoneColour(4, isDark), alpha));
        });

        it('sets the value and the zone name in primary text, keyed by a zone dot', async () => {
          const tree = await render(
            <DataFieldGrid fields={['heartrate']} metrics={METRICS} isMetric hrZone={{ zone: 4 }} />
          );
          const ink = (isDark ? darkColors : colors).textPrimary;
          const tile = tree.getByTestId('data-field-heartrate');
          const value = tile.findAll((n) => n.children[0] === '165 bpm')[0];
          expect(flat(value.props.style).color).toBe(ink);
          const name = tile.findAll((n) => n.children[0] === 'Z4')[0];
          expect(flat(name.props.style).color).toBe(ink);
          const dot = tree.getByTestId('data-field-heartrate-zone-dot');
          expect(flat(dot.props.style).backgroundColor).toBe(zoneColour(4, isDark));
        });
      });

      it('draws no zone dot when no zone is known', async () => {
        const tree = await render(
          <DataFieldGrid fields={['heartrate']} metrics={METRICS} isMetric />
        );
        expect(tree.queryByTestId('data-field-heartrate-zone-dot')).toBeNull();
      });
    });
  });
});

vaultDescribe('DataFieldGrid tile dividers and value roles', () => {
  /**
   * Scenario: adjacent tiles share one edge, so each divider is drawn once by the tile
   * that has a neighbour across it.
   * Expected behaviour: a tile draws a right divider only when a tile sits to its right,
   * and a bottom divider only when a row sits below it. Outer edges draw nothing.
   */
  vaultIt('draws a right divider only where a tile sits to its right', () => {
    expect(tileBorders(0, 4, 2)).toEqual({ right: true, bottom: true });
    expect(tileBorders(1, 4, 2)).toEqual({ right: false, bottom: true });
    expect(tileBorders(2, 4, 2)).toEqual({ right: true, bottom: false });
    expect(tileBorders(3, 4, 2)).toEqual({ right: false, bottom: false });
  });

  vaultIt('leaves the lone tile of a partial row without a right or bottom divider', () => {
    expect(tileBorders(2, 3, 2)).toEqual({ right: false, bottom: false });
  });

  vaultIt('draws only bottom dividers in one column', () => {
    expect(tileBorders(0, 3, 1)).toEqual({ right: false, bottom: true });
    expect(tileBorders(1, 3, 1)).toEqual({ right: false, bottom: true });
    expect(tileBorders(2, 3, 1)).toEqual({ right: false, bottom: false });
  });

  /**
   * Scenario: the first row's values are the headline of the tile block.
   * Expected behaviour: on GPS the first row takes the headline role and indoors the hero
   * role, and every later row keeps the shared value role.
   */
  vaultIt('gives the first row the headline role on GPS and the hero role indoors', () => {
    expect(tileValueRole(0, 2, 'gps')).toBe('headlineNumber');
    expect(tileValueRole(1, 2, 'gps')).toBe('headlineNumber');
    expect(tileValueRole(1, 2, 'indoor')).toBe('statsHero');
    expect(tileValueRole(2, 2, 'gps')).toBe('statsValueLarge');
  });

  vaultIt('gives only the first tile the lead role in one column', () => {
    expect(tileValueRole(0, 1, 'gps')).toBe('headlineNumber');
    expect(tileValueRole(1, 1, 'gps')).toBe('statsValueLarge');
  });
});
