/**
 * Scenario: an athlete wants to arrange a screen they are not on, such as the fitness tab, without
 * first finding a page that opens its editor.
 *
 * Expected behaviour: the Settings row lists exactly the screens the engine's layout registry
 * holds. Picking one opens the layout editor with that screen's blocks as the engine reads them
 * and the labels the app names them by, so there is one editor and no second copy of the blocks.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { settings } from 'veloqrs';

import { EditScreensRow } from '@/features/settings/components/EditScreensRow';
import { openLayoutSheet } from '@/shared/app/layoutSheet';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('@/shared/app/layoutSheet', () => ({ openLayoutSheet: jest.fn() }));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const mockSettings = settings as unknown as {
  layoutScreens: jest.Mock;
  screenLayout: jest.Mock;
};
const mockOpenLayoutSheet = openLayoutSheet as jest.MockedFunction<typeof openLayoutSheet>;

function renderRow() {
  return render(
    <PaperProvider>
      <EditScreensRow />
    </PaperProvider>
  );
}

describe('EditScreensRow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOpenLayoutSheet.mockResolvedValue(false);
  });

  it('lists exactly the screens the engine registry holds', async () => {
    mockSettings.layoutScreens.mockReturnValue(['section', 'fitness']);
    renderRow();

    fireEvent.press(screen.getByTestId('settings-nav-edit-screens'));

    expect(await screen.findByText('layout.screenTitle.section')).toBeTruthy();
    expect(screen.getByText('layout.screenTitle.fitness')).toBeTruthy();
    expect(screen.queryByText('layout.screenTitle.route')).toBeNull();
    expect(screen.queryByText('layout.screenTitle.feed_card')).toBeNull();
  });

  it('opens the editor with the blocks the engine returns for the picked screen', async () => {
    const blocks = [
      { id: 'chart', shown: true, anchor: true },
      { id: 'week', shown: false, anchor: false },
    ];
    mockSettings.layoutScreens.mockReturnValue(['fitness']);
    mockSettings.screenLayout.mockReturnValue(blocks);
    renderRow();

    fireEvent.press(screen.getByTestId('settings-nav-edit-screens'));
    fireEvent.press(await screen.findByText('layout.screenTitle.fitness'));

    expect(mockSettings.screenLayout).toHaveBeenCalledWith('fitness');
    await waitFor(() =>
      expect(mockOpenLayoutSheet).toHaveBeenCalledWith({
        screen: 'fitness',
        title: 'layout.editTitle',
        blocks,
        labels: expect.objectContaining({
          chart: 'fitnessScreen.fitnessAndFatigue',
          week: 'stats.thisWeek',
        }),
        reorder: true,
      })
    );
  });

  it('opens the Insights editor with switches alone, since the engine orders its cards', async () => {
    mockSettings.layoutScreens.mockReturnValue(['insights']);
    mockSettings.screenLayout.mockReturnValue([{ id: 'section_pr', shown: true, anchor: false }]);
    renderRow();

    fireEvent.press(screen.getByTestId('settings-nav-edit-screens'));
    fireEvent.press(await screen.findByText('insights.title'));

    await waitFor(() =>
      expect(mockOpenLayoutSheet).toHaveBeenCalledWith(
        expect.objectContaining({ screen: 'insights', reorder: false })
      )
    );
  });
});
