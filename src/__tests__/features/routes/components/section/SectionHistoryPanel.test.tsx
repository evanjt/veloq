import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { SectionHistoryPanel } from '@/features/routes/components/section/SectionHistoryPanel';
import { NO_EVENT_DETAILS } from '@/features/routes/lib/sectionLedger';
import type { FfiChangeReason, FfiSectionChangeSummary, FfiSectionEventDetails } from 'veloqrs';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${Object.values(params).join(',')}` : key,
  }),
}));

let mockMetric = true;
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => mockMetric,
}));

/** A ledger row's details, with only the fields the case names. */
const details = (fields: Partial<FfiSectionEventDetails>): FfiSectionEventDetails => ({
  ...NO_EVENT_DETAILS,
  ...fields,
});

const history = [
  {
    id: 2,
    at: '2026-08-20 00:00:00',
    kind: 'recut',
    details: details({
      around: ['act_a', 'act_b'],
      forkAround: ['act_f'],
    }),
    geometryVersion: 2,
  },
  {
    id: 3,
    at: '2026-08-21 00:00:00',
    kind: 'pr_rebased',
    details: details({ prFrom: 400, prTo: 520 }),
    geometryVersion: null,
  },
  { id: 1, at: '2026-08-01 00:00:00', kind: 'formed', details: undefined, geometryVersion: 1 },
];

const recordsRow = (id: number, records: FfiSectionChangeSummary['records']) => ({
  id,
  at: '2026-09-29 00:00:00',
  kind: 'recut',
  details: details({ summary: { records } }),
  geometryVersion: 3,
});
const versions = [
  { version: 2, createdAt: '2026-08-20', milestone: false, pinned: false },
  { version: 1, createdAt: '2026-08-01', milestone: true, pinned: false },
];

async function renderPanel(
  overrides: Partial<React.ComponentProps<typeof SectionHistoryPanel>> = {}
) {
  const props = {
    isDark: false,
    history,
    versions,
    pinnedVersion: null,
    shownVersion: null,
    onShowVersion: jest.fn(),
    onRevert: jest.fn(),
    onUnpin: jest.fn(),
    ...overrides,
  };
  return { ...(await render(<SectionHistoryPanel {...props} />)), props };
}

describe('SectionHistoryPanel', () => {
  it('renders every change with its context and the re-based record', async () => {
    const { getByTestId, getByText, queryByTestId } = await renderPanel();
    expect(getByTestId('section-history-event-recut')).toBeTruthy();
    expect(getByTestId('section-history-event-formed')).toBeTruthy();
    expect(getByText('sectionHistory.kind_recut')).toBeTruthy();
    expect(getByText('sectionHistory.prMoved:6:40,8:40')).toBeTruthy();
    expect(getByTestId('section-history-around-2-act_a')).toBeTruthy();
    expect(queryByTestId('section-history-fork-2-act_f')).toBeNull();
  });

  it('draws a record only where it moved, with its sport and direction', async () => {
    const { getByText, queryByText } = await renderPanel({
      history: [
        recordsRow(5, [
          { sport: 'Run', from: 250, to: 240 },
          { sport: 'Ride', direction: 'reverse', from: 200, to: 190 },
        ]),
        recordsRow(6, []),
      ],
    });
    expect(getByText('activityTypes.Run:Run · sectionHistory.prMoved:4:10,4:00')).toBeTruthy();
    expect(
      getByText('activityTypes.Ride:Ride · sections.reverse · sectionHistory.prMoved:3:20,3:10')
    ).toBeTruthy();
    expect(queryByText(/prEra/)).toBeNull();
  });

  it('draws a rebased record on its own row only when no re-cut took it', async () => {
    const rebased = (id: number, foldedInto?: number) => ({
      id,
      at: '2026-10-02 00:00:00',
      kind: 'pr_rebased',
      details: details({
        prFrom: 600,
        prTo: 580,
        ...(foldedInto == null ? {} : { summary: { records: [], foldedInto } }),
      }),
      geometryVersion: null,
    });
    const { getAllByText } = await renderPanel({ history: [rebased(8), rebased(9, 7)] });
    expect(getAllByText('sectionHistory.prMoved:10:00,9:40')).toHaveLength(1);
  });

  it('marks the entry the panel was opened for and hands its row to the scroll', async () => {
    const onScrollToEntry = jest.fn();
    const { getByTestId } = await renderPanel({ focusEventId: 3, onScrollToEntry });
    expect(getByTestId('section-history-event-pr_rebased').props.accessibilityState).toEqual({
      selected: true,
    });
    expect(getByTestId('section-history-event-recut').props.accessibilityState).toBeUndefined();
    expect(onScrollToEntry).toHaveBeenCalledTimes(1);
  });

  it('marks nothing when the entry is gone', async () => {
    const onScrollToEntry = jest.fn();
    const { getByTestId } = await renderPanel({ focusEventId: 99, onScrollToEntry });
    expect(getByTestId('section-history-event-recut').props.accessibilityState).toBeUndefined();
    expect(onScrollToEntry).not.toHaveBeenCalled();
  });

  it('reverts a stored version and shows it on the map', async () => {
    const { getByTestId, queryByTestId, props } = await renderPanel();
    expect(queryByTestId('section-version-2-revert')).toBeNull();
    await fireEvent.press(getByTestId('section-version-1-revert'));
    expect(props.onRevert).toHaveBeenCalledWith(1);
    await fireEvent.press(getByTestId('section-version-1-show'));
    expect(props.onShowVersion).toHaveBeenCalledWith(1);
  });

  it('offers unpin only when pinned, and never a revert onto the pin', async () => {
    const { queryByTestId } = await renderPanel();
    expect(queryByTestId('section-history-unpin')).toBeNull();
    const pinned = await renderPanel({ pinnedVersion: 1 });
    await fireEvent.press(pinned.getByTestId('section-history-unpin'));
    expect(pinned.props.onUnpin).toHaveBeenCalled();
    expect(pinned.queryByTestId('section-version-1-revert')).toBeNull();
    expect(pinned.getByTestId('section-version-2-revert')).toBeTruthy();
  });
});

describe('one headline and one reason per change', () => {
  const summaryEvent = (
    id: number,
    kind: string,
    summary: Partial<FfiSectionChangeSummary>,
    fields: Partial<FfiSectionEventDetails> = {}
  ) => ({
    id,
    at: '2026-10-10 00:00:00',
    kind,
    details: details({ summary: { records: [], ...summary }, ...fields }),
    geometryVersion: 2,
  });
  const reason = (fields: Partial<FfiChangeReason>): FfiChangeReason => ({
    kind: 'traffic_cliff',
    ...fields,
  });

  it('words a lengthened end with the engine counts and no long sentence', async () => {
    const { getByText, queryByText } = await renderPanel({
      history: [
        summaryEvent(9, 'recut', {
          moved: 'end',
          lengthBefore: 1240,
          lengthAfter: 1480,
          reason: reason({ count: 11, of: 15 }),
        }),
      ],
    });
    expect(getByText('sectionHistory.headline_longer_end:1.2 km,1.5 km')).toBeTruthy();
    expect(
      getByText('sectionHistory.reason_traffic_cliff_end:11,15,sectionHistory.pairUnnamed')
    ).toBeTruthy();
    expect(queryByText(/boundaries|forkAround|prEra|cut_/)).toBeNull();
  });

  it('words a shortened start and a change at both ends', async () => {
    const { getByText } = await renderPanel({
      history: [
        summaryEvent(10, 'recut', {
          moved: 'start',
          lengthBefore: 2000,
          lengthAfter: 1500,
          reason: reason({ kind: 'usage_change', count: 9, of: 12 }),
        }),
        summaryEvent(11, 'recut', { moved: 'both', lengthBefore: 1000, lengthAfter: 1300 }),
      ],
    });
    expect(getByText('sectionHistory.headline_shorter_start:2.0 km,1.5 km')).toBeTruthy();
    expect(
      getByText('sectionHistory.reason_usage_change_start:9,12,sectionHistory.pairUnnamed')
    ).toBeTruthy();
    expect(getByText('sectionHistory.headline_longer_both:1.0 km,1.3 km')).toBeTruthy();
  });

  it('words a split by where it was cut and, for a fork, where the rides turn', async () => {
    const { getByText } = await renderPanel({
      history: [
        summaryEvent(14, 'split', {
          moved: 'split',
          atMetres: 1200,
          reason: reason({
            kind: 'fork',
            count: 8,
            of: 14,
            neighbour: { id: 'y', name: 'Col Y', available: true },
          }),
        }),
        summaryEvent(15, 'split', { moved: 'split', atMetres: 900 }),
      ],
    });
    expect(getByText('sectionHistory.headline_split_fork:1.2 km,8,14,Col Y')).toBeTruthy();
    expect(getByText('sectionHistory.headline_split_at:900 m')).toBeTruthy();
  });

  it('draws the units the athlete reads', async () => {
    mockMetric = false;
    try {
      const { getByText } = await renderPanel({
        history: [
          summaryEvent(21, 'recut', {
            moved: 'end',
            lengthBefore: 1000,
            lengthAfter: 1100,
            reason: reason({ kind: 'seam_clip', metres: 120 }),
          }),
        ],
      });
      expect(getByText(/reason_seam_clip_end:394 ft/)).toBeTruthy();
    } finally {
      mockMetric = true;
    }
  });

  it('counts a new section by the activities the engine says follow it', async () => {
    const { getByText } = await renderPanel({
      history: [
        {
          id: 25,
          at: '2026-10-12 00:00:00',
          kind: 'formed',
          details: details({ around: ['r1'], memberCount: 14 }),
          geometryVersion: 1,
        },
      ],
    });
    expect(getByText('sectionHistory.headline_formed:14')).toBeTruthy();
  });

  it('dates each stored version and states its length', async () => {
    const { getByTestId } = await renderPanel({
      versions: [
        {
          version: 2,
          createdAt: '2026-09-12 06:00:00',
          milestone: false,
          pinned: false,
          lengthMetres: 1480,
          eventKind: 'recut',
        },
        { version: 1, createdAt: '2026-08-01 06:00:00', milestone: true, pinned: false },
      ],
    });
    const facts = getByTestId('section-version-2-facts');
    expect(facts).toHaveTextContent(/12 Sept? 2026/);
    expect(facts).toHaveTextContent(/1\.5 km/);
    expect(facts).toHaveTextContent(/sectionHistory\.kind_recut/);
    expect(getByTestId('section-version-1-facts')).toHaveTextContent(/1 Aug 2026/);
  });

  it('shows a moved line before and after, the one line left, or nothing', async () => {
    const onShowPair = jest.fn();
    const { getByTestId, getByText, queryByTestId, props } = await renderPanel({
      onShowPair,
      history: [
        summaryEvent(31, 'recut', {
          moved: 'side',
          offsetMetres: 28,
          passesNewLine: 12,
          passesOldLine: 8,
          versionBefore: 3,
          versionAfter: 4,
        }),
        summaryEvent(32, 'recut', {
          moved: 'end',
          lengthBefore: 900,
          lengthAfter: 1000,
          versionAfter: 2,
        }),
        summaryEvent(33, 'recut', { moved: 'end', lengthBefore: 900, lengthAfter: 1000 }),
      ],
    });
    expect(getByText('sectionHistory.headline_side:28 m')).toBeTruthy();
    expect(getByText('sectionHistory.passesNewLine:12,20')).toBeTruthy();
    await fireEvent.press(getByTestId('section-history-pair-31'));
    expect(onShowPair).toHaveBeenCalledWith(3, 4);
    await fireEvent.press(getByTestId('section-history-line-32'));
    expect(props.onShowVersion).toHaveBeenCalledWith(2);
    expect(queryByTestId('section-history-pair-33')).toBeNull();
    expect(queryByTestId('section-history-line-33')).toBeNull();
  });

  it('expands the rides past three in place when the count is pressed', async () => {
    const { getByTestId, queryByTestId } = await renderPanel({
      history: [
        {
          id: 24,
          at: '2026-10-12 00:00:00',
          kind: 'recut',
          details: details({ around: ['r1', 'r2', 'r3', 'r4', 'r5'] }),
          geometryVersion: 2,
        },
      ],
    });
    await fireEvent.press(getByTestId('section-history-around-24-more'));
    expect(getByTestId('section-history-around-24-r4')).toBeTruthy();
    expect(getByTestId('section-history-around-24-r5')).toBeTruthy();
    expect(queryByTestId('section-history-around-24-more')).toBeNull();
  });
});
