/**
 * Scenario: the activity type picker is a formSheet route that answers its caller
 * through the sheet request channel.
 *
 * Expected behaviour: a tap resolves the caller with the chosen type and dismisses
 * the sheet, closing it without a tap cancels, and both callers get the same
 * sectioned list, recent sports first, with the current sport always present and
 * the sheet always dismissible by swipe.
 */
import React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import ActivityTypeSheet, { activityTypeSections } from '@/app/sheets/activity-type';
import { rootScreenLayout } from '@/shared/ui/rootScreenLayout';
import { openSheet } from '@/shared/app/sheetRequest';
import { sheetScrollPlacement } from '../__shared__/sheetScrollPlacement';
import { initialiseI18n } from '@/i18n';
import { useRecordingPreferences } from '@/features/recording';
import type { ActivityType } from '@/types';

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: { request?: string } = {};
const mockScreenOptions: Record<string, unknown>[] = [];

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    canGoBack: () => true,
    back: () => mockBack(),
  },
  useLocalSearchParams: () => mockParams,
  Stack: {
    Screen: ({ options }: { options: Record<string, unknown> }) => {
      mockScreenOptions.push(options);
      return null;
    },
  },
}));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

type Input = { selectedType: ActivityType; mode: 'review' | 'recording' };

async function open(input: Input) {
  const result = openSheet('sheets/activity-type', input);
  mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
  await render(
    rootScreenLayout({ route: { name: 'sheets/activity-type' }, children: <ActivityTypeSheet /> })
  );
  return { result };
}

beforeAll(async () => {
  await initialiseI18n();
});
beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockScreenOptions.length = 0;
  useRecordingPreferences.setState({ recentActivityTypes: [] });
});

function selected(testID: string): boolean | undefined {
  return screen.getByTestId(testID).props.accessibilityState?.selected;
}

function rowIds(): string[] {
  return screen.UNSAFE_root.findAll(
    (node) =>
      typeof node.type === 'string' &&
      typeof node.props.testID === 'string' &&
      /^activity-type-(option|recent)-/.test(node.props.testID)
  ).map((node) => node.props.testID as string);
}

describe('activity type sheet', () => {
  it.each(['ios', 'android'] as const)(
    'names its title on %s so a flow can wait on it',
    async (os) => {
      const original = Platform.OS;
      Platform.OS = os;
      try {
        await open({ selectedType: 'Ride', mode: 'review' });
        expect(screen.getByTestId('activity-type-sheet-title')).toBeTruthy();
      } finally {
        Platform.OS = original;
      }
    }
  );

  it('resolves the caller with the tapped type and dismisses', async () => {
    const { result } = await open({ selectedType: 'Ride', mode: 'review' });
    await fireEvent.press(screen.getByTestId('activity-type-option-Run'));
    await expect(result).resolves.toEqual({ kind: 'selected', value: 'Run' });
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('resolves cancelled when it unmounts without a tap', async () => {
    const { result } = await open({ selectedType: 'Ride', mode: 'recording' });
    await screen.unmount();
    await expect(result).resolves.toEqual({ kind: 'cancelled' });
  });

  it('shows the recorded sport selected at review', async () => {
    await open({ selectedType: 'Kayaking', mode: 'review' });
    expect(selected('activity-type-option-Kayaking')).toBe(true);
  });

  it('lists the same rows for both callers', async () => {
    await open({ selectedType: 'Tennis', mode: 'review' });
    const review = rowIds();
    const reviewStyle = screen.getByTestId('activity-type-option-Tennis').props.style;
    await screen.unmount();
    await open({ selectedType: 'Tennis', mode: 'recording' });
    expect(rowIds()).toEqual(review);
    expect(screen.getByTestId('activity-type-option-Tennis').props.style).toEqual(reviewStyle);
    expect(review).toContain('activity-type-option-Snowboard');
  });

  it('lists a current sport that no family holds, under Other', async () => {
    await open({ selectedType: 'Floorball' as ActivityType, mode: 'review' });
    expect(selected('activity-type-option-Floorball')).toBe(true);
    const ids = rowIds();
    expect(ids.indexOf('activity-type-option-Floorball')).toBeGreaterThan(
      ids.indexOf('activity-type-option-Tennis')
    );
  });

  it('files every type under the family the engine names', async () => {
    await open({ selectedType: 'Ride', mode: 'review' });
    for (const family of ['Ride', 'Winter', 'Run', 'Water', 'Foot', 'Strength', 'Other']) {
      expect(screen.getByTestId(`activity-type-section-${family}`)).toBeTruthy();
    }
    expect(rowIds()).toContain('activity-type-option-Cyclocross');
  });

  it('puts recent sports first, under their own heading, the selected one in its family', async () => {
    useRecordingPreferences.setState({ recentActivityTypes: ['Tennis', 'Run'] });
    await open({ selectedType: 'Run', mode: 'review' });
    const ids = rowIds();
    expect(ids.slice(0, 1)).toEqual(['activity-type-recent-Tennis']);
    expect(ids).not.toContain('activity-type-recent-Run');
    expect(selected('activity-type-option-Run')).toBe(true);
    expect(ids).toContain('activity-type-option-Tennis');
    expect(screen.getByTestId('activity-type-section-recent')).toBeTruthy();
    expect(screen.getByTestId('activity-type-section-Other')).toBeTruthy();
  });

  it('draws no recent heading before anything is recorded', async () => {
    await open({ selectedType: 'Ride', mode: 'recording' });
    expect(screen.queryByTestId('activity-type-section-recent')).toBeNull();
    expect(rowIds()[0]).toBe('activity-type-option-Ride');
  });

  it('keeps its scroll view where the iOS sheet sizes it', async () => {
    await open({ selectedType: 'Ride', mode: 'review' });
    expect(sheetScrollPlacement(screen.toJSON())).not.toBe('nested');
  });

  it('never turns the dismiss gesture off', async () => {
    for (const mode of ['review', 'recording'] as const) {
      await open({ selectedType: 'Ride', mode });
      await screen.unmount();
    }
    expect(mockScreenOptions).not.toContainEqual(
      expect.objectContaining({ gestureEnabled: false })
    );
  });
});

describe('activity type sections', () => {
  const recentOf = (sections: ReturnType<typeof activityTypeSections>) =>
    sections.find((section) => section.key === 'recent');
  const listedCount = (sections: ReturnType<typeof activityTypeSections>, type: ActivityType) =>
    sections.flatMap((section) => section.data).filter((listed) => listed === type).length;

  it('draws no Recent section before anything is recorded', () => {
    expect(recentOf(activityTypeSections('Ride', []))).toBeUndefined();
  });

  it('draws no Recent section when the selected type is the only recent one', () => {
    expect(recentOf(activityTypeSections('Ride', ['Ride']))).toBeUndefined();
  });

  it('leaves the selected type out of Recent and lists it once in its family', () => {
    const sections = activityTypeSections('Ride', ['Ride', 'Run']);
    expect(recentOf(sections)?.data).toEqual(['Run']);
    expect(listedCount(sections, 'Ride')).toBe(1);
  });

  it('keeps every recent type when none of them is selected', () => {
    expect(recentOf(activityTypeSections('Ride', ['Tennis', 'Run']))?.data).toEqual([
      'Tennis',
      'Run',
    ]);
  });

  it('lists a selected type no family holds once, under Other, and not in Recent', () => {
    const floorball = 'Floorball' as ActivityType;
    const sections = activityTypeSections(floorball, [floorball]);
    expect(recentOf(sections)).toBeUndefined();
    expect(listedCount(sections, floorball)).toBe(1);
  });
});
