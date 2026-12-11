import { Alert, Platform } from 'react-native';
import type { AlertOptions } from 'react-native';
import { initialiseI18n, i18n } from '@/i18n';
import { confirmAccountChange, promptAccountMismatch } from '@/features/auth/lib/accountChange';
import type { TFunction } from 'i18next';
import { wipeLines, wipeLineText } from '@/shared/storage';

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => null,
  isEngineReady: () => false,
}));
jest.mock('@/shared/app/AuthStore', () => ({
  DEMO_ATHLETE_ID: 'demo',
  useAuthStore: { getState: () => ({ clearCredentials: mockClearCredentials }) },
}));

const mockClearCredentials = jest.fn();

function dismissLastAlert() {
  const options = (Alert.alert as jest.Mock).mock.calls.at(-1)?.[3] as AlertOptions | undefined;
  expect(options?.cancelable).toBe(true);
  options?.onDismiss?.();
}

const originalOs = Platform.OS;

/** The message the most recent confirm handed to the dialog. */
function shownMessage(): string {
  return (Alert.alert as jest.Mock).mock.calls.at(-1)?.[1] as string;
}

function deletedLinesAsShown(): string[] {
  const t = i18n.t.bind(i18n) as unknown as TFunction;
  return wipeLines('deleted').map((line) => `• ${wipeLineText(line, t)}`);
}

/**
 * Scenario: an athlete signing in as another account sees the prompt that the
 * cached library will be deleted, and presses Android back or taps outside it.
 *
 * Expected behaviour: the dismissal is a refusal. The confirm resolves false,
 * so the login stops and nothing is deleted, rather than hanging on a Promise
 * only the buttons settle.
 */
describe('accountChangeDismissal', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    Platform.OS = 'android';
    mockClearCredentials.mockClear();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    Platform.OS = originalOs;
    jest.restoreAllMocks();
  });

  it('resolves an account change refused by a dismissal to false', async () => {
    const answer = confirmAccountChange({ cachedAthleteId: 'i123456', incomingKind: 'login' });
    dismissLastAlert();
    await expect(answer).resolves.toBe(false);
  });

  it('signs out when the library mismatch prompt is dismissed, as Cancel does', async () => {
    const answer = promptAccountMismatch({
      storedAthleteId: 'i123456',
      credentialsAthleteId: 'i654321',
      activityCount: 12,
    });
    dismissLastAlert();
    await expect(answer).resolves.toBe(false);
    expect(mockClearCredentials).toHaveBeenCalledTimes(1);
  });
});

/**
 * Scenario: an athlete signing in as another account, or into demo mode, reads
 * the confirm that says what this device deletes. Imported activities were
 * never sent to intervals.icu, so they do not come back at the next sign-in,
 * and the confirm has to name them with the other data deleted for good.
 *
 * Expected behaviour: each account-change confirm carries every line of the
 * wipe's deleted list under its heading, the same list Sign out and delete
 * data reads.
 */
describe('accountChangeWipeList', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    Platform.OS = 'android';
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    Platform.OS = originalOs;
    jest.restoreAllMocks();
  });

  it('the sign-in account change names every deleted line', () => {
    void confirmAccountChange({ cachedAthleteId: 'i123456', incomingKind: 'login' });

    const message = shownMessage();
    expect(message).toContain(i18n.t('alerts.wipeList.deleted'));
    for (const line of deletedLinesAsShown()) expect(message).toContain(line);
  });

  it('the demo account change names every deleted line', () => {
    void confirmAccountChange({ cachedAthleteId: 'i123456', incomingKind: 'demo' });

    const message = shownMessage();
    expect(message).toContain(i18n.t('alerts.wipeList.deleted'));
    for (const line of deletedLinesAsShown()) expect(message).toContain(line);
  });

  it('the library mismatch prompt names every deleted line', () => {
    void promptAccountMismatch({
      storedAthleteId: 'i123456',
      credentialsAthleteId: 'i654321',
      activityCount: 12,
    });

    const message = shownMessage();
    expect(message).toContain(i18n.t('alerts.wipeList.deleted'));
    for (const line of deletedLinesAsShown()) expect(message).toContain(line);
  });
});
