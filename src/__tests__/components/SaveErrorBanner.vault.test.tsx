import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { SaveErrorBanner } from '@/features/recording/components/SaveErrorBanner';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/ui/useAnnounceOnAppear', () => ({ useAnnounceOnAppear: () => {} }));

async function renderBanner(onFreeSpace?: () => void) {
  const onRetry = jest.fn();
  const view = await render(
    <SaveErrorBanner
      errorMessage="recording.saveErrorNoSpace"
      showPermissionFix={false}
      isOAuthLoading={false}
      onUpgradePermissions={jest.fn()}
      onRetry={onRetry}
      onFreeSpace={onFreeSpace}
    />
  );
  return { ...view, onRetry };
}

describe('SaveErrorBanner', () => {
  it('offers to free space and keeps Retry', async () => {
    const onFreeSpace = jest.fn();
    const { getByText, onRetry } = await renderBanner(onFreeSpace);

    await fireEvent.press(getByText('common.freeUpSpace'));
    await fireEvent.press(getByText('common.retry'));

    expect(onFreeSpace).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('offers the API key route beside Grant Access when the permission fix is shown', async () => {
    const onUseApiKey = jest.fn();
    const { getByText } = await render(
      <SaveErrorBanner
        errorMessage="login.oauthUnreachable"
        showPermissionFix
        isOAuthLoading={false}
        onUpgradePermissions={jest.fn()}
        onUseApiKey={onUseApiKey}
      />
    );

    await fireEvent.press(getByText('recording.signOutForApiKey'));

    expect(onUseApiKey).toHaveBeenCalledTimes(1);
  });

  it('offers no space action when the device has room', async () => {
    const { queryByText, getByText } = await renderBanner(undefined);

    expect(queryByText('common.freeUpSpace')).toBeNull();
    expect(getByText('common.retry')).toBeTruthy();
  });
});

describe('SaveErrorBanner for a ride the server refused', () => {
  it('offers the kept ride to open and share, with the server detail beneath', async () => {
    const onOpen = jest.fn();
    const onShare = jest.fn();
    const { getByText, getByTestId, queryByText } = await render(
      <SaveErrorBanner
        errorMessage="recording.uploadRejected"
        detail="Duplicate lantern log"
        showPermissionFix={false}
        isOAuthLoading={false}
        onUpgradePermissions={() => {}}
        onOpenRecording={onOpen}
        onShareFit={onShare}
      />
    );

    expect(getByText('recording.uploadRejected')).toBeTruthy();
    expect(getByText('Duplicate lantern log')).toBeTruthy();
    expect(queryByText('common.retry')).toBeNull();

    await fireEvent.press(getByTestId('save-error-open-recording'));
    await fireEvent.press(getByTestId('save-error-share-fit'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('shows neither action nor detail when none is given', async () => {
    const { queryByTestId, toJSON } = await render(
      <SaveErrorBanner
        errorMessage="recording.uploadMissing"
        showPermissionFix={false}
        isOAuthLoading={false}
        onUpgradePermissions={() => {}}
      />
    );

    expect(queryByTestId('save-error-open-recording')).toBeNull();
    expect(queryByTestId('save-error-share-fit')).toBeNull();
    expect(JSON.stringify(toJSON())).not.toContain('common.retry');
  });
});
