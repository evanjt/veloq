import { act, fireEvent, render } from '@testing-library/react-native';

import { AppLockSection } from '@/features/settings/components/AppLockSection';
import type { DeviceUnlockResult } from '@/features/settings/lib/deviceAuthentication';
import { initialLockState, useAppLock } from '@/shared/app/appLock';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

const MINUTE = 60_000;

function setStore(on: boolean, askAfterMs: number) {
  useAppLock.setState(initialLockState({ on, askAfterMs }), true);
}

function renderSection(result: DeviceUnlockResult, screenLock = true) {
  const unlock = jest.fn(async () => result);
  const view = render(<AppLockSection unlock={unlock} hasScreenLock={async () => screenLock} />);
  return { unlock, ...view };
}

async function press(view: ReturnType<typeof render>, testID: string) {
  await act(async () => {
    fireEvent.press(view.getByTestId(testID));
  });
}

/**
 * Scenario: the athlete turns the app lock on or off, or lengthens the time away it allows.
 * Expected behaviour: each of those asks the phone's lock first and a refusal changes nothing.
 */
describe('app lock settings', () => {
  beforeEach(() => setStore(false, MINUTE));

  it('stays off when the unlock is refused', async () => {
    const view = renderSection('failed');
    await press(view, 'app-lock-switch');
    expect(view.unlock).toHaveBeenCalledTimes(1);
    expect(useAppLock.getState().on).toBe(false);
  });

  it('turns on at one minute when the unlock is accepted', async () => {
    const view = renderSection('unlocked');
    await press(view, 'app-lock-switch');
    expect(useAppLock.getState()).toMatchObject({ on: true, askAfterMs: MINUTE });
  });

  it('stays on when turning off is refused, and turns off when accepted', async () => {
    setStore(true, MINUTE);
    const refused = renderSection('cancelled');
    await press(refused, 'app-lock-switch');
    expect(useAppLock.getState().on).toBe(true);

    const accepted = renderSection('unlocked');
    await press(accepted, 'app-lock-switch');
    expect(useAppLock.getState().on).toBe(false);
  });

  it('disables the switch with its reason on a phone with no screen lock', async () => {
    const view = renderSection('unlocked', false);
    await act(async () => undefined);
    expect(view.getByTestId('app-lock-switch').props.accessibilityState.disabled).toBe(true);
    expect(view.getByTestId('app-lock-no-screen-lock')).toBeTruthy();
  });

  it('asks first to go from 1 to 15 minutes, and leaves it at 1 when refused', async () => {
    setStore(true, MINUTE);
    const refused = renderSection('failed');
    await press(refused, 'app-lock-ask-15m');
    expect(refused.unlock).toHaveBeenCalledTimes(1);
    expect(useAppLock.getState().askAfterMs).toBe(MINUTE);

    const accepted = renderSection('unlocked');
    await press(accepted, 'app-lock-ask-15m');
    expect(useAppLock.getState().askAfterMs).toBe(15 * MINUTE);
  });

  it('shortens the time away without asking', async () => {
    setStore(true, 15 * MINUTE);
    const view = renderSection('failed');
    await press(view, 'app-lock-ask-1m');
    expect(view.unlock).not.toHaveBeenCalled();
    expect(useAppLock.getState().askAfterMs).toBe(MINUTE);
  });

  it('offers the times only while the lock is on', () => {
    const view = renderSection('unlocked');
    expect(view.queryByTestId('app-lock-ask-1m')).toBeNull();
  });
});
