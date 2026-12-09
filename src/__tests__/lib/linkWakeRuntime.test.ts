/**
 * Scenario: two browsers are linked and the second asks the phone to wake with
 * a visible push while Veloq is out of front.
 *
 * Expected behaviour: the notification's title names the second browser, and
 * the general wording is used only when the engine names no browser for the id.
 */

import { remote } from 'veloqrs';

import { runLinkWake } from '@/features/settings/lib/linkWakeRuntime';
import { presentLinkWakeNotification } from '@/features/settings/lib/notificationService';

jest.mock('@/features/settings/lib/experimental', () => ({ experimentalOn: () => true }));
// An iPhone wake out of front runs inside the engine's wake window; the title
// does not depend on it, so the window only runs what it is given.
jest.mock('@/shared/native/engineSuspension', () => ({
  withEngineForWake: (serve: (deadline: number) => Promise<unknown>) => serve(Date.now() + 25_000),
}));
jest.mock('@/features/settings/lib/notificationService', () => ({
  presentLinkWakeNotification: jest.fn(async () => undefined),
  dismissLinkWakeNotifications: jest.fn(async () => undefined),
}));

const ROOMS: Record<string, string> = { 'first-id': 'room-one', 'second-id': 'room-two' };
const NAMES: Record<string, string> = { 'first-id': 'Studio', 'second-id': 'Laptop' };

describe('a visible link wake with several browsers linked', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (remote.listLinkedDevices as jest.Mock).mockReturnValue([
      { name: 'Studio' },
      { name: 'Laptop' },
    ]);
    (remote.wakeRoom as jest.Mock).mockImplementation((id: string) => ROOMS[id]);
    (remote.wakeName as jest.Mock).mockImplementation((id: string) => NAMES[id]);
  });

  it('names the browser the wake id belongs to', async () => {
    await runLinkWake({ id: 'second-id', kind: 'visible' });
    expect(presentLinkWakeNotification).toHaveBeenCalledTimes(1);
    const [room, words] = (presentLinkWakeNotification as jest.Mock).mock.calls[0];
    expect(room).toBe('room-two');
    expect(words.title).toContain('Laptop');
    expect(words.title).not.toContain('Studio');
  });

  it('uses the general title when the engine names no browser', async () => {
    (remote.wakeName as jest.Mock).mockReturnValue(undefined);
    await runLinkWake({ id: 'second-id', kind: 'visible' });
    const [, words] = (presentLinkWakeNotification as jest.Mock).mock.calls[0];
    expect(words.title).not.toContain('Laptop');
    expect(words.title).not.toContain('Studio');
  });
});
