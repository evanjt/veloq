import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { opacity, trophyMetal } from '@/theme';
import { SectionLapList } from '@/features/routes/components/section/SectionLapList';
import type { SectionPerformanceRecord } from '@/features/routes/hooks/useSectionPerformances';
import { useDebugStore } from '@/features/settings/light';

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

const noop = { onExcludeLap: jest.fn(), onIncludeLap: jest.fn() };

describe('SectionLapList', () => {
  const records = [record('a', [40, 10]), record('b', [5])];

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

  it('draws the lap record as the gold mark, with no canvas, in the trophy metal', async () => {
    const withFragment = { ...record('a', [10, 40]) };
    withFragment.laps = [
      { ...withFragment.laps[0]!, time: 40, isRecord: false },
      { ...withFragment.laps[1]!, direction: 'same' as const, time: 95, isRecord: true },
    ];
    const { getByTestId, queryByTestId } = await render(
      <SectionLapList isDark={false} records={[withFragment, record('b', [5, 20])]} {...noop} />
    );
    expect(queryByTestId('section-lap-record-a-40-canvas')).toBeNull();
    expect(
      getByTestId('section-lap-record-a-40-glyph', { includeHiddenElements: true })
    ).toHaveStyle({
      color: trophyMetal(false).top,
    });
  });

  vaultIt('shines the lap record as a new record when the engine says it is recent', async () => {
    const withFragment = { ...record('a', [10, 40]) };
    withFragment.laps = [
      { ...withFragment.laps[0]!, time: 40, isRecord: false },
      {
        ...withFragment.laps[1]!,
        direction: 'same' as const,
        time: 95,
        isRecord: true,
        isRecentRecord: true,
      },
    ];
    const { getByTestId, queryByTestId } = await render(
      <SectionLapList isDark={false} records={[withFragment, record('b', [5, 20])]} {...noop} />
    );

    expect(queryByTestId('section-lap-record-a-40-canvas')).toBeTruthy();
    expect(getByTestId('section-lap-record-a-40').props.accessibilityLabel).toBe(
      'a11y.newPersonalRecord'
    );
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
