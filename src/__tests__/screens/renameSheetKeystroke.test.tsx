/**
 * Scenario: the rename field sat inline in the card, its buttons could not be
 * pressed on a phone, and its text lived in the screen root so each keystroke
 * re-rendered the whole screen.
 *
 * Expected behaviour: the name opens a rename sheet with Cancel and Done and
 * one field. The text is typed in the sheet, so the screen root does not
 * render again until the name is saved, and the save hands the typed name to
 * the actions hook.
 */

import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import RenameSheet from '@/app/sheets/rename';

import { SectionHeader } from '@/features/routes/components/section/SectionHeader';
import { useSectionActions } from '@/features/routes/hooks/useSectionActions';
import { SectionRenameError } from '@/features/routes/lib/sectionRenameFailure';
import type { FrequentSection } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));
jest.mock('@/features/routes/hooks/useSectionRescan', () => ({
  useSectionRescan: () => ({ rescan: jest.fn(), isScanning: false }),
}));
jest.mock('@/features/routes/components/SectionMapView', () => ({
  SectionMapView: () => null,
}));
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => true,
}));

const mockRenameSection = jest.fn<Promise<void>, [string, string]>();
jest.mock('@/features/routes/hooks/useCustomSections', () => ({
  useSectionCommands: () => ({ removeSection: jest.fn(), renameSection: mockRenameSection }),
}));

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: { request?: string } = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    canGoBack: () => true,
    back: () => mockBack(),
  },
  useLocalSearchParams: () => mockParams,
}));

const section: FrequentSection = {
  id: 's1',
  sectionType: 'custom',
  sportTypes: ['Ride'],
  name: 'Old climb',
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};
const noExclusions: string[] = [];

const rootRendered = jest.fn();

function Root({ currentSection = section }: { currentSection?: FrequentSection }) {
  rootRendered();
  const actions = useSectionActions({
    id: currentSection.id,
    isCustomId: true,
    section: currentSection,
    isSectionDisabled: false,
    onSectionRefresh: jest.fn(),
    sectionRefreshKey: 0,
    preComputedExcludedActivityIds: noExclusions,
  });
  return (
    <SectionHeader
      section={currentSection}
      activityColor="#000000"
      iconName="bike"
      customName={actions.customName}
      onSaveName={actions.handleSaveName}
    />
  );
}

describe('renaming a section', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRenameSection.mockResolvedValue(undefined);
  });

  /** Presses the name on the card and renders the sheet it opened. */
  async function openSheet(currentSection = section) {
    const tree = await render(<Root currentSection={currentSection} />);
    await fireEvent.press(screen.getByTestId('section-rename-button'));
    expect(mockPush.mock.calls.at(-1)?.[0].pathname).toBe('sheets/rename');
    mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
    const sheet = await render(<RenameSheet />);
    return { tree, sheet };
  }

  it('opens the rename sheet with Cancel, Done and the field on the name', async () => {
    await openSheet();

    expect(screen.getByTestId('rename-input').props.value).toBe('Old climb');
    expect(screen.getByTestId('rename-cancel')).toBeTruthy();
    expect(screen.getByTestId('rename-save')).toBeTruthy();
    expect(screen.queryByTestId('section-rename-input')).toBeNull();
    expect(screen.getByLabelText('sections.sectionNamePlaceholder')).toBe(
      screen.getByTestId('rename-input')
    );
    expect(screen.getByTestId('rename-input').props.maxLength).toBe(255);
  });

  it('does not render the screen root on a keystroke', async () => {
    await openSheet();
    const before = rootRendered.mock.calls.length;

    for (const text of ['N', 'Ne', 'New', 'New l', 'New lo', 'New loop']) {
      await fireEvent.changeText(screen.getByTestId('rename-input'), text);
    }

    expect(screen.getByTestId('rename-input').props.value).toBe('New loop');
    expect(rootRendered).toHaveBeenCalledTimes(before);
  });

  it('holds Done while the text is empty or as it opened', async () => {
    await openSheet();
    const disabled = () => screen.getByTestId('rename-save').props.accessibilityState.disabled;

    expect(disabled()).toBe(true);
    await fireEvent.changeText(screen.getByTestId('rename-input'), '   ');
    expect(disabled()).toBe(true);
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'New loop');
    expect(disabled()).toBe(false);
  });

  it('saves the trimmed typed name, closes the sheet and shows the new name', async () => {
    const { tree } = await openSheet();
    await fireEvent.changeText(screen.getByTestId('rename-input'), '  New loop  ');

    await act(async () => {
      await fireEvent.press(screen.getByTestId('rename-save'));
    });

    expect(mockRenameSection).toHaveBeenCalledWith('s1', 'New loop');
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(tree.getByText('New loop')).toBeTruthy();
  });

  it('keeps the sheet open with the typed name and the reason when the name is taken', async () => {
    mockRenameSection.mockRejectedValueOnce(new SectionRenameError('taken', 'nameTaken'));
    await openSheet();
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'Taken climb');

    await act(async () => {
      await fireEvent.press(screen.getByTestId('rename-save'));
    });

    expect(screen.getByTestId('rename-input').props.value).toBe('Taken climb');
    expect(screen.getByTestId('rename-input-error')).toHaveTextContent('sections.nameTaken');
    expect(mockBack).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByTestId('rename-input'), 'Free climb');
    expect(screen.queryByTestId('rename-input-error')).toBeNull();
  });

  it('keeps the sheet open with the typed name when the write fails', async () => {
    mockRenameSection.mockRejectedValueOnce(new Error('Storage unavailable'));
    await openSheet();
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'New loop');

    await act(async () => {
      await fireEvent.press(screen.getByTestId('rename-save'));
    });

    expect(screen.getByTestId('rename-input').props.value).toBe('New loop');
    expect(mockBack).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('keeps the old name when cancelled, and the next sheet starts from it', async () => {
    const { tree } = await openSheet();
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'Discarded');
    await fireEvent.press(screen.getByTestId('rename-cancel'));

    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockRenameSection).not.toHaveBeenCalled();
    expect(tree.getByText('Old climb')).toBeTruthy();

    await fireEvent.press(tree.getByTestId('section-rename-button'));
    mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
    const next = await render(<RenameSheet />);
    expect(next.getByTestId('rename-input').props.value).toBe('Old climb');
  });
});
