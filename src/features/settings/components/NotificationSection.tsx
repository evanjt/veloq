import React, { useCallback, useEffect, useState } from 'react';
import { AppState, View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  settings,
  Preset,
  FfiProviderState_Tags,
  FfiSourceKind,
  type NotificationTypes,
} from 'veloqrs';
import { useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import { useCanNotify, useRegistersToken } from '@/shared/app/source/sessionNotify';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { useAccountScreen } from '@/features/settings/hooks/useAccountScreen';
import {
  NOTIFICATION_LINE_KEY,
  notificationAvailability,
  notificationLine,
  timingFor,
} from '@/features/settings/lib/notifications/notificationAvailability';
import { useNotificationPermission } from '@/shared/app/permissions/notifications';
import { useLeaveDemo } from '@/shared/app/DemoBanner';
import { useOAuthLogin } from '@/features/auth';
import { kindHasPage } from '@/features/settings/lib/notifications/notificationPages';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import {
  Button,
  IconButton,
  InlineNotice,
  PermissionNotice,
  SwitchRow,
  PressTarget,
  Stepper,
  ToggleButtonRow,
  Txt,
} from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { confirmAction } from '@/shared/ui/dialog';
import {
  isActivityChannelBlocked,
  openActivityChannelSettings,
} from '@/features/settings/lib/notifications/activityChannels';
import { openExternal } from '@/shared/app/openExternal';
import { navigateTo } from '@/shared/app/navigation';
import { VELOQ_PRIVACY_URL } from '@/shared/app/supportLinks';
import { SettingsCard } from './SettingsCard';

/** The chip value a preset is drawn under. */
function presetKey(preset: Preset): string {
  if (preset === Preset.BigNewsOnly) return 'bigNewsOnly';
  if (preset === Preset.Custom) return 'custom';
  return 'everything';
}

/**
 * Whether the system's settings have this kind's channel muted, read again when
 * the app returns to the front since the athlete changes it outside the app.
 */
function useKindChannelBlocked(id: string): boolean {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () =>
      void isActivityChannelBlocked(id).then((next) => {
        if (live) setBlocked(next);
      });
    read();
    const sub = AppState.addEventListener('change', (state) => state === 'active' && read());
    return () => {
      live = false;
      sub.remove();
    };
  }, [id]);
  return blocked;
}

/** One kind's switch, leading with the system's mute when the channel has one. */
function KindRow({ children, id }: { children: React.ReactNode; id: string }) {
  const { t } = useTranslation();
  const blocked = useKindChannelBlocked(id);
  return (
    <>
      {children}
      {blocked ? (
        // press-area: a link row
        <PressTarget
          accessibilityRole="link"
          onPress={() => openActivityChannelSettings(id)}
          testID={`settings-notifications-${id}-system-off`}
        >
          <Txt tone="secondary" style={styles.privacyText}>
            {t('notifications.settings.offInSystem')}
          </Txt>
        </PressTarget>
      ) : null}
    </>
  );
}

/** Whether the engine's kind is one the stored choices hold a switch for. */
function isCategory(id: string, categories: NotificationTypes): id is keyof NotificationTypes {
  return Object.prototype.hasOwnProperty.call(categories, id);
}

type SignificanceKey = 'fasterPercent' | 'ftpStepWatts' | 'strengthRecordWeeks';

/**
 * The figure each kind moves, with the bounds the engine holds it inside. A kind
 * not listed has no figure to set.
 */
const SIGNIFICANCE: Partial<
  Record<
    string,
    {
      key: SignificanceKey;
      min: number;
      max: number;
      unit: 'percent' | 'watts' | 'weeks';
      labelKey: string;
      descriptionKey: string;
    }
  >
> = {
  fasterThanUsual: {
    key: 'fasterPercent',
    min: 1,
    max: 20,
    unit: 'percent',
    labelKey: 'notifications.settings.fasterPercent',
    descriptionKey: 'notifications.settings.fasterPercentDescription',
  },
  fitnessMilestone: {
    key: 'ftpStepWatts',
    min: 1,
    max: 50,
    unit: 'watts',
    labelKey: 'notifications.settings.ftpStepWatts',
    descriptionKey: 'notifications.settings.ftpStepWattsDescription',
  },
  strengthSession: {
    key: 'strengthRecordWeeks',
    min: 1,
    max: 52,
    unit: 'weeks',
    labelKey: 'notifications.settings.strengthRecordWeeks',
    descriptionKey: 'notifications.settings.strengthRecordWeeksDescription',
  },
};

const ONE_PER_PRESS = { perStored: 1, step: 1 };

/**
 * One kind's significance row: a stepper for the figure that decides how large a
 * change is worth a notification, writing only that figure.
 */
function SignificanceRow({ id }: { id: string }) {
  const { t } = useTranslation();
  const options = useNotificationPreferences((s) => s.options);
  const setOptions = useNotificationPreferences((s) => s.setOptions);
  const figure = SIGNIFICANCE[id];
  if (!figure) return null;
  const value = options.significance[figure.key];
  const format = (v: number) =>
    figure.unit === 'percent'
      ? `${v}%`
      : figure.unit === 'watts'
        ? `${v} W`
        : t('notifications.settings.weeksReading', { count: v });
  const label = t(figure.labelKey as never);
  return (
    <View style={styles.significance}>
      <View style={styles.significanceText}>
        <Txt>{label}</Txt>
        <Txt tone="secondary" style={styles.privacyText}>
          {t(figure.descriptionKey as never)}
        </Txt>
      </View>
      <Stepper
        compact
        testID={`settings-notifications-${id}-significance`}
        accessibilityLabel={label}
        decrementLabel={t('notifications.settings.significanceDecrease')}
        incrementLabel={t('notifications.settings.significanceIncrease')}
        value={value}
        min={figure.min}
        max={figure.max}
        scale={ONE_PER_PRESS}
        format={format}
        onChange={(next) =>
          setOptions({ ...options, significance: { ...options.significance, [figure.key]: next } })
        }
      />
    </View>
  );
}

/** The pushed page behind a kind's row, for the kinds that have one. */
const KIND_PAGES = {
  sectionPr: '/notification-records',
  fitnessMilestone: '/notification-milestones',
  fasterThanUsual: '/notification-faster',
} as const;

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

/**
 * The switch that starts the intervals.icu OAuth flow in place, as the Sources
 * screen does: the library and its sources are kept and only the sign-in changes.
 * Its own component, so the sign-in hook is read only where the action is drawn.
 */
function SwitchConnectionButton({ onError }: { onError: (message: string | null) => void }) {
  const { t } = useTranslation();
  const { handleOAuthLogin, isLoading } = useOAuthLogin({ setError: onError });
  return (
    <Button
      testID="settings-notifications-switch-connection"
      label={t('notifications.settings.switchConnection')}
      onPress={() => void handleOAuthLogin()}
      disabled={isLoading}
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
    preset,
    setEnabled,
    acceptPrivacy,
    setCategoryEnabled,
    applyPreset,
    disableForApiKey,
  } = useNotificationPreferences();
  const [toggling, setToggling] = useState(false);
  // The kinds the athlete can turn off one at a time, in the engine's order.
  // The list is compiled into the engine and no stored data enters it, so one
  // read per mount holds.
  const [kinds] = useState(() => settings.notificationTypes());
  const permission = useNotificationPermission();
  const requestPermission = permission.request;
  // Set when a tap on the switch found the system will no longer show its
  // dialog, so the switch alone cannot turn on.
  const [blocked, setBlocked] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  const source = sourceFor({ authMethod, isDemoMode });
  const librarySupplies = useCanNotify(source);
  // Only a session that registers a token owes the notice about what the server stores.
  const sendsToServer = useRegistersToken(source);
  const { data: account } = useAccountScreen();
  const garminKeyLost =
    account?.providers.some(
      (p) => p.kind === FfiSourceKind.Garmin && p.state.tag === FfiProviderState_Tags.KeyNeeded
    ) ?? false;
  // The library still counts a Garmin source whose key Garmin refused, but nothing is pulled
  // through it, so with no intervals.icu source beside it no alert can arrive.
  const canEnable = librarySupplies && !(garminKeyLost && !origin.intervals);
  const availability = notificationAvailability({
    source,
    canEnable,
    enabled,
    intervalsOrigin: origin.intervals,
    garminKeyLost,
  });
  const noticeAction =
    availability.action === 'signIn' ? (
      <SignInFromDemo />
    ) : availability.action === 'switchConnection' ? (
      <SwitchConnectionButton onError={setConnectError} />
    ) : undefined;
  // Where push or an on-open alert is possible, how the athlete will hear of a ride.
  const line = notificationLine({
    source,
    canNotify: canEnable,
    timing: timingFor(source, account?.compare.now.notify),
    garminSupplies: origin.garmin,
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
              action={noticeAction}
              testID="settings-notifications-unavailable"
            />
          </View>
        ) : null}

        {connectError ? (
          <View style={styles.notice}>
            <InlineNotice
              tone="error"
              icon="alert-circle-outline"
              title={connectError}
              testID="settings-notifications-connect-error"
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

        {canEnable ? (
          <View style={styles.notice}>
            <Txt tone="secondary" style={styles.privacyText} testID="settings-notifications-timing">
              {t(NOTIFICATION_LINE_KEY[line])}
            </Txt>
          </View>
        ) : null}

        {/* Drawn only where push is possible and on: a switch that is shown
            while notifications cannot arrive promises a push that will not. The
            stored choices are left as they are, so they apply once it is on. */}
        {availability.showCategories ? (
          <View style={styles.notice}>
            <ToggleButtonRow
              testID="settings-notifications-presets"
              options={[
                {
                  value: 'everything',
                  label: t('notifications.settings.presetEverything'),
                  testID: 'settings-notifications-preset-everything',
                },
                {
                  value: 'bigNewsOnly',
                  label: t('notifications.settings.presetBigNewsOnly'),
                  testID: 'settings-notifications-preset-bigNewsOnly',
                },
                // Custom is named only once a switch has moved off the preset.
                ...(preset === Preset.Custom
                  ? [
                      {
                        value: 'custom',
                        label: t('notifications.settings.presetCustom'),
                        testID: 'settings-notifications-preset-custom',
                      },
                    ]
                  : []),
              ]}
              value={presetKey(preset)}
              onValueChange={(key) => {
                // Custom names no switches, so choosing it changes nothing.
                if (key === 'everything') applyPreset(Preset.Everything);
                if (key === 'bigNewsOnly') applyPreset(Preset.BigNewsOnly);
              }}
            />
          </View>
        ) : null}

        {availability.showCategories
          ? kinds.map((kind) => {
              const id = kind.id;
              if (!isCategory(id, categories)) return null;
              return (
                <React.Fragment key={id}>
                  <KindRow id={id}>
                    <SwitchRow
                      inset="nested"
                      title={t(kind.labelKey as never)}
                      description={t(kind.descriptionKey as never)}
                      value={categories[id]}
                      onValueChange={(next) => setCategoryEnabled(id, next)}
                      accessory={
                        kindHasPage(id) ? (
                          <IconButton
                            accessibilityLabel={t(kind.labelKey as never)}
                            onPress={() => navigateTo(KIND_PAGES[id])}
                            compact
                            testID={`settings-notifications-${id}-page`}
                          >
                            <IconButton.Glyph name="cog-outline" size={iconSize.md} />
                          </IconButton>
                        ) : undefined
                      }
                      disabled={toggling}
                      testID={`settings-notifications-${id}`}
                    />
                  </KindRow>
                  {categories[id] && SIGNIFICANCE[id] ? <SignificanceRow id={id} /> : null}
                </React.Fragment>
              );
            })
          : null}

        {availability.showCategories ? (
          <Txt tone="secondary" style={styles.footnote} testID="settings-notifications-footnote">
            {t('notifications.settings.offFootnote')}
          </Txt>
        ) : null}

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
            <Txt tone="secondary" style={styles.privacyText}>
              {t('notifications.settings.privacyHint')}
            </Txt>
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
  significance: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  significanceText: {
    flex: 1,
  },
  footnote: {
    ...typography.label,
    textTransform: 'none',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  privacyText: {
    ...typography.label,
    textTransform: 'none',
  },
});
