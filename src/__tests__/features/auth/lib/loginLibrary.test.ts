/**
 * Scenario: a library with no stored athlete id is on the device and an
 * athlete signs in.
 * Expected behaviour: a library carrying its own id is adopted with nothing
 * asked. One the device cannot identify, with activities present, asks the
 * athlete, and only "This is mine" keeps it.
 */
import { Alert } from 'react-native';

import { i18n, initialiseI18n } from '@/i18n';
import { wipeListText } from '@/shared/storage';
import { resolveLoginLibrary } from '@/features/auth/lib/loginLibrary';
import * as accountChange from '@/features/auth/lib/accountChange';
import * as count from '@/features/auth/lib/storedActivityCount';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('@/features/auth/lib/storedActivityCount', () => ({
  resolveStoredActivityCount: jest.fn(),
}));
jest.mock('@/features/auth/lib/accountChange', () => ({
  ...jest.requireActual('@/features/auth/lib/accountChange'),
  getCachedAthleteId: jest.fn(),
  getLibraryId: jest.fn(),
  settleBeforeNamingLibrary: jest.fn().mockResolvedValue(undefined),
}));

const STYLE = { mine: 'default', delete: 'destructive', cancel: 'cancel' } as const;

function press(choice: keyof typeof STYLE) {
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
    buttons?.find((button) => button.style === STYLE[choice])?.onPress?.();
  });
}

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  jest.restoreAllMocks();
  jest.mocked(accountChange.settleBeforeNamingLibrary).mockClear();
  jest.mocked(accountChange.getCachedAthleteId).mockResolvedValue(null);
  jest.mocked(accountChange.getLibraryId).mockResolvedValue(null);
  jest.mocked(count.resolveStoredActivityCount).mockResolvedValue(40);
});

it('keeps an unnamed library only when the athlete says it is theirs', async () => {
  press('mine');
  expect(await resolveLoginLibrary('i-b')).toBe('keep');
  expect(accountChange.settleBeforeNamingLibrary).toHaveBeenCalled();
});

it('wipes an unnamed library when the athlete deletes it', async () => {
  press('delete');
  expect(await resolveLoginLibrary('i-b')).toBe('wipe');
});

it('refuses and leaves the library alone on cancel', async () => {
  press('cancel');
  expect(await resolveLoginLibrary('i-b')).toBe('refused');
  expect(accountChange.settleBeforeNamingLibrary).not.toHaveBeenCalled();
});

it('signs in without a prompt over an unnamed empty library', async () => {
  jest.mocked(count.resolveStoredActivityCount).mockResolvedValue(0);
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('keep');
  expect(alert).not.toHaveBeenCalled();
});

it('adopts a library with its own id and no athlete id without a prompt', async () => {
  jest.mocked(accountChange.getLibraryId).mockResolvedValue('library-1');
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('keep');
  expect(alert).not.toHaveBeenCalled();
  expect(accountChange.settleBeforeNamingLibrary).toHaveBeenCalled();
});

it('keeps a library that has its own id, without a prompt, when another athlete signs in', async () => {
  jest.mocked(accountChange.getLibraryId).mockResolvedValue('library-1');
  jest.mocked(accountChange.getCachedAthleteId).mockResolvedValue('i-a');
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('keep');
  expect(alert).not.toHaveBeenCalled();
});

it('keeps the same account without a prompt', async () => {
  jest.mocked(accountChange.getCachedAthleteId).mockResolvedValue('i-b');
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('keep');
  expect(alert).not.toHaveBeenCalled();
});

it('keeps a Garmin-only library without a prompt when an intervals.icu athlete signs in', async () => {
  jest.mocked(accountChange.getCachedAthleteId).mockResolvedValue('garmin:8841');
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('keep');
  expect(alert).not.toHaveBeenCalled();
});

it('keeps the library of one intervals.icu athlete when another signs in, and never wipes', async () => {
  jest.mocked(accountChange.getCachedAthleteId).mockResolvedValue('i-a');
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('keep');
  expect(alert).not.toHaveBeenCalled();
});

it('still clears leftover demo fixtures without asking when a real athlete signs in', async () => {
  jest.mocked(accountChange.getCachedAthleteId).mockResolvedValue('demo');
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('wipe');
  expect(alert).not.toHaveBeenCalled();
});

it('does not name an unnamed library for the incoming athlete when settlement fails', async () => {
  press('mine');
  jest
    .mocked(accountChange.settleBeforeNamingLibrary)
    .mockRejectedValueOnce(new Error('disk full'));
  await expect(resolveLoginLibrary('i-b')).rejects.toThrow('disk full');
});

describe('the unnamed-library chooser names what Delete it removes', () => {
  it('carries the deleted list and the count of activities', async () => {
    jest.mocked(count.resolveStoredActivityCount).mockResolvedValue(3);
    const message = await new Promise<string>((resolve) => {
      jest.spyOn(Alert, 'alert').mockImplementation((_t, m) => resolve(String(m)));
      void resolveLoginLibrary('i-b');
    });
    expect(message).toContain('3 activities');
    expect(message).toContain(wipeListText('deleted', i18n.t.bind(i18n)));
  });

  it('uses the singular for one activity', async () => {
    jest.mocked(count.resolveStoredActivityCount).mockResolvedValue(1);
    const message = await new Promise<string>((resolve) => {
      jest.spyOn(Alert, 'alert').mockImplementation((_t, m) => resolve(String(m)));
      void resolveLoginLibrary('i-b');
    });
    expect(message).toContain('1 activity');
    expect(message).not.toContain('1 activities');
  });
});
