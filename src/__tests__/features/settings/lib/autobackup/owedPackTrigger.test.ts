import * as Network from 'expo-network';
import { resumeConsentedOwedPacks } from '@/features/settings/lib/autobackup/owedPackTrigger';

const mockRead = jest.fn();
const mockResume = jest.fn();

jest.mock('expo-network', () => ({
  ...jest.requireActual('expo-network'),
  getNetworkStateAsync: jest.fn(),
}));
jest.mock('@/features/settings/lib/backup/owedPackLedger', () => ({
  deviceOwedLedger: { read: () => mockRead() },
}));
jest.mock('@/features/settings/lib/backup/owedPackResume', () => ({
  resumeOwedPacksOnDevice: () => mockResume(),
}));

const owed = (consented: boolean) => ({ carrierId: 'webdav', entryId: 'e1', consented });

beforeEach(() => {
  jest.clearAllMocks();
  mockResume.mockResolvedValue(null);
  jest.mocked(Network.getNetworkStateAsync).mockResolvedValue({
    isConnected: true,
    isInternetReachable: true,
  } as Network.NetworkState);
});

describe('resumeConsentedOwedPacks', () => {
  it('imports the owed packs when a consented offer is owed and the radio is up', async () => {
    mockRead.mockReturnValue(owed(true));
    await resumeConsentedOwedPacks();
    expect(mockResume).toHaveBeenCalledTimes(1);
  });

  it('does nothing when no offer is owed', async () => {
    mockRead.mockReturnValue(null);
    await resumeConsentedOwedPacks();
    expect(mockResume).not.toHaveBeenCalled();
  });

  it('leaves an offer the athlete has not agreed to for the restore screen', async () => {
    mockRead.mockReturnValue(owed(false));
    await resumeConsentedOwedPacks();
    expect(mockResume).not.toHaveBeenCalled();
  });

  it('waits while the radio is down', async () => {
    mockRead.mockReturnValue(owed(true));
    jest
      .mocked(Network.getNetworkStateAsync)
      .mockResolvedValue({ isConnected: false } as Network.NetworkState);
    await resumeConsentedOwedPacks();
    expect(mockResume).not.toHaveBeenCalled();
  });

  it('shares one run between two triggers', async () => {
    mockRead.mockReturnValue(owed(true));
    await Promise.all([resumeConsentedOwedPacks(), resumeConsentedOwedPacks()]);
    expect(mockResume).toHaveBeenCalledTimes(1);
  });

  it('swallows a failed resume and runs again on the next trigger', async () => {
    mockRead.mockReturnValue(owed(true));
    mockResume.mockRejectedValueOnce(new Error('carrier down'));
    await expect(resumeConsentedOwedPacks()).resolves.toBeUndefined();
    await resumeConsentedOwedPacks();
    expect(mockResume).toHaveBeenCalledTimes(2);
  });
});
