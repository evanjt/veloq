import React, { useCallback, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { useNotificationPermission } from '@/shared/app/permissions/notifications';
import { useLeaveDemo } from '@/shared/app/DemoBanner';
import { notificationAvailability } from '@/features/settings/lib/notifications/notificationAvailability';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import { settingsStyles } from './settingsStyles';
import { Button, InlineNotice, PermissionNotice, SwitchRow, PressTarget } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { confirmAction } from '@/shared/ui/dialog';
import { openExternal } from '@/shared/app/openExternal';
import { VELOQ_PRIVACY_URL } from '@/shared/app/supportLinks';
import { SettingsCard } from './SettingsCard';

/**
 * The kinds of push the athlete can turn off one at a time. Both flags shipped
 * in the store with no way to set them, so the ladder's rungs were gated by
 * preferences nobody could reach.
 */
const CATEGORIES = [
  { id: 'sectionPr', label: 'notifications.settings.sectionPr' },
  { id: 'fitnessMilestone', label: 'notifications.settings.fitnessMilestone' },
] as const;

/**
 * The Sign in action on a demo reason. Its own component, so the demo wipe's
 * query client is read only where the action is drawn.
 */
function SignInFromDemo() {
  const { t } = useTranslation();
  const leaveDemo = useLeaveDemo();
  return (
    <Button
      testID="settings-notifications-sign-in"
      label={t('demo.signIn', { defaultValue: 'Sign in' })}
      onPress={leaveDemo}
      variant="ghost"
      size="sm"
    />
  );
}

export function NotificationSection() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const authMethod = useAuthStore((s) => s.authMethod);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const origin = useLibraryOrigin();
  const {
    enabled,
    privacyAccepted,
    categories,
    setEnabled,
    acceptPrivacy,
    setCategoryEnabled,
    disableForApiKey,
  } = useNotificationPreferences();
  const [toggling, setToggling] = useState(false);
  const permission = useNotificationPermission();
  const requestPermission = permission.request;
  // Set when a tap on the switch found the system will no longer show its
  // dialog, so the switch alone cannot turn on.
  const [blocked, setBlocked] = useState(false);

  const source = sourceFor({ authMethod, isDemoMode });
  const canEnable = source?.can.localNotify === true;
  // Only a session that registers a token owes the notice about what the server stores.
  const sendsToServer = source?.can.remotePush === true;
  const availability = notificationAvailability({
    source,
    enabled,
    intervalsOrigin: origin.intervals,
  });

  // The athlete's choice is kept when the system setting is turned off, so a
  // re-grant there brings notifications back; the notice says why none arrive
  // meanwhile.
  const systemOff =
    enabled && permission.outcome !== null && permission.outcome !== 'granted'
      ? permission.outcome
      : null;
  const notice = systemOff ?? (blocked && !enabled ? 'blocked' : null);

  const turnOnWithPermission = useCallback(async () => {
    setToggling(true);
    try {
      const outcome = await requestPermission();
      if (outcome === 'granted') {
        setEnabled(true);
      }
      setBlocked(outcome === 'blocked');
    } finally {
      setToggling(false);
    }
  }, [requestPermission, setEnabled]);

  const handlePrivacyAccept = useCallback(async () => {
    acceptPrivacy();
    await turnOnWithPermission();
  }, [acceptPrivacy, turnOnWithPermission]);

  // The notice that has to be read before a push token leaves the device: it
  // names what is stored on the server and who routes the notification.
  // Dismissing it, by the back gesture or a tap outside, is a decline.
  const showPrivacyNotice = useCallback(() => {
    confirmAction({
      title: t('notifications.privacy.title'),
      message: t('notifications.privacy.brief'),
      confirmLabel: t('notifications.privacy.accept'),
      cancelLabel: t('common.cancel'),
      onConfirm: handlePrivacyAccept,
    });
  }, [t, handlePrivacyAccept]);

  const handleMainToggle = useCallback(
    async (value: boolean) => {
      if (!canEnable) {
        // A switch carried over from a session that could push can still be
        // turned off. This session holds no token, so nothing is owed.
        if (!value) disableForApiKey();
        return;
      }

      if (value) {
        if (sendsToServer && !privacyAccepted) {
          showPrivacyNotice();
          return;
        }
        await turnOnWithPermission();
      } else {
        setEnabled(false);
      }
    },
    [
      canEnable,
      sendsToServer,
      disableForApiKey,
      privacyAccepted,
      setEnabled,
      showPrivacyNotice,
      turnOnWithPermission,
    ]
  );

  return (
    <>
      <SettingsCard>
        {availability.notice ? (
          <View style={styles.notice}>
            <InlineNotice
              tone="info"
              icon="information-outline"
              title={t(availability.notice)}
              action={availability.action === 'signIn' ? <SignInFromDemo /> : undefined}
              testID="settings-notifications-unavailable"
            />
          </View>
        ) : null}

        <SwitchRow
          icon="bell-outline"
          title={t('notifications.settings.enable')}
          value={enabled}
          onValueChange={handleMainToggle}
          disabled={(!canEnable && !enabled) || toggling}
          testID="settings-notifications-toggle"
        />

        {notice ? (
          <View style={styles.notice}>
            <PermissionNotice
              testID="settings-notifications-blocked"
              outcome={notice}
              icon="bell-off-outline"
              reason={t('permissionNotice.notificationsOff')}
              onAllow={turnOnWithPermission}
            />
          </View>
        ) : null}

        {/* Drawn only where push is possible and on: a switch that is shown
            while notifications cannot arrive promises a push that will not. The
            stored choices are left as they are, so they apply once it is on. */}
        {availability.showCategories
          ? CATEGORIES.map((category) => (
              <SwitchRow
                key={category.id}
                inset="nested"
                title={t(category.label)}
                value={categories[category.id]}
                onValueChange={(next) => setCategoryEnabled(category.id, next)}
                disabled={toggling}
                testID={`settings-notifications-${category.id}`}
              />
            ))
          : null}

        {canEnable ? (
          // press-area: a link row
          <PressTarget
            accessibilityRole="link"
            accessibilityLabel={t('notifications.settings.privacyHint')}
            onPress={() => {
              void openExternal(VELOQ_PRIVACY_URL);
            }}
            style={styles.privacyRow}
          >
            <Icon
              name="information-outline"
              size={iconSize.sm}
              color={isDark ? darkColors.textSecondary : colors.textSecondary}
            />
            <Text style={[styles.privacyText, isDark && settingsStyles.textSecondary]}>
              {t('notifications.settings.privacyHint')}
            </Text>
          </PressTarget>
        ) : null}
      </SettingsCard>
    </>
  );
}

const styles = StyleSheet.create({
  notice: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  privacyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    minHeight: layout.minTapTarget,
  },
  privacyText: {
    ...typography.label,
    color: colors.textSecondary,
    textTransform: 'none',
  },
});
