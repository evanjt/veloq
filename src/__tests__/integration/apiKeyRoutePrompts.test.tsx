/**
 * Scenario: an OAuth athlete lacks the upload write permission and the sign-in
 * service cannot be reached, so Grant Access cannot finish.
 *
 * Expected behaviour: each prompt that offers Grant Access also offers signing
 * out to use an API key, and pressing it runs the shared sign-out once.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { PermissionUpgradeBanner } from '@/features/recording/components/PermissionUpgradeBanner';
import { RecordingGate } from '@/features/recording/components/RecordingGate';
import { UploadPermissionNotice } from '@/features/recording/components/UploadPermissionNotice';
import { switchToApiKeySignIn } from '@/features/auth/lib/signOut';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false }),
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ cancelQueries: jest.fn(async () => {}) }),
}));
jest.mock('@/features/auth/lib/signOut', () => ({
  switchToApiKeySignIn: jest.fn(),
}));
jest.mock('@/features/recording/hooks/useWriteAccessMissing', () => ({
  useWriteAccessMissing: () => true,
}));
jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ authMethod: 'oauth' }),
}));
jest.mock('@/features/recording/stores/UploadPermissionStore', () => ({
  useUploadPermissionStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ hasWritePermission: false, bannerDismissed: false, dismissBanner: () => {} }),
}));

const mockUpgrade = {
  upgradePermissions: jest.fn(),
  isUpgrading: false,
  error: null as string | null,
  offersApiKey: true,
};
jest.mock('@/features/recording/hooks/usePermissionUpgrade', () => ({
  usePermissionUpgrade: () => mockUpgrade,
}));

const API_KEY_LABEL = 'recording.signOutForApiKey';
const switchMock = jest.mocked(switchToApiKeySignIn);

beforeEach(() => {
  jest.clearAllMocks();
  switchMock.mockResolvedValue(undefined);
  mockUpgrade.error = null;
  mockUpgrade.offersApiKey = true;
});

describe('the API key route on the upload prompts', () => {
  it('UploadPermissionNotice signs out to an API key beside Grant Access', async () => {
    await render(<UploadPermissionNotice />);

    await fireEvent.press(screen.getByText(API_KEY_LABEL));

    await waitFor(() => expect(switchMock).toHaveBeenCalledTimes(1));
  });

  it('UploadPermissionNotice offers no API key route when the sign-in service is reachable', async () => {
    mockUpgrade.offersApiKey = false;
    await render(<UploadPermissionNotice />);

    expect(screen.queryByText(API_KEY_LABEL)).toBeNull();
  });

  it('UploadPermissionNotice shows a failed sign-out beside the prompt', async () => {
    switchMock.mockRejectedValueOnce(new Error('storage unavailable'));
    await render(<UploadPermissionNotice />);

    await fireEvent.press(screen.getByText(API_KEY_LABEL));

    expect(await screen.findByText('alerts.failedToDisconnect')).toBeTruthy();
  });

  it('PermissionUpgradeBanner signs out to an API key beside Grant Access', async () => {
    await render(<PermissionUpgradeBanner />);

    await fireEvent.press(screen.getByText(API_KEY_LABEL));

    await waitFor(() => expect(switchMock).toHaveBeenCalledTimes(1));
  });

  it('RecordingGate calls its API key handler beside Grant Access', async () => {
    const onUseApiKey = jest.fn();
    await render(
      <RecordingGate reason="no_permission" onGrantAccess={jest.fn()} onUseApiKey={onUseApiKey} />
    );

    await fireEvent.press(screen.getByText(API_KEY_LABEL));

    expect(onUseApiKey).toHaveBeenCalledTimes(1);
  });
});
