/**
 * Scenario: the activity's header menu holds the edit sheet and what the charts tab used to scatter
 * as buttons: the export sheet, Create section, the heatmap choice and the link to intervals.icu.
 *
 * Expected behaviour: each row appears only when the activity can use it, names the next action
 * the press takes, and hands the press on. An activity with no track offers no heatmap row and no
 * Create section.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';

import { ActivityOverflowMenu } from '@/features/activity/components/ActivityOverflowMenu';
import { colors } from '@/theme';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false }),
}));

describe('ActivityOverflowMenu', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  async function openMenu(over: Partial<React.ComponentProps<typeof ActivityOverflowMenu>> = {}) {
    const handlers = {
      onEdit: jest.fn(),
      onExport: jest.fn(),
      onCreateSection: jest.fn(),
      onToggleHeatmapHidden: jest.fn(),
      onOpenOnIntervals: jest.fn(),
    };
    await render(
      <PaperProvider>
        <ActivityOverflowMenu
          hasTrack
          canExport
          heatmapHidden={false}
          tint={colors.textPrimary}
          {...handlers}
          {...over}
        />
      </PaperProvider>
    );
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await fireEvent.press(screen.getByRole('button', { name: 'activity.moreActions' }));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    return handlers;
  }

  function rows() {
    return screen.getAllByRole('menuitem').map((row) => row.props.accessibilityLabel as string);
  }

  it('holds edit, export, create section, the heatmap choice and the intervals.icu link, in that order', async () => {
    const handlers = await openMenu();
    expect(rows()).toEqual([
      'activityDetail.edit.menu',
      'export.title',
      'routes.createSection',
      'activityDetail.hideFromHeatmap',
      'activity.viewInIntervalsICU',
    ]);

    await fireEvent.press(screen.getByRole('menuitem', { name: 'export.title' }));
    expect(handlers.onExport).toHaveBeenCalledTimes(1);
  });

  it('hands Edit on', async () => {
    const handlers = await openMenu();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'activityDetail.edit.menu' }));
    expect(handlers.onEdit).toHaveBeenCalledTimes(1);
  });

  it('draws no Edit row before the edit can be read', async () => {
    await openMenu({ onEdit: undefined });
    expect(rows()).not.toContain('activityDetail.edit.menu');
  });

  it('hands Create section on', async () => {
    const handlers = await openMenu();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'routes.createSection' }));
    expect(handlers.onCreateSection).toHaveBeenCalledTimes(1);
  });

  it('names the heatmap action the next press takes', async () => {
    const handlers = await openMenu({ heatmapHidden: true });
    expect(rows()).toContain('activityDetail.showOnHeatmap');
    expect(rows()).not.toContain('activityDetail.hideFromHeatmap');

    await fireEvent.press(screen.getByRole('menuitem', { name: 'activityDetail.showOnHeatmap' }));
    expect(handlers.onToggleHeatmapHidden).toHaveBeenCalledTimes(1);
  });

  it('opens the activity on intervals.icu', async () => {
    const handlers = await openMenu();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'activity.viewInIntervalsICU' }));
    expect(handlers.onOpenOnIntervals).toHaveBeenCalledTimes(1);
  });

  it('offers no heatmap row and no Create section without a track, and still offers Edit', async () => {
    await openMenu({ hasTrack: false });
    expect(rows()).toEqual([
      'activityDetail.edit.menu',
      'export.title',
      'activity.viewInIntervalsICU',
    ]);
  });

  it('leaves the export row out when nothing can be exported', async () => {
    await openMenu({ canExport: false, hasTrack: false });
    expect(rows()).toEqual(['activityDetail.edit.menu', 'activity.viewInIntervalsICU']);
  });

  it('leaves the intervals.icu row out when there is no page to open', async () => {
    await openMenu({ onOpenOnIntervals: undefined });
    expect(rows()).not.toContain('activity.viewInIntervalsICU');
  });

  it('leaves Create section out while the section tool already runs', async () => {
    await openMenu({ onCreateSection: undefined });
    expect(rows()).not.toContain('routes.createSection');
  });
});
