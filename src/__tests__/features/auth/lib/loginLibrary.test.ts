/**
 * Scenario: a library is on the device and an athlete signs in.
 * Expected behaviour: a library carrying its own id is adopted with nothing
 * asked. One the device cannot identify, with activities present, asks the
 * athlete, and only "This is mine" keeps it. Demo fixtures are cleared
 * without asking.
 */
import { Alert } from 'react-native';

import { i18n, initialiseI18n } from '@/i18n';
import { wipeListText } from '@/shared/storage';
import { resolveLoginLibrary } from '@/features/auth/lib/loginLibrary';
import * as accountChange from '@/features/auth/lib/accountChange';
import type { LibraryOnDevice } from '@/features/auth/lib/accountChange';
import * as onDevice from '@/features/auth/lib/storedActivityCount';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('@/features/auth/lib/storedActivityCount', () => ({
  readLibraryOnDevice: jest.fn(),
}));
jest.mock('@/features/auth/lib/accountChange', () => ({
  ...jest.requireActual('@/features/auth/lib/accountChange'),
  settleBeforeNamingLibrary: jest.fn().mockResolvedValue(undefined),
}));

const STYLE = { mine: 'default', delete: 'destructive', cancel: 'cancel' } as const;

function press(choice: keyof typeof STYLE) {
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
    buttons?.find((button) => button.style === STYLE[choice])?.onPress?.();
  });
}

function library(fields: Partial<LibraryOnDevice> = {}) {
  jest.mocked(onDevice.readLibraryOnDevice).mockResolvedValue({
    demo: false,
    libraryId: null,
    storedActivityCount: 40,
    ...fields,
  });
}

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  jest.restoreAllMocks();
  jest.mocked(accountChange.settleBeforeNamingLibrary).mockClear();
  library();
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
  library({ storedActivityCount: 0 });
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('keep');
  expect(alert).not.toHaveBeenCalled();
});

it('adopts a library with its own id without a prompt, settling ownerless data first', async () => {
  library({ libraryId: 'library-1' });
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('keep');
  expect(alert).not.toHaveBeenCalled();
  expect(accountChange.settleBeforeNamingLibrary).toHaveBeenCalled();
});

it('keeps a library with its own id for a Garmin account without a prompt', async () => {
  library({ libraryId: 'library-1' });
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('garmin:8841')).toBe('keep');
  expect(alert).not.toHaveBeenCalled();
});

it('clears leftover demo fixtures without asking when a real athlete signs in', async () => {
  library({ demo: true, libraryId: 'library-1' });
  const alert = jest.spyOn(Alert, 'alert');
  expect(await resolveLoginLibrary('i-b')).toBe('wipe');
  expect(alert).not.toHaveBeenCalled();
  expect(accountChange.settleBeforeNamingLibrary).not.toHaveBeenCalled();
});

it('does not keep a library for the incoming athlete when settlement fails', async () => {
  press('mine');
  jest
    .mocked(accountChange.settleBeforeNamingLibrary)
    .mockRejectedValueOnce(new Error('disk full'));
  await expect(resolveLoginLibrary('i-b')).rejects.toThrow('disk full');
});

describe('the unnamed-library chooser names what Delete it removes', () => {
  it('carries the deleted list and the count of activities', async () => {
    library({ storedActivityCount: 3 });
    const message = await new Promise<string>((resolve) => {
      jest.spyOn(Alert, 'alert').mockImplementation((_t, m) => resolve(String(m)));
      void resolveLoginLibrary('i-b');
    });
    expect(message).toContain('3 activities');
    expect(message).toContain(wipeListText('deleted', i18n.t.bind(i18n)));
  });

  it('uses the singular for one activity', async () => {
    library({ storedActivityCount: 1 });
    const message = await new Promise<string>((resolve) => {
      jest.spyOn(Alert, 'alert').mockImplementation((_t, m) => resolve(String(m)));
      void resolveLoginLibrary('i-b');
    });
    expect(message).toContain('1 activity');
    expect(message).not.toContain('1 activities');
  });
});
