import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { FfiIntervalKind } from 'veloqrs';
import { IntervalsTable } from '@/features/activity/components/IntervalsTable';
import { intervalsAreLaps } from '@/features/activity/lib/intervalTypeLabel';
import { i18n, initialiseI18n } from '@/i18n';
import { formatSportSpeedText } from '@/shared/format/format';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { colors, darkColors } from '@/theme';
import { zoneColour } from '@/theme/zoneColour';
import type { ActivityInterval, ActivityType } from '@/types';
import { useThemePreferenceStore } from '@/shared/app/ThemeProvider';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { hostSelection } from '@/shared/app/mapSelection';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { useMapSheetStops, restingStop } from '@/shared/app/mapSheetStop';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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

const interval = { id: 4, type: 'WORK', startIndex: 2, endIndex: 9, elapsedTime: 60 } as never;

afterAll(settleVariants);
afterEach(() => useThemePreferenceStore.setState({ preference: 'system' }));

describe('IntervalsTable', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the intervals table is shown for rides, runs and swims, from a recording's own laps
   * or from detected intervals, at large system text sizes and in both themes.
   *
   * Expected behaviour: stat cells carry the dense cap, laps read as Laps, zone labels and measure
   * columns are set in primary text, and the speed column reads the engine's pace text.
   */

  vaultDescribe('intervals table text scale', () => {
    const interval = {
      id: 1,
      kind: FfiIntervalKind.Work,
      startIndex: 0,
      endIndex: 10,
      distance: 1000,
      movingTime: 120,
    } as ActivityInterval;

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    it('caps the index and stat cells at the dense scale', async () => {
      await render(
        <IntervalsTable intervals={[interval]} activityType="Ride" isMetric isDark={false} />
      );
      const cells = [screen.getByText(/^1 /), ...screen.getAllByText('--')];
      for (const cell of cells) {
        expect(cell.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
      }
    });
  });

  vaultDescribe('laps read from a recording', () => {
    const row = (id: number, kind: FfiIntervalKind) =>
      ({
        id,
        kind,
        startIndex: 0,
        endIndex: 10,
        distance: 1000,
        movingTime: 120,
      }) as ActivityInterval;

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    it('are headed Laps only when every row is a lap', () => {
      expect(intervalsAreLaps([row(1, FfiIntervalKind.Lap), row(2, FfiIntervalKind.Lap)])).toBe(
        true
      );
      expect(intervalsAreLaps([row(1, FfiIntervalKind.Work), row(2, FfiIntervalKind.Lap)])).toBe(
        false
      );
      expect(intervalsAreLaps([row(1, FfiIntervalKind.Work)])).toBe(false);
      expect(intervalsAreLaps([])).toBe(false);
      expect(intervalsAreLaps(undefined)).toBe(false);
    });

    it('have a heading word and name their rows Lap', async () => {
      await render(
        <IntervalsTable
          intervals={[row(1, FfiIntervalKind.Lap), row(2, FfiIntervalKind.Lap)]}
          activityType="Ride"
          isMetric
          isDark={false}
        />
      );
      expect(i18n.t('activityDetail.tabs.laps')).toBe('Laps');
      expect(screen.getAllByText(/ Lap$/)).toHaveLength(2);
    });
  });

  vaultDescribe('the intervals table zone palette and measure columns', () => {
    function interval(watts?: number): ActivityInterval {
      return {
        id: 1,
        kind: FfiIntervalKind.Work,
        startIndex: 0,
        endIndex: 100,
        distance: 1200,
        movingTime: 180,
        averageSpeed: 6.7,
        averageHeartrate: 150,
        averageWatts: watts,
        zone: 6,
      } as ActivityInterval;
    }

    async function zoneLabelColour(
      activityType: ActivityType,
      watts?: number,
      isDark = false
    ): Promise<string | undefined> {
      useThemePreferenceStore.setState({ preference: isDark ? 'dark' : 'light' });
      await render(
        <IntervalsTable
          intervals={[interval(watts)]}
          activityType={activityType}
          isMetric
          isDark={isDark}
        />
      );
      const label = screen.getByText(/Z6$/);
      const style = [label.props.style].flat(Infinity).filter(Boolean) as { color?: string }[];
      return style.reverse().find((s) => s.color)?.color;
    }

    describe('the intervals table zone palette', () => {
      it.each(['Ride', 'GravelRide', 'MountainBikeRide', 'Handcycle', 'Velomobile', 'VirtualRide'])(
        'sets a %s work interval with watts in primary text',
        async (type) => {
          const colour = await zoneLabelColour(type as ActivityType, 250);
          expect(colour).toBe(colors.textPrimary);
          expect(colour).not.toBe(zoneColour(6, false));
        }
      );

      it('keeps primary text on a ride with no watts at all', async () => {
        expect(await zoneLabelColour('Ride', undefined)).toBe(colors.textPrimary);
      });

      it('sets a run in the dark theme in its primary text', async () => {
        expect(await zoneLabelColour('Run', undefined, true)).toBe(darkColors.textPrimary);
      });
    });

    describe('the intervals table measure columns', () => {
      it.each([false, true])(
        'sets heart rate and power in primary text, dark %s',
        async (isDark) => {
          useThemePreferenceStore.setState({ preference: isDark ? 'dark' : 'light' });
          await render(
            <IntervalsTable
              intervals={[interval(250)]}
              activityType="Ride"
              isMetric
              isDark={isDark}
            />
          );
          const ink = (isDark ? darkColors : colors).textPrimary;
          for (const value of [/^150/, /^250/]) {
            const cell = screen.getByText(value);
            expect(cell).toHaveStyle({ color: ink });
          }
        }
      );
    });
  });

  vaultDescribe('the unit sits in the header', () => {
    function ride(): ActivityInterval {
      return {
        id: 1,
        kind: FfiIntervalKind.Work,
        startIndex: 0,
        endIndex: 100,
        distance: 5000,
        movingTime: 568,
        averageSpeed: 31.7 / 3.6,
      } as ActivityInterval;
    }

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    it('heads the speed column km/h and leaves the unit out of every cell', async () => {
      await render(
        <IntervalsTable intervals={[ride()]} activityType="Ride" isMetric isDark={false} />
      );
      expect(screen.getAllByText('km/h')).toHaveLength(1);
      expect(screen.getByText('31.7')).toBeTruthy();
      expect(screen.queryByText(/31\.7 km\/h/)).toBeNull();
    });

    it('heads a swim /100m', async () => {
      const swim = { ...ride(), averageSpeedMetricText: '2:03' } as ActivityInterval;
      await render(
        <IntervalsTable intervals={[swim]} activityType="Swim" isMetric isDark={false} />
      );
      expect(screen.getByText('/100m')).toBeTruthy();
      expect(screen.getByText('2:03')).toBeTruthy();
    });
  });

  describe('the type cell and a narrow width', () => {
    function work(id: number, zone: number): ActivityInterval {
      return {
        id,
        kind: FfiIntervalKind.Work,
        startIndex: 0,
        endIndex: 100,
        distance: 1200,
        movingTime: 180,
        averageSpeed: 6.7,
        averageHeartrate: 150,
        averageWatts: 250,
        zone,
      } as ActivityInterval;
    }

    const layoutWidth = (width: number) =>
      fireEvent(screen.getByTestId('data-table'), 'layout', {
        nativeEvent: { layout: { width, height: 100 } },
      });

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    it('draws the zone colour as a dot ahead of the type label', async () => {
      await render(
        <IntervalsTable intervals={[work(1, 3)]} activityType="Ride" isMetric isDark={false} />
      );
      expect(screen.getByTestId('1-dot')).toHaveStyle({ backgroundColor: zoneColour(3, false) });
      expect(screen.getByText('1 Z3')).toBeTruthy();
    });

    it('keeps every column while the width holds them', async () => {
      await render(
        <IntervalsTable intervals={[work(1, 3)]} activityType="Ride" isMetric isDark={false} />
      );
      layoutWidth(900);
      expect(screen.getByText('km/h')).toBeTruthy();
    });

    it('drops the speed column and keeps the rest on a narrow width', async () => {
      await render(
        <IntervalsTable intervals={[work(1, 3)]} activityType="Ride" isMetric isDark={false} />
      );
      layoutWidth(240);
      expect(screen.queryByText('km/h')).toBeNull();
      expect(screen.queryByText('6.7')).toBeNull();
      expect(screen.getByText('bpm')).toBeTruthy();
      expect(screen.getByText('W')).toBeTruthy();
    });
  });

  describe('sport speed text', () => {
    function interval(
      distance: number,
      seconds: number,
      texts: { metric?: string; imperial?: string } = {}
    ): ActivityInterval {
      return {
        id: 1,
        kind: FfiIntervalKind.Work,
        startIndex: 0,
        endIndex: 100,
        distance,
        movingTime: seconds,
        averageSpeed: distance / seconds,
        ...(texts.metric === undefined ? {} : { averageSpeedMetricText: texts.metric }),
        ...(texts.imperial === undefined ? {} : { averageSpeedImperialText: texts.imperial }),
      } as ActivityInterval;
    }

    async function renderRow(type: ActivityType, row: ActivityInterval, isMetric = true) {
      await render(
        <IntervalsTable intervals={[row]} activityType={type} isMetric={isMetric} isDark={false} />
      );
    }

    describe('the intervals table speed column', () => {
      it('reads a swim as the engine pace per 100 m', async () => {
        await renderRow('Swim', interval(100, 120, { metric: '2:03', imperial: '1:52' }));
        expect(screen.getByText('2:03')).toBeTruthy();
        expect(screen.queryByText(/km\/h/)).toBeNull();
      });

      it('reads an imperial swim as the engine pace per 100 yd', async () => {
        await renderRow('Swim', interval(100, 120, { metric: '2:03', imperial: '1:52' }), false);
        expect(screen.getByText('1:52')).toBeTruthy();
      });

      it('reads a run as the engine pace per km', async () => {
        await renderRow('Run', interval(1000, 300, { metric: '5:01', imperial: '8:04' }));
        expect(screen.getByText('5:01')).toBeTruthy();
      });

      it('reads a run in miles as the engine pace per mile', async () => {
        await renderRow('Run', interval(1000, 300, { metric: '5:01', imperial: '8:04' }), false);
        expect(screen.getByText('8:04')).toBeTruthy();
      });

      it('shows the absent mark for a run lap the engine wrote no pace for', async () => {
        await renderRow('Run', interval(1000, 300));
        expect(screen.getByText('--:--')).toBeTruthy();
      });

      it('reads a ride as speed', async () => {
        await renderRow('Ride', interval(1000, 120));
        expect(screen.getByText('30.0')).toBeTruthy();
      });
    });

    describe('formatSportSpeedText', () => {
      const text = { metricText: '9:59', imperialText: '16:04' };

      it('prints the engine text with the unit of the sport and system', () => {
        expect(formatSportSpeedText(100 / 120, 'Swim', true, text)).toBe('9:59 /100m');
        expect(formatSportSpeedText(100 / 120, 'Swim', false, text)).toBe('16:04 /100yd');
        expect(formatSportSpeedText(1000 / 300, 'Run', true, text)).toBe('9:59 /km');
        expect(formatSportSpeedText(1000 / 300, 'Walk', false, text)).toBe('16:04 /mi');
      });

      it('prints a speed for a sport that reads one, whatever text came with it', () => {
        expect(formatSportSpeedText(1000 / 120, 'Ride', true, text)).toBe('30.0 km/h');
      });

      it('keeps the absent mark for a pace the engine sent no text for', () => {
        expect(formatSportSpeedText(0, 'Swim', true, {})).toBe('--:--');
        expect(formatSportSpeedText(3, 'Run', true, { imperialText: '8:56' })).toBe('--:--');
      });
    });
  });
});

vaultDescribe('intervalRowFocus', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: the athlete taps a row of the intervals table on an activity card in a map sheet.
   * Expected behaviour: the first tap holds the interval's range of the track as the selection and
   * lowers the sheet, a tap on the marked row lets it go, and an empty table draws no row.
   */

  describe('an interval row tap shows its range on the map', () => {
    let key: string;

    function mount(intervals: never[] = [interval], seconds?: number[]) {
      return render(
        <MapSheetCardContext.Provider
          value={{ hostKey: key, index: 0, onTop: true, opens: () => true } as never}
        >
          <IntervalsTable
            intervals={intervals}
            activityType="Ride"
            isMetric
            isDark={false}
            seconds={seconds}
          />
        </MapSheetCardContext.Provider>
      );
    }

    beforeEach(() => {
      useMapSheetHosts.setState({ hosts: {} });
      useMapSheetStops.setState({ sheets: {}, presenters: {} });
      key = openHost('activity', 'a1');
      useMapSheetStops.setState({ sheets: { [key]: { stop: 2, toolReturn: null } as never } });
    });

    it('holds the range, marks the row and lowers the sheet', () => {
      const screen = mount();
      fireEvent.press(screen.getByTestId('interval-row-4'));
      expect(hostSelection(key, 0)).toEqual({
        kind: 'interval',
        id: '4',
        range: { start: 2, end: 9 },
      });
      expect(restingStop(key)).toBe(0);
      expect(screen.getByTestId('interval-row-4').props.accessibilityState).toMatchObject({
        selected: true,
      });
    });

    it('lets the interval go on a second tap', () => {
      const screen = mount();
      fireEvent.press(screen.getByTestId('interval-row-4'));
      fireEvent.press(screen.getByTestId('interval-row-4'));
      expect(hostSelection(key, 0)).toBeNull();
    });

    it('draws no row for an empty list', () => {
      const screen = mount([]);
      expect(screen.queryByTestId('interval-row-4')).toBeNull();
    });

    it('places the range on the track by its seconds when samples were dropped', () => {
      const timed = { id: 7, type: 'WORK', startIndex: 4, endIndex: 9, startTime: 20, endTime: 40 };
      // Samples without a position were dropped, so the raw indexes run late of the seconds.
      const seconds = [0, 5, 15, 20, 25, 30, 35, 40, 45, 50];
      const screen = mount([timed as never], seconds);
      fireEvent.press(screen.getByTestId('interval-row-7'));
      expect(hostSelection(key, 0)?.range).toEqual({ start: 3, end: 7 });
    });
  });
});
