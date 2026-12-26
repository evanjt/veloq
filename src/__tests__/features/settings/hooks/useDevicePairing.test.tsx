import { act, renderHook } from '@testing-library/react-native';

import { useDevicePairing } from '@/features/settings/hooks/useDevicePairing';
import { requestDeviceApproval } from '@/features/settings/lib/deviceApproval';

const mockBeginPairing = jest.fn();

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    remote: {
      beginPairing: (...args: unknown[]) => mockBeginPairing(...args),
      pairingAsk: jest.fn(() => null),
      confirmPairingGranting: jest.fn(),
      cancelPairing: jest.fn(),
    },
  })
);
jest.mock('@/shared/app/sheetRequest', () => ({ useSheetOpener: () => jest.fn() }));
jest.mock('@/features/settings/lib/deviceLink/remoteLinkSession', () => ({
  remoteLink: { join: jest.fn(), leave: jest.fn() },
}));
jest.mock('@/features/settings/lib/deviceApproval', () => ({
  requestDeviceApproval: jest.fn(),
}));

const mockApproval = jest.mocked(requestDeviceApproval);
const APPROVED = {} as NonNullable<Awaited<ReturnType<typeof requestDeviceApproval>>>;

beforeEach(() => {
  jest.clearAllMocks();
  mockBeginPairing.mockResolvedValue({ room: 'room', kind: 'browser' });
});

describe('useDevicePairing device lock', () => {
  it('opens the camera only after the lock agrees', async () => {
    mockApproval.mockResolvedValue(null);
    const { result } = renderHook(() => useDevicePairing(jest.fn()));
    await act(async () => result.current.scan());
    expect(mockApproval).toHaveBeenCalledWith('pairing');
    expect(result.current.phase).toBe('idle');

    mockApproval.mockResolvedValue(APPROVED);
    await act(async () => result.current.scan());
    expect(result.current.phase).toBe('scanning');
  });

  it('does not read a scanned code without an approval', async () => {
    mockApproval.mockResolvedValue(null);
    const { result } = renderHook(() => useDevicePairing(jest.fn()));
    let accepted = true;
    await act(async () => {
      accepted = await result.current.read('code');
    });
    expect(accepted).toBe(false);
    expect(mockBeginPairing).not.toHaveBeenCalled();
  });

  it('reads a scanned code once approved', async () => {
    mockApproval.mockResolvedValue(APPROVED);
    const { result } = renderHook(() => useDevicePairing(jest.fn()));
    await act(async () => result.current.scan());
    await act(async () => {
      expect(await result.current.read('code')).toBe(true);
    });
    expect(mockBeginPairing).toHaveBeenCalledWith('code');
  });

  it('does not read a typed code without an approval', async () => {
    const { result } = renderHook(() => useDevicePairing(jest.fn()));
    await act(async () => {
      expect(await result.current.readTyped('abc', null)).toBe(false);
    });
    expect(mockBeginPairing).not.toHaveBeenCalled();
  });

  it('reads a typed code with an approval', async () => {
    const { result } = renderHook(() => useDevicePairing(jest.fn()));
    await act(async () => {
      expect(await result.current.readTyped('abc', APPROVED)).toBe(true);
    });
    expect(mockBeginPairing).toHaveBeenCalledWith('abc');
  });

  it('holds the screen busy while the key derivation runs, and refuses a second read', async () => {
    let finish: (room: { room: string; kind: string }) => void = () => undefined;
    mockBeginPairing.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { result } = renderHook(() => useDevicePairing(jest.fn()));
    let first: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = result.current.readTyped('abc', APPROVED);
    });
    expect(result.current.busy).toBe(true);
    await act(async () => {
      expect(await result.current.readTyped('abc', APPROVED)).toBe(false);
    });
    expect(mockBeginPairing).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish({ room: 'room', kind: 'browser' });
      expect(await first).toBe(true);
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.phase).toBe('waiting');
  });

  it('frees the screen when the engine refuses the code', async () => {
    mockBeginPairing.mockRejectedValue(new Error('refused'));
    const { result } = renderHook(() => useDevicePairing(jest.fn()));
    await act(async () => {
      expect(await result.current.readTyped('abc', APPROVED)).toBe(false);
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.phase).toBe('idle');
  });

  it('asks the lock before an invitation link is read, and reads nothing when refused', async () => {
    mockApproval.mockResolvedValue(null);
    renderHook(() => useDevicePairing(jest.fn(), 'invite'));
    await act(async () => undefined);
    expect(mockBeginPairing).not.toHaveBeenCalled();

    mockApproval.mockResolvedValue(APPROVED);
    renderHook(() => useDevicePairing(jest.fn(), 'invite'));
    await act(async () => undefined);
    expect(mockBeginPairing).toHaveBeenCalledWith('invite');
  });
});
