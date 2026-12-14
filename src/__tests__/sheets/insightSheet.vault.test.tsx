import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import InsightSheet from '@/app/sheets/insight';
import { rootScreenLayout } from '@/shared/ui/rootScreenLayout';
import { InsightsPanel } from '@/features/insights/components/InsightsPanel';
import { sheetScrollPlacement } from '../__shared__/sheetScrollPlacement';
import { initialiseI18n } from '@/i18n';
import type { Insight } from '@/types';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockNavigate = jest.fn();
const mockOrder: string[] = [];
let mockParams: { request?: string } = {};

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    canGoBack: () => true,
    back: () => {
      mockOrder.push('dismiss');
      mockBack();
    },
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: (target: unknown) => {
    mockOrder.push('navigate');
    mockNavigate(target);
  },
  goBack: jest.requireActual('@/shared/app/navigation').goBack,
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('@/features/routes', () => ({ TodayRows: () => null }));
jest.mock('@/features/insights/components/InsightDebugPanel', () => ({
  InsightDebugPanel: () => null,
}));
jest.mock('@/features/insights/components/InsightListCard', () => ({
  InsightListCard: ({
    insight,
    onPress,
  }: {
    insight: Insight;
    onPress: (value: Insight) => void;
  }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable testID={`insight-card-${insight.id}`} onPress={() => onPress(insight)}>
        <Text>{insight.title}</Text>
      </Pressable>
    );
  },
}));
jest.mock('@/features/insights/components/content/InsightDetailContent', () => ({
  InsightDetailContent: () => null,
}));

const insight = (id: string, title: string, target = `/section/${id}`): Insight =>
  ({
    id,
    title,
    category: 'section_changed',
    priority: 1,
    icon: 'history',
    iconTone: 'info',
    timestamp: 0,
    isNew: false,
    navigationTarget: target,
  }) as Insight;

beforeAll(async () => initialiseI18n('en-GB'));
beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockNavigate.mockClear();
  mockOrder.length = 0;
});

/** Taps the second of two insights and opens its sheet as the route would. */
async function openSecondInsight(target?: string) {
  await render(
    <InsightsPanel
      insights={[insight('one', 'First climb'), insight('two', 'Second climb', target)]}
    />
  );
  await fireEvent.press(screen.getByTestId('insight-card-two'));

  expect(mockPush).toHaveBeenCalledWith({
    pathname: 'sheets/insight',
    params: { request: expect.any(String) },
  });
  mockParams = { request: mockPush.mock.calls[0][0].params.request };
  await render(rootScreenLayout({ route: { name: 'sheets/insight' }, children: <InsightSheet /> }));
  return within(screen.getByTestId('insight-detail-sheet'));
}

// A stack screen opens over the sheet, which stays beneath it so back returns to the insight. A
// tab's screen cannot sit over the sheet, so the sheet is left first.
it('opens the tapped insight in a route and opens its section over the sheet', async () => {
  const sheet = await openSecondInsight();
  expect(sheet.getByText('Second climb')).toBeTruthy();
  expect(sheet.queryByText('First climb')).toBeNull();

  expect(sheetScrollPlacement(screen.toJSON())).toBe('root');

  await fireEvent.press(sheet.getByTestId('methodology-toggle'));
  await fireEvent.press(sheet.getByTestId('insight-data-link'));
  expect(mockOrder).toEqual(['navigate']);
  expect(mockNavigate).toHaveBeenCalledWith('/section/two?origin=insights');
});

it('dismisses the sheet before opening data that sits on a tab', async () => {
  const sheet = await openSecondInsight('/fitness');

  await fireEvent.press(sheet.getByTestId('methodology-toggle'));
  await fireEvent.press(sheet.getByTestId('insight-data-link'));
  expect(mockOrder).toEqual(['dismiss', 'navigate']);
  expect(mockNavigate).toHaveBeenCalledWith('/fitness');
});
