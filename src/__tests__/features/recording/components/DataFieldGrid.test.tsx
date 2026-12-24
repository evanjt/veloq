import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { DataFieldGrid } from '@/features/recording/components/DataFieldGrid';
import { formatRecordingSpeed } from '@/features/recording/lib/formatRecordingSpeed';
import { ABSENT } from '@/shared/format/absent';
import type { ActivityType, DataFieldType } from '@/types';
import { recordings } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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

let mockDark = false;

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
        power: null as number | null,
        cadence: null as number | null,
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

      it('shows a fresh zero as 0 W and 0 rpm and a tap does nothing', async () => {
        const { tree, onEmptySensorTap } = await renderGrid({
          ...METRICS,
          power: 0,
          cadence: 0,
        });
        expect(tree.getByTestId('data-field-power').props.accessibilityLabel).toBe(
          'recording.fields.power, 0 W'
        );
        expect(tree.getByTestId('data-field-cadence').props.accessibilityLabel).toBe(
          'recording.fields.cadence, 0 rpm'
        );
        await fireEvent.press(tree.getByTestId('data-field-power'));
        await fireEvent.press(tree.getByTestId('data-field-cadence'));
        expect(onEmptySensorTap).not.toHaveBeenCalled();
      });

      it('does nothing on a tap for a non-sensor tile', async () => {
        const { tree, onEmptySensorTap } = await renderGrid();
        await fireEvent.press(tree.getByTestId('data-field-speed'));
        expect(onEmptySensorTap).not.toHaveBeenCalled();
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
    });
  });
});
