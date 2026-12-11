/**
 * Scenario: the release notes opened from Settings in demo mode, walked to the last page.
 *
 * Expected behaviour: the last page shows its title and its picture, never an empty page, and
 * the pager sits in a slide area of no set height, so it takes the height of its pages rather
 * than sharing out a height that is not there, which drew every page at zero height.
 */
import { StyleSheet } from 'react-native';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { WhatsNewModal } from '@/features/settings/components/whatsNew/WhatsNewModal';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { useAuthStore } from '@/shared/app/AuthStore';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('@/features/settings/hooks/useGarminOffer', () => ({ useUsesGarmin: () => true }));
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
  removeSetting: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@shopify/react-native-skia', () => {
  const { View } = require('react-native');
  const Nothing = () => null;
  return {
    Skia: { Path: { MakeFromSVGString: () => ({}) } },
    Canvas: View,
    RoundedRect: Nothing,
    Rect: Nothing,
    Path: Nothing,
    Circle: Nothing,
    Line: Nothing,
    DashPathEffect: Nothing,
    vec: (x: number, y: number) => ({ x, y }),
  };
});

it('shows the last release-notes page with its title and picture', () => {
  useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
  useAuthStore.setState({ isAuthenticated: true, isDemoMode: true });
  useWhatsNewStore.getState().startTour('whatsNew');
  render(
    <MapPreferencesProvider>
      <WhatsNewModal />
    </MapPreferencesProvider>
  );
  while (screen.queryByTestId('whats-new-done') === null) {
    fireEvent.press(screen.getByTestId('whats-new-next'));
  }
  expect(screen.getByTestId('whats-new-done')).toBeTruthy();
  expect(screen.getByText('whatsNew.v040.changesTitle')).toBeTruthy();
  expect(screen.getByTestId('tour-changes-picture')).toBeTruthy();
});

it('sizes the pager to its pages, since the slide area has no height of its own', () => {
  useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
  useAuthStore.setState({ isAuthenticated: true, isDemoMode: true });
  useWhatsNewStore.getState().startTour('whatsNew');
  render(
    <MapPreferencesProvider>
      <WhatsNewModal />
    </MapPreferencesProvider>
  );
  const flexOf = (node: { props: { style?: unknown } }) =>
    (StyleSheet.flatten(node.props.style as never) as { flex?: number } | undefined)?.flex ?? 0;
  let row = screen.getByTestId('tab-page-0').parent;
  while (
    row &&
    (StyleSheet.flatten(row.props.style) as { flexDirection?: string } | undefined)
      ?.flexDirection !== 'row'
  ) {
    row = row.parent;
  }
  expect(row).not.toBeNull();
  expect(flexOf(screen.getByTestId('swipeable-tabs'))).toBe(0);
  expect(flexOf(row!)).toBe(0);
});
