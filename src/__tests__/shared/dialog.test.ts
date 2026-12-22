/**
 * Scenario: on Android a dialog shown with no options ignores system back and a
 * scrim tap, and places buttons by position (last is positive) whatever their
 * style says.
 *
 * Expected behaviour: every dialog the module raises can be dismissed unless the
 * decision is marked required, a dismissal counts as the cancel, and the cancel
 * sits in the negative slot so a destructive action is never there by accident.
 */
import { Alert, Platform, type AlertButton, type AlertOptions } from 'react-native';

import * as haptics from '@/shared/ui/haptics';
import { confirmAction, inform } from '@/shared/ui/dialog';
import {
  initialLockState,
  reportRecorderInFront,
  reportSignedIn,
  useAppLock,
} from '@/shared/app/appLock';

jest.mock('@/shared/ui/haptics', () => ({ medium: jest.fn() }));

type AlertCall = [string, string | undefined, AlertButton[] | undefined, AlertOptions | undefined];

function lastCall(): AlertCall {
  return (Alert.alert as jest.Mock).mock.calls.at(-1) as AlertCall;
}

const originalOs = Platform.OS;

beforeEach(() => {
  Platform.OS = 'android';
  jest.mocked(haptics.medium).mockClear();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  Platform.OS = originalOs;
  jest.restoreAllMocks();
});

/**
 * Scenario: a destructive action is accepted from a confirm or a choice. The
 * sections, the cache, the sign-outs and the discards all reach the athlete
 * through this module, so the medium impact that marks the act has to come
 * from here and not from each caller.
 *
 * Expected behaviour: an accepted destructive action fires one medium impact
 * before its handler runs. Cancel, a dismissal and a non-destructive action
 * fire none.
 */
describe('destructive accepts', () => {
  it('returns the handler result, so an awaited async confirm finishes first', async () => {
    let finished = false;
    const onConfirm = jest.fn(
      () =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            finished = true;
            resolve();
          }, 5)
        )
    );
    confirmAction({
      title: 'Clear cache?',
      confirmLabel: 'Clear',
      cancelLabel: 'Keep',
      destructive: true,
      onConfirm,
    });

    await lastCall()[2]?.at(-1)?.onPress?.();
    expect(finished).toBe(true);
  });
});

/**
 * Scenario: something raises a question or a notice while the lock screen covers Veloq, such as
 * a restore, the forgotten workout question or a failure, or while the athlete is on the recorder
 * with Veloq locked.
 * Expected behaviour: nothing shows over the lock screen; each dialog held there is raised once,
 * in the order it came, when the cover goes. On the recorder, which is never covered, a dialog
 * shows at once.
 */
describe('dialogs while the lock screen covers', () => {
  const settled = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    useAppLock.setState(initialLockState({ on: true, askAfterMs: 0 }), true);
    reportSignedIn(true);
    reportRecorderInFront(false);
  });

  afterEach(() => {
    useAppLock.setState(initialLockState({ on: false, askAfterMs: 0 }), true);
  });

  vaultIt('holds every dialog until the cover goes, then raises each once in order', async () => {
    inform({ title: 'First' });
    confirmAction({
      title: 'Second',
      confirmLabel: 'Go',
      cancelLabel: 'Cancel',
      onConfirm: () => {},
    });
    await settled();
    expect(Alert.alert).not.toHaveBeenCalled();

    useAppLock.setState({ locked: false });
    await settled();

    const titles = (Alert.alert as jest.Mock).mock.calls.map((call) => call[0]);
    expect(titles).toEqual(['First', 'Second']);
  });

  vaultIt('shows a dialog at once on the recorder', () => {
    reportRecorderInFront(true);
    inform({ title: 'Sensor lost' });
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  vaultIt('shows a dialog at once with nobody signed in', () => {
    reportSignedIn(false);
    inform({ title: 'Not signed in' });
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });
});
