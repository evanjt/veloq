/**
 * Scenario: the engine holds a series download past the large-download
 * threshold and waits for the athlete's answer.
 *
 * Expected behaviour: the feed shows one card stating the engine's activity
 * count and megabytes, Download and Not now call the engine, and an engine
 * with nothing to ask shows no card.
 */

import React from 'react';
import { act, fireEvent, render, renderHook } from '@testing-library/react-native';

import { StreamConsentCard } from '@/features/settings/components/StreamConsentCard';
import { Card } from '@/shared/ui/Card';
import { useStreamBackfill } from '@/features/settings/hooks/useStreamBackfill';
import { openLaunchSession } from '@/__tests__/__shared__/launchSession';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    streamBackfill: {
      consentStreamBackfill: () => mockConsentStreamBackfill(),
      stopStreamBackfill: () => mockStopStreamBackfill(),
    },
  })
);
jest.mock('@/shared/native/useSyncStatus', () => ({ useSyncState: () => null }));
jest.mock('@/shared/native/routesStatusPoll', () => ({
  readRoutesStatus: jest.fn(),
  followRoutesStatus: jest.fn(() => () => {}),
}));

const { readRoutesStatus } = jest.requireMock('@/shared/native/routesStatusPoll') as {
  readRoutesStatus: jest.Mock;
};

function status(phase: string, extra: Record<string, unknown> = {}) {
  return {
    stream: {
      phase,
      completed: 0,
      total: 0,
      stored: 0,
      failed: 0,
      percent: 0,
      estimateRequests: 0,
      estimateBytes: 0,
      ...extra,
    },
    streamRemaining: 1200,
  };
}

const mockConsentStreamBackfill = jest.fn();
const mockStopStreamBackfill = jest.fn();

beforeEach(() => {
  openLaunchSession();
  jest.clearAllMocks();
});

describe('StreamConsentCard', () => {
  it('states the engine count and megabytes and answers through the engine', async () => {
    readRoutesStatus.mockReturnValue(
      status('awaiting_consent', { estimateRequests: 1200, estimateBytes: 141_000_000 })
    );
    const tree = await render(<StreamConsentCard />);

    expect(tree.getByTestId('stream-consent-body').props.children).toBe(
      'feed.streamConsentBody:{"count":1200,"megabytes":141}'
    );
    expect(tree.UNSAFE_getByType(Card).props.variant).toBe('flat');

    await fireEvent.press(tree.getByTestId('stream-consent-download'));
    expect(mockConsentStreamBackfill).toHaveBeenCalledTimes(1);

    await fireEvent.press(tree.getByTestId('stream-consent-decline'));
    expect(mockStopStreamBackfill).toHaveBeenCalledTimes(1);
  });

  it('is gone once the answer is given', async () => {
    readRoutesStatus.mockReturnValue(status('awaiting_consent', { estimateRequests: 600 }));
    const tree = await render(<StreamConsentCard />);

    readRoutesStatus.mockReturnValue(status('stopped'));
    await fireEvent.press(tree.getByTestId('stream-consent-decline'));

    expect(tree.queryByTestId('stream-consent-card')).toBeNull();
  });

  vaultIt.each(['idle', 'fetching', 'stopped', 'complete'])(
    'shows no card while %s',
    async (phase) => {
      readRoutesStatus.mockReturnValue(status(phase));

      expect(
        await (await render(<StreamConsentCard />)).queryByTestId('stream-consent-card')
      ).toBeNull();
    }
  );

  vaultIt('shows no card when the engine cannot answer', async () => {
    readRoutesStatus.mockReturnValue(null);

    expect(
      await (await render(<StreamConsentCard />)).queryByTestId('stream-consent-card')
    ).toBeNull();
  });
});

describe('useStreamBackfill consent', () => {
  it('reads the held pass as awaiting the athlete, never as running', async () => {
    readRoutesStatus.mockReturnValue(
      status('awaiting_consent', { estimateRequests: 501, estimateBytes: 52_000_000 })
    );
    const { result } = await renderHook(() => useStreamBackfill());

    expect(result.current.awaitingConsent).toBe(true);
    expect(result.current.isRunning).toBe(false);
    expect(result.current.estimateRequests).toBe(501);
    expect(result.current.estimateMegabytes).toBe(52);
  });

  vaultIt('a Download that starts the pass arms the poll', async () => {
    readRoutesStatus.mockReturnValue(status('awaiting_consent', { estimateRequests: 501 }));
    const { result } = await renderHook(() => useStreamBackfill());

    await act(() => result.current.start());

    expect(mockConsentStreamBackfill).toHaveBeenCalledTimes(1);
  });
});
