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
import { Dimensions, Modal, Platform, Share, StyleSheet, View } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';

import { ActivityCardContextMenu } from '@/features/activity/components/ActivityCardContextMenu';
import { ContextMenu } from '@/shared/ui/ContextMenu';
import * as haptics from '@/shared/ui/haptics';
import { useAuthStore } from '@/shared/app/AuthStore';
import type { FeedCard } from '@/types';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => (key === 'activity.terrainRow' ? 'Relief' : key) }),
}));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/features/maps', () => ({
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

const nativeChecked = (label: string) =>
  screen.getAllByTestId('native-action').find((node) => node.props.children === label)?.props
    .accessibilityState.checked;

beforeEach(() => useAuthStore.setState({ authMethod: 'oauth' }));
afterEach(() => useAuthStore.setState({ authMethod: null }));

describe('a Garmin source, which has no intervals.icu pages', () => {
  vaultIt('offers no share row even for an activity that carries a web id', async () => {
    useAuthStore.setState({ authMethod: 'garmin' });
    await renderMenu(false);

    expect(screen.getByTestId('native-menu-activity.mapStyle')).toBeTruthy();
    expect(
      screen
        .getAllByTestId('native-action')
        .find((node) => node.props.children === 'activity.share')
    ).toBeUndefined();
  });
});

describe('the card menu on iOS', () => {
  vaultIt('is the shared context menu around the card, with no react-native Modal', async () => {
    await renderMenu(false);

    expect(screen.UNSAFE_getByType(ContextMenu)).toBeTruthy();
    expect(screen.getByTestId('card')).toBeTruthy();
    expect(screen.UNSAFE_queryByType(Modal)).toBeNull();
  });

  vaultIt(
    'offers the map styles as a checkable submenu and 3D terrain as a checkable item',
    async () => {
      await renderMenu(false);

      expect(screen.getByTestId('native-menu-activity.mapStyle')).toBeTruthy();
      expect(nativeChecked('settings.dark')).toBe(true);
      expect(nativeChecked('settings.light')).toBe(false);
      expect(nativeChecked('settings.satellite')).toBe(false);
      expect(nativeChecked('Relief')).toBe(true);
      expect(nativeChecked('activity.share')).toBeUndefined();
      expect(nativeChecked('activity.resetToDefault')).toBeUndefined();
    }
  );
});

const nativeAction = (label: string) =>
  screen.getAllByTestId('native-action').find((node) => node.props.children === label)!;

describe('sharing from the card menu', () => {
  const warn = jest.mocked(console.warn);

  beforeEach(() => warn.mockClear());
  afterEach(() => jest.restoreAllMocks());

  vaultIt('sends the activity name as the email subject on iOS', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await renderMenu(false);

    await fireEvent.press(nativeAction('activity.share'));

    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0]).toMatchObject({
      message: 'Morning ride',
      url: 'https://intervals.icu/activities/i901',
    });
    expect(share.mock.calls[0][1]).toEqual({ subject: 'Morning ride' });
  });

  vaultIt('keeps the subject on Android, where the title carries it', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await renderMenu(true);

    await fireEvent.press(screen.getByLabelText('activity.share'));

    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0]).toMatchObject({
      message: 'Morning ride\nhttps://intervals.icu/activities/i901',
      title: 'Morning ride',
    });
  });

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

  vaultIt('stays quiet when the athlete closes the sheet without sharing', async () => {
    jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
    await renderMenu(false);

    await fireEvent.press(nativeAction('activity.share'));

    expect(warn).not.toHaveBeenCalled();
  });
});

describe.each(['ios', 'android'] as const)('sharing on %s with no intervals.icu page', (os) => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', os));
  afterEach(() => jest.restoreAllMocks());

  const shareOffered = () =>
    screen.queryAllByText('activity.share').length > 0 ||
    screen.queryByLabelText('activity.share') !== null;

  vaultIt('offers no Share for a recording intervals.icu has not named', async () => {
    const { intervalsWebId: _unnamed, ...recording } = activity;
    await renderMenu(os === 'android', { ...recording, id: 'local-ride-7' });

    expect(shareOffered()).toBe(false);
    expect(screen.getAllByText('activity.viewDetails').length).toBeGreaterThan(0);
  });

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

describe('the card menu on Android', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 2 });
  });

  afterEach(() => jest.restoreAllMocks());

  vaultIt('scrolls its items inside the window on a small phone at 200 per cent text', async () => {
    await renderMenu(true);

    const scroll = screen.getByTestId('context-menu-scroll');
    const { maxHeight } = StyleSheet.flatten(scroll.props.style);
    expect(maxHeight).toBeGreaterThan(0);
    expect(maxHeight).toBeLessThan(568);
    expect(screen.getByLabelText('activity.resetToDefault')).toBeTruthy();
    expect(screen.UNSAFE_queryByType(Modal)).toBeNull();
  });

  vaultIt('is no wider than the window and carries no fixed width', async () => {
    await renderMenu(true);

    const widths = screen
      .UNSAFE_getAllByType(View)
      .map((node) => StyleSheet.flatten(node.props.style)?.width)
      .filter((width) => typeof width === 'number');
    expect(widths).not.toContain(300);
    const surface = StyleSheet.flatten(screen.getByTestId('context-menu-surface').props.style);
    expect(surface.maxWidth).toBeLessThanOrEqual(320);
  });

  vaultIt('marks the map styles and 3D terrain checked by their state', async () => {
    await renderMenu(true);

    // A pressable row reports every state key, unset ones as undefined, so a row is read for the
    // three a screen reader would announce.
    const stateOf = (label: string) => {
      const { checked, selected, disabled } = screen.getByLabelText(label).props
        .accessibilityState as { checked?: boolean; selected?: boolean; disabled?: boolean };
      return { checked, selected: selected ?? false, disabled: disabled ?? false };
    };
    expect(stateOf('settings.dark')).toEqual({ checked: true, selected: false, disabled: false });
    expect(stateOf('settings.light')).toEqual({ checked: false, selected: false, disabled: false });
    expect(stateOf('Relief')).toEqual({ checked: true, selected: false, disabled: false });
  });

  vaultIt('keeps screen-reader focus inside the open menu', async () => {
    await renderMenu(true);

    expect(screen.getByTestId('context-menu-view').props.accessibilityViewIsModal).toBe(true);
  });
});

const noTrack = {
  id: 'a2',
  name: 'Treadmill run',
  sportType: 'Run',
  hasGps: false,
  intervalsWebId: 'i902',
} as FeedCard;

const weights = {
  id: 'a3',
  name: 'Leg day',
  sportType: 'WeightTraining',
  hasGps: false,
  intervalsWebId: 'i903',
} as FeedCard;

describe.each([
  ['ios', 'a card with no GPS track', noTrack],
  ['ios', 'a weight-training card', weights],
  ['android', 'a card with no GPS track', noTrack],
  ['android', 'a weight-training card', weights],
] as const)('the card menu on %s for %s', (os, _name, shown) => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', os));
  afterEach(() => jest.restoreAllMocks());

  vaultIt('offers no map style, 3D terrain or reset, only details and share', async () => {
    await renderMenu(true, shown, false);

    for (const label of [
      'activity.mapStyle',
      'settings.dark',
      'settings.light',
      'settings.satellite',
      'Relief',
      'activity.resetToDefault',
    ]) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.queryByTestId('native-menu-activity.mapStyle')).toBeNull();
    expect(screen.getAllByText('activity.viewDetails').length).toBeGreaterThan(0);
    expect(screen.getAllByText('activity.share').length).toBeGreaterThan(0);
  });
});

describe.each(['ios', 'android'] as const)('opening the card menu on %s', (os) => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', os);
    jest.mocked(haptics.light).mockClear();
    jest.mocked(haptics.medium).mockClear();
  });
  afterEach(() => jest.restoreAllMocks());

  const menu = (visible: boolean) => (
    <PaperProvider>
      <ActivityCardContextMenu visible={visible} onDismiss={jest.fn()} activity={activity} hasMap>
        <View testID="card" />
      </ActivityCardContextMenu>
    </PaperProvider>
  );

  vaultIt('fires one light haptic per open, none while closed, open or closing', async () => {
    const view = await render(menu(false));
    expect(haptics.light).not.toHaveBeenCalled();

    await view.rerender(menu(true));
    expect(haptics.light).toHaveBeenCalledTimes(1);

    await view.rerender(menu(true));
    expect(haptics.light).toHaveBeenCalledTimes(1);

    await view.rerender(menu(false));
    expect(haptics.light).toHaveBeenCalledTimes(1);

    await view.rerender(menu(true));
    expect(haptics.light).toHaveBeenCalledTimes(2);
    expect(haptics.medium).not.toHaveBeenCalled();
  });

  vaultIt('fires once for a menu mounted open', async () => {
    await render(menu(true));

    expect(haptics.light).toHaveBeenCalledTimes(1);
    expect(haptics.medium).not.toHaveBeenCalled();
  });
});
