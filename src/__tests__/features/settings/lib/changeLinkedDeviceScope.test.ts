import { remote } from 'veloqrs';

import { requestDeviceApproval } from '@/features/settings/lib/deviceApproval';
import {
  addsRight,
  changeLinkedDeviceScope,
} from '@/features/settings/lib/deviceLink/changeLinkedDeviceScope';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    remote: { setLinkedDeviceScope: jest.fn() },
  })
);
jest.mock('@/features/settings/lib/deviceApproval', () => ({
  requestDeviceApproval: jest.fn(),
}));

const mockApproval = jest.mocked(requestDeviceApproval);

beforeEach(() => jest.clearAllMocks());

describe('addsRight', () => {
  it('is true only when a right is gained', () => {
    expect(addsRight(['read'], ['read', 'delete'])).toBe(true);
    expect(addsRight(['read', 'edit'], ['read', 'edit'])).toBe(false);
    expect(addsRight(['read', 'edit', 'delete'], ['read', 'edit'])).toBe(false);
    expect(addsRight(['read', 'edit'], ['read', 'import'])).toBe(true);
    expect(addsRight([], ['read'])).toBe(false);
  });
});

describe('changeLinkedDeviceScope', () => {
  it('does not widen a link while the lock refuses', async () => {
    mockApproval.mockResolvedValue(null);
    expect(await changeLinkedDeviceScope('7', ['read'], ['read', 'delete'])).toBe(false);
    expect(remote.setLinkedDeviceScope).not.toHaveBeenCalled();
    expect(mockApproval).toHaveBeenCalledWith('widenScope');
  });

  it('widens a link once the lock agrees', async () => {
    mockApproval.mockResolvedValue({} as never);
    expect(await changeLinkedDeviceScope('7', ['read'], ['read', 'edit'])).toBe(true);
    expect(remote.setLinkedDeviceScope).toHaveBeenCalledWith('7', ['read', 'edit']);
  });

  it('narrows a link with no prompt, even when the lock would refuse', async () => {
    mockApproval.mockResolvedValue(null);
    expect(await changeLinkedDeviceScope('7', ['read', 'edit', 'delete'], ['read'])).toBe(true);
    expect(mockApproval).not.toHaveBeenCalled();
    expect(remote.setLinkedDeviceScope).toHaveBeenCalledWith('7', ['read']);
  });
});
