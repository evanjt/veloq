import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SaveErrorBanner } from '@/features/recording/components/SaveErrorBanner';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';
import { SessionExpiredNotice } from '@/features/auth/components/SessionExpiredNotice';
import { InlineNotice } from '@/shared/ui/InlineNotice';
import { noticePalette, type NoticeTone } from '@/shared/ui/NoticeBanner';
import { layout } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: mockIsDark }),
    }),
  ])
);

jest.mock('@/shared/ui/useAnnounceOnAppear', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/useAnnounceOnAppear', [
    () => ({ useAnnounceOnAppear: () => {} }),
    () => jest.requireActual('@/shared/ui/useAnnounceOnAppear'),
  ])
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useTheme', [
    () => jest.requireActual('@/shared/app/useTheme'),
    () => ({ useTheme: () => ({ isDark: mockIsDark }) }),
  ])
);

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

let mockIsDark = false;

type Node = { props: { style?: unknown }; parent: Node | null };

function groundOf(node: Node): string | undefined {
  for (let n: Node | null = node; n; n = n.parent) {
    const bg = StyleSheet.flatten(n.props.style as StyleProp<TextStyle>)?.backgroundColor;
    if (typeof bg === 'string') return bg;
  }
  return undefined;
}

function inkOf(node: Node): string | undefined {
  return StyleSheet.flatten(node.props.style as StyleProp<TextStyle>)?.color as string | undefined;
}

afterAll(settleVariants);

describe('SaveErrorBanner', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/shared/ui/useAnnounceOnAppear', 0);
    useVariant('@/shared/app/useTheme', 0);
  });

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
});

describe('inScreenNoticeGround', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/shared/ui/useAnnounceOnAppear', 1);
    useVariant('@/shared/app/useTheme', 1);
  });

  /**
   * Scenario: a notice inside a screen drew its own translucent tint of the
   * status colour, so a failed save, an expired session and the top-slot banner
   * each showed a different ground for the same tone.
   *
   * Expected behaviour: each notice sits on the banner's ground for its tone, in
   * both themes, with the body ink for its words, at the card radius.
   */

  /** The nearest view at or above `node` that paints a ground. */

  describe.each([
    ['light', false],
    ['dark', true],
  ])('in the %s theme', (_name, dark) => {
    beforeEach(() => {
      mockIsDark = dark;
    });

    it.each<NoticeTone>(['error', 'warning', 'info', 'neutral'])(
      'draws a %s inline notice on the banner palette',
      async (tone) => {
        await render(<InlineNotice tone={tone} icon="leaf" title="Frost due" testID="notice" />);
        const ground = StyleSheet.flatten(screen.getByTestId('notice').props.style);
        const palette = noticePalette(tone, dark);

        expect(ground.backgroundColor).toBe(palette.bg);
        expect(ground.borderColor).toBe(palette.border);
        expect(ground.borderRadius).toBe(layout.borderRadius);
        expect(inkOf(screen.getByText('Frost due') as unknown as Node)).toBe(palette.text);
      }
    );

    it('draws a failed save on the error ground with the body ink', async () => {
      await render(
        <SaveErrorBanner
          errorMessage="recording.saveFailed"
          showPermissionFix={false}
          isOAuthLoading={false}
          onUpgradePermissions={jest.fn()}
        />
      );
      const message = screen.getByText('recording.saveFailed') as unknown as Node;

      expect(groundOf(message)).toBe(noticePalette('error', dark).bg);
      expect(inkOf(message)).toBe(noticePalette('error', dark).text);
    });

    it('draws an expired session on the warning ground with the body ink', async () => {
      await render(
        <SessionExpiredNotice
          notice={{ reason: 'signed_out', cachedAthleteId: null, heldRideStart: null }}
        />
      );
      const title = screen.getByText('login.sessionSignedOut') as unknown as Node;

      expect(groundOf(title)).toBe(noticePalette('warning', dark).bg);
      expect(inkOf(title)).toBe(noticePalette('warning', dark).text);
    });
  });
});
