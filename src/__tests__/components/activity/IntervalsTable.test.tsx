/**
 * Scenario: the intervals table is shown for rides, runs and swims, from a recording's own laps
 * or from detected intervals, at large system text sizes and in both themes.
 *
 * Expected behaviour: stat cells carry the dense cap, laps read as Laps, zone labels and measure
 * columns are set in primary text, and the speed column reads the engine's pace text.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { FfiIntervalKind } from 'veloqrs';

import { IntervalsTable } from '@/features/activity/components/IntervalsTable';
import { intervalsAreLaps } from '@/features/activity/lib/intervalTypeLabel';
import { i18n, initialiseI18n } from '@/i18n';
import { formatSportSpeedText } from '@/shared/format/format';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { colors, darkColors } from '@/theme';
import { zoneColour } from '@/theme/zoneColour';
import type { ActivityInterval, ActivityType } from '@/types';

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
    const cells = [screen.getByText('1'), ...screen.getAllByLabelText('No data')];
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
    expect(intervalsAreLaps([row(1, FfiIntervalKind.Lap), row(2, FfiIntervalKind.Lap)])).toBe(true);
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
    expect(screen.getAllByText('Lap')).toHaveLength(2);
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
    await render(
      <IntervalsTable
        intervals={[interval(watts)]}
        activityType={activityType}
        isMetric
        isDark={isDark}
      />
    );
    const label = screen.getByText('Z6');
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
    it.each([false, true])('sets heart rate and power in primary text, dark %s', async (isDark) => {
      await render(
        <IntervalsTable intervals={[interval(250)]} activityType="Ride" isMetric isDark={isDark} />
      );
      const ink = (isDark ? darkColors : colors).textPrimary;
      for (const value of [/^150/, /^250/]) {
        const cell = screen.getByText(value);
        expect(cell).toHaveStyle({ color: ink });
      }
    });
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
      expect(screen.getByText('2:03 /100m')).toBeTruthy();
      expect(screen.queryByText(/km\/h/)).toBeNull();
    });

    it('reads an imperial swim as the engine pace per 100 yd', async () => {
      await renderRow('Swim', interval(100, 120, { metric: '2:03', imperial: '1:52' }), false);
      expect(screen.getByText('1:52 /100yd')).toBeTruthy();
    });

    it('reads a run as the engine pace per km', async () => {
      await renderRow('Run', interval(1000, 300, { metric: '5:01', imperial: '8:04' }));
      expect(screen.getByText('5:01 /km')).toBeTruthy();
    });

    it('reads a run in miles as the engine pace per mile', async () => {
      await renderRow('Run', interval(1000, 300, { metric: '5:01', imperial: '8:04' }), false);
      expect(screen.getByText('8:04 /mi')).toBeTruthy();
    });

    it('shows the absent mark for a run lap the engine wrote no pace for', async () => {
      await renderRow('Run', interval(1000, 300));
      expect(screen.getByText('--:--')).toBeTruthy();
    });

    it('reads a ride as speed', async () => {
      await renderRow('Ride', interval(1000, 120));
      expect(screen.getByText('30.0 km/h')).toBeTruthy();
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
