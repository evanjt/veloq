/**
 * Scenario: an old link or notification points at the retired history range page.
 *
 * Expected behaviour: the link is routed to Settings carrying a request for the history sheet,
 * and Settings opens the sheet once for that request.
 */

import { renderHook } from '@testing-library/react-native';
import { FfiSourceKind, FfiSourceState } from 'veloqrs';

import { openableSystemPath } from '@/shared/app/entryRoutes';
import {
  HISTORY_RANGE_PARAM,
  useHistoryRangeOffered,
  useOpenHistoryRangeFromLink,
} from '@/shared/app/historyRange';
import { holdSources } from '../../__shared__/librarySources';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));

let mockParams: Record<string, string> = {};
const mockSetParams = jest.fn();
const mockOpenSheet = jest.fn();

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ setParams: mockSetParams }),
}));
jest.mock('@/shared/app/sheetRequest', () => ({
  openSheet: (...args: unknown[]) => mockOpenSheet(...args),
}));

beforeEach(() => {
  mockParams = {};
  jest.clearAllMocks();
  holdSources(FfiSourceKind.Intervals);
});

describe('when the history range sheet is offered', () => {
  it.each([
    ['intervals.icu', [FfiSourceKind.Intervals], true],
    ['intervals.icu beside Garmin', [FfiSourceKind.Garmin, FfiSourceKind.Intervals], true],
    ['Garmin alone', [FfiSourceKind.Garmin], false],
    ['files alone', [FfiSourceKind.Files], false],
    ['no source', [], false],
    [
      'intervals.icu needing sign-in',
      [[FfiSourceKind.Intervals, FfiSourceState.SignInNeeded]],
      false,
    ],
    ['intervals.icu removed', [[FfiSourceKind.Intervals, FfiSourceState.Removed]], false],
  ] as const)('with %s', async (_name, sources, offered) => {
    holdSources(...(sources as unknown as Parameters<typeof holdSources>));

    const { result } = await renderHook(() => useHistoryRangeOffered());

    expect(result.current).toBe(offered);
  });

  it('opens nothing from the retired link in a library that is not offered it', async () => {
    holdSources(FfiSourceKind.Garmin);
    mockParams = { [HISTORY_RANGE_PARAM]: '1' };

    await renderHook(() => useOpenHistoryRangeFromLink());

    expect(mockOpenSheet).not.toHaveBeenCalled();
  });
});

describe('the retired history range link', () => {
  it.each(['veloq:///sync-settings', 'veloq://sync-settings', '/sync-settings'])(
    'routes %s to Settings with the sheet requested',
    (link) => {
      expect(openableSystemPath(link, 'i1')).toBe(`/settings?${HISTORY_RANGE_PARAM}=1`);
    }
  );

  vaultIt('opens the sheet once when Settings carries the request, and clears it', () => {
    mockParams = { [HISTORY_RANGE_PARAM]: '1' };
    renderHook(() => useOpenHistoryRangeFromLink());

    expect(mockOpenSheet).toHaveBeenCalledTimes(1);
    expect(mockOpenSheet.mock.calls[0][0]).toBe('sheets/history-range');
    expect(mockSetParams).toHaveBeenCalledWith({ [HISTORY_RANGE_PARAM]: undefined });
  });

  vaultIt('opens nothing without the request', () => {
    renderHook(() => useOpenHistoryRangeFromLink());

    expect(mockOpenSheet).not.toHaveBeenCalled();
  });
});
