import * as SecureStore from 'expo-secure-store';
import { remote } from 'veloqrs';
import { provideDeviceSecret } from '@/shared/native/deviceSecret';

jest.mock('expo-secure-store', () => ({
  ...jest.requireActual('expo-secure-store'),
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));
jest.mock('expo-crypto', () => ({
  getRandomBytes: (n: number) => new Uint8Array(n).fill(9),
}));

const getItem = SecureStore.getItemAsync as jest.Mock;
const setItem = SecureStore.setItemAsync as jest.Mock;
const setSecret = remote.setDeviceSecret as unknown as jest.Mock;
const replaceSecret = remote.replaceDeviceSecret as unknown as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  setSecret.mockReturnValue(true);
  replaceSecret.mockReturnValue(true);
});

describe('provideDeviceSecret', () => {
  it('hands the engine the secret the store holds and makes no new one', async () => {
    getItem.mockResolvedValue('07'.repeat(32));
    expect(await provideDeviceSecret()).toBe(true);
    expect(setSecret).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(setSecret.mock.calls[0][0])).toEqual(new Uint8Array(32).fill(7));
    expect(replaceSecret).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('changes nothing when the store does not answer', async () => {
    getItem.mockRejectedValue(new Error('locked'));
    expect(await provideDeviceSecret()).toBe(false);
    expect(setSecret).not.toHaveBeenCalled();
    expect(replaceSecret).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('makes a new secret only when the store holds none, giving the engine it first', async () => {
    getItem.mockResolvedValue(null);
    const order: string[] = [];
    replaceSecret.mockImplementation(() => {
      order.push('engine');
      return true;
    });
    setItem.mockImplementation(async () => {
      order.push('store');
    });
    expect(await provideDeviceSecret()).toBe(true);
    expect(order).toEqual(['engine', 'store']);
    expect(setItem.mock.calls[0][1]).toBe('09'.repeat(32));
  });

  it('writes nothing when the engine is not open to take the new secret', async () => {
    getItem.mockResolvedValue(null);
    replaceSecret.mockReturnValue(false);
    expect(await provideDeviceSecret()).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('treats a damaged stored value as no secret rather than a wrong one', async () => {
    getItem.mockResolvedValue('not-hex');
    expect(await provideDeviceSecret()).toBe(true);
    expect(setSecret).not.toHaveBeenCalled();
    expect(replaceSecret).toHaveBeenCalledTimes(1);
  });
});
