import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { layout, opacity } from '@/theme';
import { SectionLapList } from '@/features/routes/components/section/SectionLapList';
import type { SectionPerformanceRecord } from '@/features/routes/hooks/useSectionPerformances';
import { useDebugStore } from '@/features/settings/light';
import { stubHardwareBack } from '@/__tests__/__shared__/hardwareBack';

const mockNavigateTo = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));

jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${Object.values(params).join(',')}` : key,
  }),
}));

/**
 * One activity's laps as the screen read returns them: every lap, the ones the
 * athlete excluded flagged rather than dropped.
 */
function record(
  activityId: string,
  starts: number[],
  excluded: number[] = [],
  powers: (number | null)[] = [],
  estimated: number[] = [],
  climb: (number | null)[] = []
): SectionPerformanceRecord {
  return {
    activityId,
    activityName: `Ride ${activityId}`,
    activityDate: new Date('2026-08-01T00:00:00Z'),
    laps: starts.map((s, i) => ({
      id: `${activityId}-${s}`,
      activityId,
      time: 120 + i * 10,
      pace: 3,
      distance: 300,
      direction: i === 1 ? ('reverse' as const) : ('same' as const),
      startIndex: s,
      endIndex: s + 30,
      avgHr: null,
      avgPower: powers[i] ?? null,
      excluded: excluded.includes(s),
      isRecord: false,
      estimated: estimated.includes(s),
      vamMPerH: climb[i] ?? null,
      verticalWPerKg: climb[i] != null ? (climb[i] / 3600) * 9.81 : null,
    })),
    lapCount: starts.length,
    bestTime: 120,
    bestPace: 3,
    avgTime: 125,
    avgPace: 3,
    direction: 'same',
  } as SectionPerformanceRecord;
}

/** Renders the list and enters the exclusion mode, where each lap offers Exclude or Include. */
async function editRender(ui: React.ReactElement) {
  const utils = await render(ui);
  await fireEvent.press(utils.getByTestId('section-lap-edit'));
  return utils;
}

const noop = { onExcludeLap: jest.fn(), onIncludeLap: jest.fn() };

describe('SectionLapList', () => {
  const records = [record('a', [40, 10]), record('b', [5])];

  vaultIt('titles the card as a heading', async () => {
    const { getByRole } = await render(
      <SectionLapList isDark={false} records={records} {...noop} />
    );
    expect(getByRole('header', { name: 'sections.laps' })).toBeTruthy();
  });

  vaultIt('leaves the title off when the screen around it already carries it', async () => {
    const { queryByRole, queryByText, getByTestId } = await render(
      <SectionLapList isDark={false} showTitle={false} records={records} {...noop} />
    );
    expect(getByTestId('section-lap-list')).toBeTruthy();
    expect(queryByRole('header')).toBeNull();
    expect(queryByText('sections.laps')).toBeNull();
  });

  it('lists every lap of the lapped activities only, in track order', async () => {
    const { getByTestId, queryByTestId, getByText } = await render(
      <SectionLapList isDark={false} records={records} {...noop} />
    );
    expect(getByTestId('section-lap-row-a-10')).toBeTruthy();
    expect(getByTestId('section-lap-row-a-40')).toBeTruthy();
    expect(queryByTestId('section-lap-row-b-5')).toBeNull();
    expect(getByText('sections.lap:1 · sections.reverse')).toBeTruthy();
    expect(getByText('sections.lap:2')).toBeTruthy();
  });

  it('opens an older activity from its heading', async () => {
    mockNavigateTo.mockClear();
    const older = { ...record('old', [10, 40]), activityDate: new Date('2025-03-01T00:00:00Z') };
    const newer = { ...record('new', [10, 40]), activityDate: new Date('2026-08-01T00:00:00Z') };
    const { getByTestId } = await render(
      <SectionLapList isDark={false} records={[older, newer]} {...noop} />
    );
    const heading = getByTestId('section-lap-heading-old');
    expect(heading.props.accessibilityRole).toBe('button');
    await fireEvent.press(heading);
    expect(mockNavigateTo).toHaveBeenCalledWith('/activity/old');
  });

  it('opens the activity from a lap row on a card with no map to show it on', async () => {
    mockNavigateTo.mockClear();
    const { getByTestId } = await render(
      <SectionLapList isDark={false} records={[record('old', [10, 40])]} {...noop} />
    );
    await fireEvent.press(getByTestId('section-lap-row-old-40'));
    expect(mockNavigateTo).toHaveBeenCalledWith('/activity/old');
  });

  vaultIt('draws each heading as a full-height row with the disclosure chevron', async () => {
    const { getByTestId } = await render(
      <SectionLapList isDark={false} records={[record('a', [10, 40])]} {...noop} />
    );
    const heading = getByTestId('section-lap-heading-a');
    expect(StyleSheet.flatten(heading.props.style).minHeight).toBe(layout.minTapTarget);
    expect(heading.props.accessibilityLabel).toMatch(/sections\.attemptOpen, Ride a/);
    expect(getByTestId('row-chevron', { includeHiddenElements: true })).toBeTruthy();
  });

  vaultIt('offers no toggle between fewer and all laps', async () => {
    const { queryByTestId } = await render(
      <SectionLapList isDark={false} records={records} {...noop} />
    );
    expect(queryByTestId('section-lap-show-all')).toBeNull();
    expect(queryByTestId('section-lap-show-fewer')).toBeNull();
  });

  describe('exclusion mode', () => {
    const six = [record('a', [10, 40, 70]), record('b', [10, 40, 70])];

    vaultIt('shows no lap action until Edit, then one on every lap', async () => {
      const { getByTestId, queryAllByTestId } = await render(
        <SectionLapList isDark={false} records={six} {...noop} />
      );
      expect(queryAllByTestId(/^section-lap-(exclude|include)-[a-z]-\d+$/)).toHaveLength(0);
      await fireEvent.press(getByTestId('section-lap-edit'));
      expect(queryAllByTestId(/^section-lap-exclude-[a-z]-\d+$/)).toHaveLength(6);
      expect(queryAllByTestId('section-lap-edit')).toHaveLength(0);
    });

    vaultIt('applies a staged exclusion once, on Done, and leaves the mode', async () => {
      const onExcludeLap = jest.fn();
      const { getByTestId, queryAllByTestId } = await editRender(
        <SectionLapList
          isDark={false}
          records={six}
          onExcludeLap={onExcludeLap}
          onIncludeLap={jest.fn()}
        />
      );
      await fireEvent.press(getByTestId('section-lap-exclude-a-40'));
      expect(onExcludeLap).not.toHaveBeenCalled();
      expect(getByTestId('section-lap-include-a-40')).toBeTruthy();
      await fireEvent.press(getByTestId('section-lap-done'));
      expect(onExcludeLap).toHaveBeenCalledTimes(1);
      expect(onExcludeLap).toHaveBeenCalledWith('a', 40);
      expect(queryAllByTestId(/^section-lap-(exclude|include)-[a-z]-\d+$/)).toHaveLength(0);
    });

    vaultIt('drops staged changes on Cancel', async () => {
      const onExcludeLap = jest.fn();
      const { getByTestId } = await editRender(
        <SectionLapList
          isDark={false}
          records={six}
          onExcludeLap={onExcludeLap}
          onIncludeLap={jest.fn()}
        />
      );
      await fireEvent.press(getByTestId('section-lap-exclude-a-40'));
      await fireEvent.press(getByTestId('section-lap-cancel'));
      expect(onExcludeLap).not.toHaveBeenCalled();
      expect(getByTestId('section-lap-edit')).toBeTruthy();
    });

    vaultIt('includes an excluded lap again on Done', async () => {
      const onIncludeLap = jest.fn();
      const { getByTestId } = await editRender(
        <SectionLapList
          isDark={false}
          records={[record('a', [40, 10], [10])]}
          onExcludeLap={jest.fn()}
          onIncludeLap={onIncludeLap}
        />
      );
      expect(getByTestId('section-lap-include-a-10-label')).toHaveTextContent(
        'sections.includeLap'
      );
      expect(getByTestId('section-lap-include-a-10').props.accessibilityLabel).toBe(
        'sections.includeLapNumber:1'
      );
      expect(getByTestId('section-lap-exclude-a-40').props.accessibilityLabel).toBe(
        'sections.excludeLapNumber:2'
      );
      await fireEvent.press(getByTestId('section-lap-include-a-10'));
      await fireEvent.press(getByTestId('section-lap-done'));
      expect(onIncludeLap).toHaveBeenCalledWith('a', 10);
    });

    vaultIt('a change set back before Done calls nothing', async () => {
      const onExcludeLap = jest.fn();
      const onIncludeLap = jest.fn();
      const { getByTestId } = await editRender(
        <SectionLapList
          isDark={false}
          records={six}
          onExcludeLap={onExcludeLap}
          onIncludeLap={onIncludeLap}
        />
      );
      await fireEvent.press(getByTestId('section-lap-exclude-a-40'));
      await fireEvent.press(getByTestId('section-lap-include-a-40'));
      await fireEvent.press(getByTestId('section-lap-done'));
      expect(onExcludeLap).not.toHaveBeenCalled();
      expect(onIncludeLap).not.toHaveBeenCalled();
    });

    vaultIt('back ends the mode without applying', async () => {
      const back = stubHardwareBack();
      const onExcludeLap = jest.fn();
      const { getByTestId } = await editRender(
        <SectionLapList
          isDark={false}
          records={six}
          onExcludeLap={onExcludeLap}
          onIncludeLap={jest.fn()}
        />
      );
      await fireEvent.press(getByTestId('section-lap-exclude-a-40'));
      let consumed = false;
      await act(() => {
        consumed = back.press();
      });
      back.restore();
      expect(consumed).toBe(true);
      expect(onExcludeLap).not.toHaveBeenCalled();
      expect(getByTestId('section-lap-edit')).toBeTruthy();
    });
  });

  it('keeps an excluded lap listed and muted, with no action outside the mode', async () => {
    const { getByTestId, queryByTestId } = await render(
      <SectionLapList isDark={false} records={[record('a', [40, 10, 70], [10])]} {...noop} />
    );
    expect(getByTestId('section-lap-excluded-a-10')).toHaveTextContent('sections.lapExcluded');
    expect(StyleSheet.flatten(getByTestId('section-lap-row-a-10').props.style).opacity).toBe(
      opacity.dim
    );
    expect(
      StyleSheet.flatten(getByTestId('section-lap-row-a-40').props.style).opacity
    ).toBeUndefined();
    expect(queryByTestId('section-lap-include-a-10')).toBeNull();
  });

  vaultIt('lifts the lap actions with hit slop on rows below the tap-target height', async () => {
    const { getByTestId } = await editRender(
      <SectionLapList isDark={false} records={records} {...noop} />
    );
    const row = StyleSheet.flatten(getByTestId('section-lap-row-a-40').props.style);
    expect(row.minHeight ?? 0).toBeLessThan(layout.minTapTarget);
    expect(getByTestId('section-lap-exclude-a-40').props.hitSlop).toEqual(
      expect.objectContaining({ top: expect.any(Number), bottom: expect.any(Number) })
    );
  });

  it('marks the lap the engine names as the record, and not a quicker partial lap', async () => {
    const withFragment = { ...record('a', [10, 40]) };
    withFragment.laps = [
      { ...withFragment.laps[0]!, time: 40, isRecord: false },
      { ...withFragment.laps[1]!, direction: 'same' as const, time: 95, isRecord: true },
    ];
    const { getByTestId, queryByTestId } = await render(
      <SectionLapList isDark={false} records={[withFragment, record('b', [5, 20])]} {...noop} />
    );
    expect(getByTestId('section-lap-record-a-40')).toBeTruthy();
    expect(queryByTestId('section-lap-record-a-10')).toBeNull();
    expect(queryByTestId('section-lap-record-b-5')).toBeNull();
    expect(queryByTestId('section-lap-record-b-20')).toBeNull();
  });

  vaultIt('renders nothing when no activity lapped the section', async () => {
    const { queryByTestId } = await render(
      <SectionLapList isDark={false} records={[record('b', [5])]} {...noop} />
    );
    expect(queryByTestId('section-lap-list')).toBeNull();
  });

  it("shows a lap's stored mean watts, and nothing for a lap without power", async () => {
    const { getByText, queryByText } = await render(
      <SectionLapList
        isDark={false}
        records={[record('a', [10, 40, 70], [], [245.4, null, 0])]}
        {...noop}
      />
    );
    expect(getByText('245 W')).toBeTruthy();
    expect(queryByText(/ W$/, { exact: false })).toBe(getByText('245 W'));
    expect(queryByText('0 W')).toBeNull();
  });

  it('lists a pass with no time as a partial pass, with no time and no record mark', async () => {
    const timed = record('a', [10]);
    const gap = record('a', [40]);
    const partial: SectionPerformanceRecord = {
      ...timed,
      laps: [...timed.laps, { ...gap.laps[0], time: 0, pace: 0, direction: 'partial' as const }],
      lapCount: 2,
    };
    const { getByTestId, getByText, queryByTestId } = await render(
      <SectionLapList isDark={false} records={[partial]} {...noop} />
    );
    expect(getByTestId('section-lap-row-a-40')).toBeTruthy();
    expect(getByText('sections.partialPass')).toBeTruthy();
    expect(queryByTestId('section-lap-record-a-40')).toBeNull();
  });

  it('keeps the watts of an excluded lap', async () => {
    const { getByText } = await render(
      <SectionLapList
        isDark={false}
        records={[record('a', [10, 40], [40], [200, 310])]}
        {...noop}
      />
    );
    expect(getByText('310 W')).toBeTruthy();
  });

  describe('opened for one activity', () => {
    const two = [record('a', [10, 40]), record('b', [10, 40])];

    vaultIt('marks that activity alone, and announces its heading as selected', async () => {
      const { getByTestId } = await render(
        <SectionLapList isDark={false} records={two} focusActivityId="b" {...noop} />
      );
      const tinted = (id: string) =>
        StyleSheet.flatten(getByTestId(`section-lap-activity-${id}`).props.style).backgroundColor;
      expect(tinted('b')).toBeDefined();
      expect(tinted('a')).toBeUndefined();
      expect(getByTestId('section-lap-heading-b').props.accessibilityState).toEqual(
        expect.objectContaining({ selected: true })
      );
    });

    vaultIt('hands the marked activity to the screen once it is laid out', async () => {
      const onFocusLayout = jest.fn();
      const { getByTestId } = await render(
        <SectionLapList
          isDark={false}
          records={two}
          focusActivityId="b"
          onFocusLayout={onFocusLayout}
          {...noop}
        />
      );
      const target = { measureLayout: jest.fn() };
      await fireEvent(getByTestId('section-lap-activity-b'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 300, width: 300, height: 80 } },
        currentTarget: target,
      });
      expect(onFocusLayout).toHaveBeenCalledWith(target);
      expect(getByTestId('section-lap-activity-a').props.onLayout).toBeUndefined();
    });
  });
});

describe('SectionLapList provenance', () => {
  const lapped = [record('a', [40, 10], [], [], [10])];

  it('labels an estimated lap beside its time and leaves a gate-timed lap bare', async () => {
    const { getByTestId, queryByTestId } = await render(
      <SectionLapList isDark={false} records={lapped} {...noop} />
    );
    expect(getByTestId('section-lap-estimated-a-10')).toBeTruthy();
    expect(queryByTestId('section-lap-estimated-a-40')).toBeNull();
  });

  vaultIt('speaks the estimate in the time of the lap that carries it', async () => {
    const { getByTestId } = await render(
      <SectionLapList isDark={false} records={lapped} {...noop} />
    );
    expect(getByTestId('section-lap-time-a-10').props.accessibilityLabel).toBe(
      'sections.estimatedValue:2:10'
    );
    expect(getByTestId('section-lap-time-a-40').props.accessibilityLabel).toBeUndefined();
  });

  describe('climb rate', () => {
    const climbing = [record('c', [40, 10], [], [], [], [900, null])];

    afterEach(() => useDebugStore.setState({ experimentalFeatures: {} }));

    it('draws the rate and its vertical power under the climbing switch', async () => {
      useDebugStore.setState({ experimentalFeatures: { climbingBests: true } });
      const { getByTestId, queryByTestId } = await render(
        <SectionLapList isDark={false} records={climbing} {...noop} />
      );
      expect(getByTestId('section-lap-climb-c-40').props.children).toBe(
        '900 units.metresPerHour · 2.45 units.wattsPerKg'
      );
      expect(queryByTestId('section-lap-climb-c-10')).toBeNull();
    });

    it('draws no rate with the switch off', async () => {
      const { queryByTestId } = await render(
        <SectionLapList isDark={false} records={climbing} {...noop} />
      );
      expect(queryByTestId('section-lap-climb-c-40')).toBeNull();
    });
  });
});
