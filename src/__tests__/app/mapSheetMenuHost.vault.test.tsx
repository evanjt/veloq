/**
 * Scenario: a select button inside a map sheet or a sheet route is pressed.
 *
 * Expected behaviour: on iOS the list is drawn inside the sheet, because an iOS form sheet is a
 * modal over the root portal host and a popup measured against the sheet and drawn in the root
 * lands under the modal or far from its button. Android draws its sheet in the stack's own view
 * tree and keeps the root host.
 */
import React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Slot } from 'expo-router';
import { PaperProvider } from 'react-native-paper';

import { MapSheetHostSheet } from '@/shared/app/MapSheetHost';
import { SelectButton } from '@/shared/ui/SelectButton';
import { sheetScreenLayout } from '@/shared/ui/SheetFrame';

jest.unmock('expo-router');
jest.unmock('expo-router/react-navigation');
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));

const originalOS = Platform.OS;

function Orchard() {
  return (
    <SelectButton
      value="pear"
      options={[
        { value: 'pear', label: 'Pear' },
        { value: 'plum', label: 'Plum' },
      ]}
      onChange={() => undefined}
      accessibilityLabel="Fruit"
      testID="fruit"
    />
  );
}

async function renderMapSheet() {
  return renderRouter(
    {
      _layout: () => (
        <PaperProvider>
          <Slot />
        </PaperProvider>
      ),
      index: () => (
        <MapSheetHostSheet>
          <Orchard />
        </MapSheetHostSheet>
      ),
    },
    { initialUrl: '/' }
  );
}

afterEach(() => {
  Platform.OS = originalOS;
});

describe('a select button opened inside a sheet', () => {
  it('draws its list inside the map sheet on iOS', async () => {
    Platform.OS = 'ios';
    const screen = await renderMapSheet();
    fireEvent.press(screen.getByTestId('fruit'));

    await screen.findByTestId('context-menu-surface', {}, { timeout: 3000 });
    expect(
      within(screen.getByTestId('map-sheet')).queryByTestId('context-menu-surface')
    ).not.toBeNull();
  });

  it('keeps the root host for the map sheet on Android', async () => {
    Platform.OS = 'android';
    const screen = await renderMapSheet();
    fireEvent.press(screen.getByTestId('fruit'));

    await screen.findByTestId('context-menu-surface', {}, { timeout: 3000 });
    expect(
      within(screen.getByTestId('map-sheet')).queryByTestId('context-menu-surface')
    ).toBeNull();
  });

  it('draws its list inside the frame of a sheet route on iOS', async () => {
    Platform.OS = 'ios';
    const screen = render(
      <PaperProvider>
        {sheetScreenLayout({
          route: { name: 'sheets/activity-type' },
          children: <Orchard />,
        })}
      </PaperProvider>
    );
    fireEvent.press(screen.getByTestId('fruit'));

    await screen.findByTestId('context-menu-surface', {}, { timeout: 3000 });
    expect(
      within(screen.getByTestId('sheet-frame')).queryByTestId('context-menu-surface')
    ).not.toBeNull();
  });
});
