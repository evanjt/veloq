import { render, screen, fireEvent } from '@testing-library/react-native';
import { FfiIntervalKind } from 'veloqrs';
import { IntervalsTable } from '@/features/activity/components/IntervalsTable';
import { initialiseI18n } from '@/i18n';
import { formatSportSpeedText } from '@/shared/format/format';
import { zoneColour } from '@/theme/zoneColour';
import type { ActivityInterval, ActivityType } from '@/types';
import { useThemePreferenceStore } from '@/shared/app/ThemeProvider';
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

afterAll(settleVariants);
afterEach(() => useThemePreferenceStore.setState({ preference: 'system' }));

describe('IntervalsTable', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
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
      layoutWidth(180);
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
