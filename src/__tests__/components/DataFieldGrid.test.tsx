import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

import { DataFieldGrid } from '@/features/recording/components/DataFieldGrid';
import { formatRecordingSpeed } from '@/features/recording/lib/formatRecordingSpeed';
import { i18n, initialiseI18n } from '@/i18n';
import { ABSENT } from '@/shared/format/absent';
import type { ActivityType, DataFieldType } from '@/types';

import { recordings } from 'veloqrs';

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
    livePace.mockImplementation((speed: number, sport: string | undefined, isMetric: boolean) => ({
      text: `engine ${speed} ${sport ?? 'none'} ${isMetric ? 'metric' : 'imperial'}`,
      seconds: undefined,
    }));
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
    const tree = await render(<DataFieldGrid fields={['heartrate']} metrics={METRICS} isMetric />);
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
