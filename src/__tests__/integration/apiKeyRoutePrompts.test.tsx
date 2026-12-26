/**
 * Scenario: an OAuth athlete lacks the upload write permission and the sign-in
 * service cannot be reached, so Grant Access cannot finish.
 *
 * Expected behaviour: each prompt that offers Grant Access also offers the API
 * key route, which opens the checked key sheet. The session is kept until a key
 * is accepted, and an accepted key clears the upload permission prompt.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { PermissionUpgradeBanner } from '@/features/recording/components/PermissionUpgradeBanner';
import { RecordingGate } from '@/features/recording/components/RecordingGate';
import { UploadPermissionNotice } from '@/features/recording/components/UploadPermissionNotice';
import { replaceApiKey } from '@/features/auth/lib/replaceApiKey';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false, colors: jest.requireActual('@/theme').colors }),
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ cancelQueries: jest.fn(async () => {}) }),
}));
jest.mock('@/features/auth/lib/replaceApiKey', () => ({
  replaceApiKey: jest.fn(),
  busyTime: (ms: number) => String(ms),
}));
const mockResetPermission = jest.fn();
jest.mock('@/features/recording/hooks/useWriteAccessMissing', () => ({
  useWriteAccessMissing: () => true,
}));
jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ authMethod: 'oauth' }),
}));
jest.mock('@/features/recording/stores/UploadPermissionStore', () => ({
  useUploadPermissionStore: Object.assign(
    (selector: (s: Record<string, unknown>) => unknown) =>
      selector({ hasWritePermission: false, bannerDismissed: false, dismissBanner: () => {} }),
    { getState: () => ({ reset: mockResetPermission }) }
  ),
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

const API_KEY_LABEL = 'recording.useApiKeyButton';
const replaceMock = jest.mocked(replaceApiKey);

beforeEach(() => {
  jest.clearAllMocks();
  replaceMock.mockResolvedValue({ kind: 'rejected' });
  mockUpgrade.error = null;
  mockUpgrade.offersApiKey = true;
});

async function submitKey(key: string) {
  await fireEvent.press(screen.getByText(API_KEY_LABEL));
  await fireEvent.changeText(screen.getByTestId('login-apikey-input'), key);
  await fireEvent.press(screen.getByTestId('login-apikey-button'));
}

describe.each([
  ['UploadPermissionNotice', () => <UploadPermissionNotice />],
  ['PermissionUpgradeBanner', () => <PermissionUpgradeBanner />],
])('the API key route on %s', (_name, element) => {
  it('checks the key and leaves the session and the permission prompt as they were when it is refused', async () => {
    await render(element());

    await submitKey('invented-wrong-key');

    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('invented-wrong-key'));
    expect(await screen.findByText('login.invalidApiKey')).toBeTruthy();
    expect(mockResetPermission).not.toHaveBeenCalled();
  });

  it('clears the upload permission prompt once a key is accepted', async () => {
    replaceMock.mockResolvedValue({ kind: 'replaced' });
    await render(element());

    await submitKey('invented-good-key');

    await waitFor(() => expect(mockResetPermission).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('login-apikey-input')).toBeNull();
  });
});

describe('the API key route on the upload prompts', () => {
  it('UploadPermissionNotice offers no API key route when the sign-in service is reachable', async () => {
    mockUpgrade.offersApiKey = false;
    await render(<UploadPermissionNotice />);

    expect(screen.queryByText(API_KEY_LABEL)).toBeNull();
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
