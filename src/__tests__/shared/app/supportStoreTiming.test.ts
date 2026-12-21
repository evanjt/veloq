/**
 * Scenario: the support card's first showing waits for the athlete to have used
 * the app on several distinct days and for a minimum time since the first use.
 * Expected behaviour: launches are counted once per local day, and a row stored
 * before the use count existed starts its count from today.
 */

import { daysSince, useSupportStore } from '@/shared/app/SupportStore';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { formatLocalDate } from '@/shared/time/localDay';
import { atUtcOffset } from '@/__tests__/__shared__/fixedOffsetDate';

const mockRows = new Map<string, string>();

jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async (key: string) => mockRows.get(key) ?? null),
  setSetting: jest.fn(async (key: string, value: string) => {
    mockRows.set(key, value);
  }),
}));

const STORAGE_KEY = 'veloq-support-store';
const FIRST_DAY = new Date(2026, 2, 2, 12, 0, 0);

function atDay(day: number, hour = 12): Date {
  const d = new Date(FIRST_DAY);
  d.setDate(d.getDate() + day);
  d.setHours(hour);
  return d;
}

async function launchOn(day: number, hour = 12): Promise<void> {
  jest.setSystemTime(atDay(day, hour));
  useSupportStore.setState({ isLoaded: false });
  await useWhatsNewStore.getState().countUse();
  await useSupportStore.getState().initialise();
  // persist() writes without awaiting; let it settle before the next launch reads.
  await Promise.resolve();
}

function shows(): boolean {
  return useSupportStore.getState().shouldShow(useWhatsNewStore.getState());
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  mockRows.clear();
  useSupportStore.setState({
    lastActionDate: null,
    permanentlyDismissed: false,
    isLegacyPurchaser: false,
    dismissCount: 0,
    isLoaded: false,
  });
  useWhatsNewStore.setState({
    firstUseDate: null,
    lastUseDate: null,
    useDays: 0,
    firstSyncSettled: false,
    usageLoaded: false,
  });
});

afterEach(() => {
  jest.useRealTimers();
});

it('starts the count from today for a row stored before the count existed', async () => {
  jest.setSystemTime(atDay(20));
  mockRows.set(
    STORAGE_KEY,
    JSON.stringify({
      lastActionDate: formatLocalDate(atDay(0)),
      permanentlyDismissed: false,
      isLegacyPurchaser: false,
      dismissCount: 0,
    })
  );
  await launchOn(20);
  expect(shows()).toBe(false);
  for (const day of [21, 22, 23]) {
    await launchOn(day);
  }
  await launchOn(34);
  expect(shows()).toBe(true);
});

it('counts nothing new when initialised twice on the same day', async () => {
  for (const day of [0, 1, 2, 3]) {
    await launchOn(day);
  }
  await launchOn(14);
  await launchOn(14);
  const stored = JSON.parse(mockRows.get('veloq-usage') ?? '{}');
  expect(stored.useDays).toBe(5);
  expect(stored.firstUseDate).toBe(formatLocalDate(atDay(0)));
});

describe('daysSince counts local calendar days', () => {
  const localTime = (offsetHours: number, day: number, hour: number, minute = 0) =>
    Date.UTC(2026, 2, day, hour, minute) - offsetHours * 3_600_000;

  it.each([14, 0, -11])('at UTC%+d, from any hour of the day', (offsetHours) => {
    for (const [hour, minute] of [
      [0, 5],
      [12, 0],
      [23, 55],
    ]) {
      const now = localTime(offsetHours, 16, hour, minute);
      expect(atUtcOffset(offsetHours, () => daysSince('2026-03-02'), now)).toBe(14);
      expect(atUtcOffset(offsetHours, () => daysSince('2026-03-16'), now)).toBe(0);
      expect(atUtcOffset(offsetHours, () => daysSince('2026-03-17'), now)).toBe(-1);
    }
  });
});
