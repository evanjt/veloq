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
import { confirmAction } from '@/shared/ui/dialog';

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
