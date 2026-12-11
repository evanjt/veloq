import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { changeLanguage, initialiseI18n } from '@/i18n';
import { InsightDetailSheet } from '@/features/insights/components/InsightDetailSheet';
import type { Insight } from '@/types';
import type { SectionRankingScores } from '@/features/insights/types';
import { SectionTrendContent } from '@/features/insights/components/content/SectionTrendContent';
import { navigateTo } from '@/shared/app/navigation';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/features/insights/components/content/InsightDetailContent', () => ({
  InsightDetailContent: () => null,
}));

jest.mock('@/features/insights/components/content/SectionPRContent', () => ({
  SectionPRContent: () => null,
}));

jest.mock('@/shared/native/useSectionDetail', () => ({
  useSectionDetail: (id: string | null) => ({
    section: id ? { id, sportTypes: ['Run'], activityPortions: [] } : null,
  }),
}));

jest.mock('@/features/routes/hooks/useSectionPerformances', () => ({
  useSectionPerformances: () => ({
    records: [],
    bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
    isLoading: false,
  }),
}));

const ranking = (extra: Partial<SectionRankingScores> = {}): SectionRankingScores => ({
  relevance: 0.91,
  recency: 0.8,
  improvement: 0.57,
  anomaly: 0.25,
  engagement: 0.3,
  improvementChange: 0.14,
  improvementBasis: 0,
  ...extra,
});

function insight(overrides: Partial<Insight> = {}, scores?: SectionRankingScores): Insight {
  return {
    id: 'i1',
    category: 'section_changed',
    priority: 1,
    title: 'Climb',
    icon: 'history',
    iconTone: 'info',
    timestamp: 0,
    isNew: false,
    meta: { sectionId: 's1', ...(scores ? { ranking: scores } : {}) },
    ...overrides,
  } as Insight;
}

async function sheet(i: Insight) {
  const view = await render(<InsightDetailSheet insight={i} onClose={() => undefined} />);
  const toggle = view.queryByTestId('methodology-toggle');
  if (toggle) await fireEvent.press(toggle);
  return view;
}

const prInsight = {
  id: 'section_pr-hill_run',
  category: 'section_pr',
  priority: 1,
  title: 'New PR on Quarry Hill',
  icon: 'trophy-outline',
  iconTone: 'record',
  timestamp: 0,
  isNew: false,
  navigationTarget: '/section/hill',
} as Insight;

const trendInsight = {
  id: 'section_trend-summary',
  category: 'section_trend',
  priority: 1,
  title: '1 faster, 1 slower',
  icon: 'trending-up',
  iconTone: 'info',
  timestamp: 0,
  isNew: false,
  supportingData: {
    sections: [
      { sectionId: 'hill', sectionName: 'Quarry Hill', bestTime: 300, sportType: 'Run', trend: 1 },
      { sectionId: 'flat', sectionName: 'River Flat', bestTime: 500, sportType: 'Run', trend: -1 },
    ],
  },
} as Insight;

/**
 * Scenario: an insight card was chosen by the engine's ranking. A section trend
 * card listed five percentages among the athlete's own measurements, and a card
 * that carries a ranking but no methodology text, such as a section change, had
 * no explanation at all because the sheet's content gates skipped it.
 *
 * Expected behaviour: the sheet shows one "why this card was chosen" group
 * whenever the insight carries a ranking, whatever its category and whether or
 * not it has other methodology text. The group never shows the composite
 * relevance, shows the change as a signed percentage and the other factors as
 * scores on a 0 to 1 scale, and an insight without a ranking shows no group.
 */

/** The sheet with "How was this calculated?" open, where the group sits. */

describe('the ranking factors group on an insight sheet', () => {
  beforeAll(() => initialiseI18n('en-GB'));
  beforeEach(() => changeLanguage('en-GB'));

  vaultIt('shows on a ranking-only insight with no methodology text', async () => {
    await sheet(insight({}, ranking()));
    expect(screen.getAllByTestId('ranking-factors')).toHaveLength(1);
    expect(screen.getByText('Card ranking')).toBeTruthy();
  });

  vaultIt('shows once on a trend insight that has methodology text', async () => {
    await sheet(
      insight(
        {
          category: 'section_trend',
          methodology: { description: 'Tracks median performance.' },
        },
        ranking()
      )
    );
    expect(screen.getAllByTestId('ranking-factors')).toHaveLength(1);
    expect(screen.getByText('Tracks median performance.')).toBeTruthy();
  });

  vaultIt('shows on a non-trend insight with methodology text', async () => {
    await sheet(
      insight(
        { category: 'section_pr', methodology: { description: 'Compares times.' } },
        ranking()
      )
    );
    expect(screen.getAllByTestId('ranking-factors')).toHaveLength(1);
  });

  vaultIt('shows no group without a ranking', async () => {
    await sheet(insight({ category: 'section_pr', methodology: { description: 'Compares.' } }));
    expect(screen.queryByTestId('ranking-factors')).toBeNull();
  });

  vaultIt('shows nothing at all for a ranking-free insight with no methodology', async () => {
    await sheet(insight());
    expect(screen.queryByTestId('methodology-section')).toBeNull();
  });

  vaultIt('never shows the composite relevance', async () => {
    await sheet(insight({}, ranking()));
    expect(screen.queryByText(/relevance/i)).toBeNull();
    expect(screen.queryByText(/0\.91/)).toBeNull();
  });

  vaultIt('labels the three bounded factors as scores on a 0 to 1 scale', async () => {
    await sheet(insight({}, ranking()));
    expect(screen.getByTestId('ranking-factor-recency')).toHaveTextContent(/0\.80/);
    expect(screen.getByTestId('ranking-factor-anomaly')).toHaveTextContent(/0\.25/);
    expect(screen.getByTestId('ranking-factor-engagement')).toHaveTextContent(/0\.30/);
    expect(screen.getByTestId('ranking-factor-recency')).toHaveTextContent(/0 to 1/);
  });

  it.each([
    [0.14, '+14%'],
    [0, '0%'],
    [-0.14, '-14%'],
    [-1.5, '-150%'],
  ])('shows a change of %p as %s', async (change, text) => {
    await sheet(insight({}, ranking({ improvementChange: change })));
    expect(screen.getByTestId('ranking-factor-value-improvement')).toHaveTextContent(text, {
      exact: true,
    });
    expect(screen.getByTestId('ranking-factor-improvement')).not.toHaveTextContent(/0 to 1/);
  });

  vaultIt('states the comparison basis for each kind of change', async () => {
    await sheet(insight({}, ranking({ improvementBasis: 0 })));
    expect(screen.getByTestId('ranking-factor-improvement')).toHaveTextContent(/previous three/);
  });

  vaultIt('states the first-to-last basis', async () => {
    await sheet(insight({}, ranking({ improvementBasis: 1 })));
    expect(screen.getByTestId('ranking-factor-improvement')).toHaveTextContent(/first/);
  });

  it('says unavailable when the engine compared nothing', async () => {
    const { improvementChange: _c, improvementBasis: _b, ...bare } = ranking();
    await sheet(insight({}, bare));
    const row = screen.getByTestId('ranking-factor-improvement');
    expect(row).toHaveTextContent(/Not enough valid comparison data/);
    expect(row).not.toHaveTextContent('%');
  });

  vaultIt('draws in the athlete language under de-DE', async () => {
    await changeLanguage('de-DE');
    await sheet(insight({}, ranking()));
    const group = screen.getByTestId('ranking-factors');
    expect(group).not.toHaveTextContent(/Why this card/);
    expect(group).not.toHaveTextContent(/Higher scores/);
    expect(screen.getByTestId('ranking-factor-recency')).toHaveTextContent(/0,80/);
  });
});

/**
 * Scenario: a section PR sheet and a section trend sheet hid View in detail on
 * the claim that their content carried its own link to the section. Neither
 * did: the PR content has no link at all, and the trend rows' name became the
 * accordion toggle, so from either sheet the section screen was unreachable.
 *
 * Expected behaviour: the PR sheet's one control to its section, the data link
 * under How was this calculated, opens the section the record was set on, and
 * an expanded trend row opens its own section.
 */

describe('a section insight sheet', () => {
  beforeAll(() => initialiseI18n('en-GB'));
  beforeEach(() => {
    changeLanguage('en-GB');
    jest.mocked(navigateTo).mockClear();
  });

  it('opens the PR section from the data link', async () => {
    await render(<InsightDetailSheet insight={prInsight} onClose={() => undefined} />);

    await fireEvent.press(screen.getByTestId('methodology-toggle'));
    await fireEvent.press(screen.getByTestId('insight-data-link'));

    expect(navigateTo).toHaveBeenCalledWith('/section/hill?origin=insights');
  });

  it('opens the section of the trend row that was expanded', async () => {
    await render(<SectionTrendContent insight={trendInsight} />);
    expect(screen.queryByTestId('section-trend-open-flat')).toBeNull();

    await fireEvent.press(screen.getByTestId('section-trend-toggle-flat'));
    await fireEvent.press(screen.getByTestId('section-trend-open-flat'));

    expect(navigateTo).toHaveBeenCalledTimes(1);
    expect(navigateTo).toHaveBeenCalledWith('/section/flat?origin=insights');
  });

  vaultIt('expands a trend row without leaving the sheet', async () => {
    await render(<SectionTrendContent insight={trendInsight} />);

    await fireEvent.press(screen.getByTestId('section-trend-toggle-hill'));

    expect(navigateTo).not.toHaveBeenCalled();
    expect(screen.getByTestId('section-trend-open-hill')).toBeTruthy();
  });

  vaultIt('exposes one button per trend row, named with what the row draws', () => {
    const insight = {
      ...trendInsight,
      supportingData: {
        sections: [
          {
            sectionId: 'hill',
            sectionName: 'Quarry Hill',
            bestTime: 300,
            sportType: 'Run',
            trend: 1,
            traversalCount: 7,
          },
          { sectionId: 'flat', sectionName: 'River Flat', bestTime: 500, trend: -1 },
          { sectionId: 'weir', sectionName: 'Weir Path', traversalCount: 3, trend: 0 },
        ],
      },
    } as Insight;
    render(<SectionTrendContent insight={insight} />);

    const rows = screen.getAllByRole('button');

    expect(rows.map((row) => row.props.accessibilityLabel)).toEqual([
      'Quarry Hill (Run), 5:00, 7 traversals, improved',
      'River Flat, 8:20, declined',
      'Weir Path, 3 traversals, no change',
    ]);
    expect(rows.map((row) => row.props.testID)).toEqual([
      'section-trend-toggle-hill',
      'section-trend-toggle-flat',
      'section-trend-toggle-weir',
    ]);
    expect(rows.every((row) => row.props.accessibilityState?.expanded === false)).toBe(true);
  });

  vaultIt('draws no trophy chip or record legend on the trend list', () => {
    const insight = {
      ...trendInsight,
      supportingData: {
        sections: [
          {
            sectionId: 'hill',
            sectionName: 'Quarry Hill',
            bestTime: 300,
            sportType: 'Run',
            trend: 1,
            traversalCount: 7,
          },
        ],
      },
    } as Insight;
    render(<SectionTrendContent insight={insight} />);

    expect(screen.UNSAFE_queryAllByProps({ name: 'trophy' })).toHaveLength(0);
    expect(screen.queryByText('Recent record')).toBeNull();
  });

  vaultIt('marks the toggled row as expanded', () => {
    render(<SectionTrendContent insight={trendInsight} />);

    fireEvent.press(screen.getByTestId('section-trend-toggle-hill'));

    expect(screen.getByTestId('section-trend-toggle-hill').props.accessibilityState).toEqual({
      expanded: true,
    });
  });
});
