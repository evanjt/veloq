/**
 * Scenario: the section page held a row under the map for Edit bounds alone, with delete or
 * remove and rematch as bare icons beside it.
 * Expected behaviour: the header's overflow menu holds Show on map first when there is a handler,
 * then Edit bounds when the section has a line, then rematch, then delete or remove, the
 * destructive row last and in the error text.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';

import { SectionOverflowMenu } from '@/features/routes/components/section/SectionOverflowMenu';
import { colors } from '@/theme';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false }),
}));

describe('SectionOverflowMenu', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  async function openMenu(over: Partial<React.ComponentProps<typeof SectionOverflowMenu>> = {}) {
    const handlers = {
      onDelete: jest.fn(),
      onToggleDisable: jest.fn(),
      onRematch: jest.fn(),
    };
    await render(
      <PaperProvider>
        <SectionOverflowMenu
          sectionType="auto"
          isSectionDisabled={false}
          isRematching={false}
          isRematchHeld={false}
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

  it('removes an auto section from the menu', async () => {
    const handlers = await openMenu();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'sections.removeSection' }));
    expect(handlers.onToggleDisable).toHaveBeenCalledTimes(1);
    expect(handlers.onDelete).not.toHaveBeenCalled();
  });

  it('deletes a custom section from the menu', async () => {
    const handlers = await openMenu({ sectionType: 'custom' });
    expect(rows()).toEqual(['sections.rematchActivities', 'sections.deleteSection']);
    await fireEvent.press(screen.getByRole('menuitem', { name: 'sections.deleteSection' }));
    expect(handlers.onDelete).toHaveBeenCalledTimes(1);
    expect(handlers.onToggleDisable).not.toHaveBeenCalled();
  });

  it('lists Keep this section after Edit bounds when one is on offer, and presses to accept', async () => {
    const onKeep = jest.fn();
    await openMenu({ onEditBounds: jest.fn(), onKeep });
    const labels = rows();
    expect(labels.indexOf('sections.keepSection')).toBe(labels.indexOf('sections.editBounds') + 1);
    await fireEvent.press(screen.getByRole('menuitem', { name: 'sections.keepSection' }));
    expect(onKeep).toHaveBeenCalledTimes(1);
  });

  it('lists no keep entry for a kept or pinned section', async () => {
    await openMenu({ onEditBounds: jest.fn() });
    expect(rows()).not.toContain('sections.keepSection');
  });
});
