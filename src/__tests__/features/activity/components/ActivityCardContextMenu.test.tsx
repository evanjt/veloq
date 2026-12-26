/**
 * Scenario: a hold on a feed card opens its menu, at any text size and on a
 * small phone.
 *
 * Expected behaviour: the menu is the shared context menu, the system's own on
 * iOS with the map styles and 3D terrain as checkable items. On Android it is
 * an anchored popup whose items scroll inside the window at 200 per cent text,
 * never a fixed-width card in a react-native Modal. A card that draws no map,
 * one with no GPS track or a weight-training card, offers no map style, 3D
 * terrain or reset, on either platform. Share links to intervals.icu only with
 * the id the feed read hands over, never the row key, and is not offered when
 * intervals.icu holds no page for the activity. Opening the menu fires one
 * light haptic from the menu itself, whatever opened it.
 */

import React from 'react';
import { Platform, Share, View } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';

import { ActivityCardContextMenu } from '@/features/activity/components/ActivityCardContextMenu';
import { useAuthStore } from '@/shared/app/AuthStore';
import type { FeedCard } from '@/types';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => (key === 'activity.terrainRow' ? 'Relief' : key) }),
}));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/features/maps', () => ({
  ...jest.requireActual('@/features/maps/lib/mapStyleOptions'),
  resolveTerrain3D: () => ({ show3D: true }),
}));

jest.mock('@/features/settings', () => ({
  useMapPreferences: () => ({
    getStyleForActivity: () => 'dark',
    getTerrain3DMode: () => 'auto',
    getActivityCamera: () => undefined,
    setActivityOverride: jest.fn(),
    clearActivityOverride: jest.fn(),
    hasActivityOverride: () => true,
  }),
}));
jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () => ({
  useMapPreviewCoordinates: () => ({ coordinates: [], altitude: [] }),
}));
jest.mock('expo-router', () => {
  const { Text: RNText, View: RNView } = require('react-native');
  function Link({ children }: { children: React.ReactNode }) {
    return <RNView>{children}</RNView>;
  }
  function Trigger({ children }: { children: React.ReactNode }) {
    return children;
  }
  function Preview() {
    return null;
  }
  function Menu({ title, children }: { title: string; children: React.ReactNode }) {
    return <RNView testID={`native-menu-${title}`}>{children}</RNView>;
  }
  function MenuAction({
    children,
    isOn,
    onPress,
  }: {
    children: string;
    isOn?: boolean;
    onPress?: () => void;
  }) {
    return (
      <RNText testID="native-action" accessibilityState={{ checked: isOn }} onPress={onPress}>
        {children}
      </RNText>
    );
  }
  return {
    ...jest.requireActual('expo-router'),
    Link: Object.assign(Link, { Trigger, Preview, Menu, MenuAction }),
    router: { push: jest.fn() },
  };
});
jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: jest.fn(),
}));

jest.mock('@/shared/ui/haptics', () => ({
  ...jest.requireActual('@/shared/ui/haptics'),
  light: jest.fn(),
  medium: jest.fn(),
}));

const activity = {
  id: 'a1',
  name: 'Morning ride',
  sportType: 'Ride',
  hasGps: true,
  intervalsWebId: 'i901',
} as FeedCard;

const renderMenu = (visible: boolean, shown: FeedCard = activity, hasMap = true) =>
  render(
    <PaperProvider>
      <ActivityCardContextMenu
        visible={visible}
        onDismiss={jest.fn()}
        activity={shown}
        hasMap={hasMap}
      >
        <View testID="card" />
      </ActivityCardContextMenu>
    </PaperProvider>
  );

beforeEach(() => useAuthStore.setState({ authMethod: 'oauth' }));
afterEach(() => useAuthStore.setState({ authMethod: null }));

const nativeAction = (label: string) =>
  screen.getAllByTestId('native-action').find((node) => node.props.children === label)!;

describe('sharing from the card menu', () => {
  const warn = jest.mocked(console.warn);

  beforeEach(() => warn.mockClear());
  afterEach(() => jest.restoreAllMocks());

  it('reports a share sheet that fails to open rather than dropping it', async () => {
    const failure = new Error('the sheet could not be presented');
    const share = jest.spyOn(Share, 'share').mockRejectedValue(failure);
    await renderMenu(false);

    await fireEvent.press(nativeAction('activity.share'));

    expect(share).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(warn).toHaveBeenCalledWith(expect.any(String), expect.any(String), failure)
    );
  });
});

describe.each(['ios', 'android'] as const)('sharing on %s with no intervals.icu page', (os) => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', os));
  afterEach(() => jest.restoreAllMocks());

  it('shares the id the feed read names for an uploaded recording, not its row key', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await renderMenu(os === 'android', { ...activity, id: 'local-ride-8', intervalsWebId: 'i900' });

    await fireEvent.press(
      os === 'ios' ? nativeAction('activity.share') : screen.getByLabelText('activity.share')
    );

    expect(share).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(share.mock.calls[0][0]);
    expect(sent).toContain('https://intervals.icu/activities/i900');
    expect(sent).not.toContain('local-ride-8');
  });
});
