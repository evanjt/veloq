/**
 * Scenario: a fresh install, partway through its first sync, with nothing
 * stored yet.
 *
 * Expected behaviour: the feed says what is happening in the athlete's own
 * language and names the endpoint the engine is on. That line appears only
 * once the engine reports a step, because the counters beside it count steps
 * and a bare fraction of them says less than nothing.
 */

import { render, screen } from '@testing-library/react-native';
import { FfiSyncStep } from 'veloqrs';

import { FeedFirstSyncStandby } from '@/features/home/components/FeedFirstSyncStandby';
import type { GarminOffer } from '@/features/settings/lib/garmin/garminOffer';
import { useAuthStore } from '@/shared/app/AuthStore';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

/** `t` answers with the key and its variables, so both are assertable. */
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

let mockStatus: {
  state: number;
  completed: number;
  total: number;
  step?: FfiSyncStep;
  stepItemsDone?: number;
  stepItemsTotal?: number;
} | null = null;
jest.mock('@/shared/native/useSyncStatus', () => ({
  useSyncStatus: () => mockStatus,
  useSyncState: () => mockStatus?.state ?? null,
}));

let mockGarminOffer: GarminOffer | null = null;
jest.mock('@/features/settings', () => ({
  useGarminOffer: () => ({ offer: mockGarminOffer, decline: jest.fn() }),
}));

describe('the first-sync standby', () => {
  beforeEach(() => {
    mockStatus = { state: 1, completed: 0, total: 0 };
    mockGarminOffer = null;
  });

  describe('the source being read', () => {
    afterEach(() => {
      useAuthStore.setState({ authMethod: null, athleteId: null });
    });

    it('names intervals.icu after an intervals.icu sign-in', async () => {
      useAuthStore.setState({ authMethod: 'oauth', athleteId: 'i1' });
      await render(<FeedFirstSyncStandby />);

      expect(screen.getByTestId('feed-first-sync-source').props.children).toBe(
        'feed.firstSyncFromIntervals'
      );
    });

    it('names Garmin in a Garmin session', async () => {
      useAuthStore.setState({ authMethod: 'garmin', athleteId: 'garmin:8841' });
      await render(<FeedFirstSyncStandby />);

      expect(screen.getByTestId('feed-first-sync-source').props.children).toBe(
        'feed.firstSyncFromGarmin'
      );
    });

    it('names no source in a files library, which reads no account', async () => {
      useAuthStore.setState({ authMethod: 'files', athleteId: null });
      await render(<FeedFirstSyncStandby />);

      expect(screen.queryByTestId('feed-first-sync-source')).toBeNull();
    });
  });

  /** The defect: a step count read as a count of activities, so a fresh
   *  install waiting on the athlete profile said "0 of 7 activities". */
  it('names the endpoint the engine is on rather than counting activities', async () => {
    mockStatus = { state: 1, completed: 0, total: 8, step: FfiSyncStep.Athlete };
    await render(<FeedFirstSyncStandby />);

    expect(screen.getByTestId('feed-first-sync-step').props.children).toBe(
      'settings.syncStep.athlete'
    );
    expect(screen.getByTestId('feed-first-sync-counts').props.children).toBe('0/8');
  });

  it('follows the engine to the step that carries the activities', async () => {
    mockStatus = { state: 1, completed: 4, total: 8, step: FfiSyncStep.Activities };
    await render(<FeedFirstSyncStandby />);

    expect(screen.getByTestId('feed-first-sync-step').props.children).toBe(
      'settings.syncStep.activities'
    );
    expect(screen.getByTestId('feed-first-sync-counts').props.children).toBe('4/8');
  });

  it('survives a status the engine has not answered yet', async () => {
    mockStatus = null;
    await render(<FeedFirstSyncStandby />);

    expect(screen.getByTestId('feed-first-sync-standby')).toBeTruthy();
    expect(screen.queryByTestId('feed-first-sync-step')).toBeNull();
  });
});
