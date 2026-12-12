/**
 * Scenario: notices and empty states drawn with their own frame, text and height beside the
 * shared ones, so one kind of message looks several ways across the app.
 *
 * Expected behaviour: a notice renders the shared inline notice, an empty state renders the
 * shared empty state with a translated title, and a chart with nothing to plot renders the
 * empty state's chart form at the inline height, or at the full height where the chart is the
 * tab's only content.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import { RangeCoverage } from 'veloqrs';

import { SectionStreamsNotice } from '@/features/routes/components/section/SectionStreamsNotice';
import { DebugWarningBanner } from '@/shared/ui/debug/DebugWarningBanner';
import { SyncDebugSection } from '@/features/routes/components/SyncDebugSection';
import { DecouplingChart } from '@/features/stats/components/DecouplingChart';
import { CurveEmptyState } from '@/features/stats/components/CurveEmptyState';
import { EmptyState } from '@/shared/ui/EmptyState';
import { InlineNotice } from '@/shared/ui/InlineNotice';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/i18n', () => ({
  i18n: { t: (key: string) => key },
  getCurrentLanguage: () => 'en-GB',
}));
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    getActivityIds: () => [],
    getStats: () => undefined,
    subscribe: () => () => {},
  }),
}));
jest.mock('@/shared/native/useSyncStatus', () => ({
  useTrackStage: () => null,
  useLastSyncSuccessAt: () => null,
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

describe('notices', () => {
  it('draws the partial lap times line as the shared inline notice', async () => {
    const view = await render(<SectionStreamsNotice outstanding={3} onRetry={jest.fn()} />);

    const notice = view.UNSAFE_getByType(InlineNotice);
    expect(notice.props.title).toBe('sections.effortsNotDownloaded');
    expect(view.getByTestId('section-streams-partial')).toBeTruthy();
  });

  it('draws each debug warning as the shared inline notice in its tone', async () => {
    const view = await render(
      <DebugWarningBanner
        warnings={[
          { level: 'warn', message: 'stream gap at 12 km' },
          { level: 'error', message: 'no distance stream' },
        ]}
      />
    );

    const notices = view.UNSAFE_getAllByType(InlineNotice);
    expect(notices.map((n) => [n.props.tone, n.props.title])).toEqual([
      ['warning', 'stream gap at 12 km'],
      ['error', 'no distance stream'],
    ]);
  });
});

describe('empty states', () => {
  it('says the engine is not open with the shared empty state and a translated line', async () => {
    const view = await render(<SyncDebugSection />);

    const titles = view.UNSAFE_getAllByType(EmptyState).map((e) => e.props.title);
    expect(titles).toContain('engine.failure.notOpen');
    expect(view.queryByText('Engine not initialised')).toBeNull();
  });
});

describe('chart empty states', () => {
  it.each([RangeCoverage.Loaded, RangeCoverage.NotFetched])(
    'renders a chart with nothing to plot as the chart form (coverage %s)',
    async (coverage) => {
      const view = await render(<DecouplingChart source={null} coverage={coverage} />);

      const empty = view.UNSAFE_getByType(EmptyState);
      expect(empty.props.variant).toBe('chart');
    }
  );

  it('holds an inline chart empty at the inline height by default', async () => {
    const view = await render(<EmptyState variant="chart" title="Nothing in range" testID="e" />);

    expect(StyleSheet.flatten(view.getByTestId('e').props.style)).toEqual(
      expect.objectContaining({ minHeight: 72 })
    );
  });

  it('holds a full chart empty at the full height', async () => {
    const view = await render(
      <EmptyState variant="chart" fill="full" title="Nothing in range" testID="e" />
    );

    expect(StyleSheet.flatten(view.getByTestId('e').props.style)).toEqual(
      expect.objectContaining({ minHeight: 160 })
    );
  });

  it('holds a curve with no points at the full height', async () => {
    const view = await render(
      <CurveEmptyState
        coverage={RangeCoverage.Loaded}
        bodyStatus="idle"
        onRetry={jest.fn()}
        testIDPrefix="power-curve"
        emptyTitle="No curve"
      />
    );

    expect(StyleSheet.flatten(view.getByTestId('empty-state').props.style)).toEqual(
      expect.objectContaining({ minHeight: 160 })
    );
  });
});
