/**
 * Scenario: an alert or a bookmark opens an activity under a key that was later merged into
 * another, so the record read answers the activity under the key it is now stored by.
 *
 * Expected behaviour: the route's key is replaced once with the stored one, the series are read
 * under the stored key and never under the old one, and the activity's card, where edits and
 * labels are made, is never mounted under the old key. An activity stored under the key it was
 * opened with, or not stored at all yet, is read and shown under that key with no replace.
 */
import React from 'react';
import { render } from '@testing-library/react-native';

import { ActivityDetailScreenContent } from '@/features/activity/components/ActivityDetailScreenContent';
import { replaceTo } from '@/shared/app/navigation';

let mockParams: { id: string; tab?: string } = { id: 'i900' };
let mockRecord: { id: string } | null | undefined;
const mockStreamIds: string[] = [];
const mockCardIds: string[] = [];

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/shared/app/navigation', () => ({ replaceTo: jest.fn() }));
jest.mock('@/features/routes', () => ({
  DetailCardStack: () => null,
  DetailMapHost: () => null,
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/MapSheetHost', () => ({
  MapSheetHostMap: () => null,
  useMapSheetHost: () => null,
  useMapSheetHostHeader: () => undefined,
}));
jest.mock('@/shared/app/screenHeaders', () => ({ overMapHeaderOptions: () => ({}) }));
jest.mock('@/shared/debug/renderTimer', () => ({ logScreenRender: () => () => undefined }));
jest.mock('@/features/activity/hooks', () => ({
  useActivity: () => ({ data: mockRecord, isLoading: mockRecord === undefined }),
  useActivityDetailStreams: (id: string) => {
    mockStreamIds.push(id);
    return { isLoading: false, coordinates: [] };
  },
}));
jest.mock('@/features/activity/components/ActivityDetailCard', () => ({
  ActivityDetailCard: ({ id }: { id: string }) => {
    mockCardIds.push(id);
    return null;
  },
}));
jest.mock('@/features/activity/components/ActivityDetailLoading', () => ({
  ActivityDetailLoading: () => null,
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockStreamIds.length = 0;
  mockCardIds.length = 0;
});

describe('the activity screen opened under a merged key', () => {
  it('replaces the route key with the stored one and reads nothing under the old key', async () => {
    mockParams = { id: 'i900', tab: 'charts' };
    mockRecord = { id: 'src-garmin-7001' };

    await render(<ActivityDetailScreenContent transitionSettled />);

    expect(replaceTo).toHaveBeenCalledTimes(1);
    expect(replaceTo).toHaveBeenCalledWith({
      pathname: '/activity/[id]',
      params: { id: 'src-garmin-7001', tab: 'charts' },
    });
    expect(mockStreamIds).toContain('src-garmin-7001');
    expect(mockStreamIds).not.toContain('i900');
    expect(mockCardIds).toEqual([]);
  });

  it('keeps no tab the route was not opened with', async () => {
    mockParams = { id: 'i900' };
    mockRecord = { id: 'src-garmin-7001' };

    await render(<ActivityDetailScreenContent transitionSettled />);

    expect(replaceTo).toHaveBeenCalledWith({
      pathname: '/activity/[id]',
      params: { id: 'src-garmin-7001' },
    });
  });

  it('reads nothing until the record read says which key holds the activity', async () => {
    mockParams = { id: 'i900' };
    mockRecord = undefined;

    await render(<ActivityDetailScreenContent transitionSettled />);

    expect(mockStreamIds.every((id) => id === '')).toBe(true);
    expect(mockCardIds).toEqual([]);
    expect(replaceTo).not.toHaveBeenCalled();
  });

  it('shows an activity stored under its own key with no replace', async () => {
    mockParams = { id: 'i900' };
    mockRecord = { id: 'i900' };

    await render(<ActivityDetailScreenContent transitionSettled />);

    expect(replaceTo).not.toHaveBeenCalled();
    expect(mockStreamIds).toContain('i900');
    expect(mockCardIds).toContain('i900');
  });

  it('asks under the opened key for an activity not stored yet, as an alert for a new ride does', async () => {
    mockParams = { id: 'i901' };
    mockRecord = null;

    await render(<ActivityDetailScreenContent transitionSettled />);

    expect(replaceTo).not.toHaveBeenCalled();
    expect(mockStreamIds).toContain('i901');
    expect(mockCardIds).toContain('i901');
  });
});
