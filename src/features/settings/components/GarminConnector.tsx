import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { GarminKeyStatus } from 'veloqrs';

import { garminAutoSwapStoppedNotice } from '@/features/activity/light';
import { GarminKeySheet } from '@/features/auth';
import { useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { openExternal } from '@/shared/app/openExternal';
import { sourceFor } from '@/shared/app/source';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import { useAthlete } from '@/shared/app/useAthlete';
import { colors, darkColors, spacing, typography } from '@/theme';
import { Badge, Button, InlineNotice, StatusLine } from '@/shared/ui';
import { ExternalLinkRow } from '@/shared/ui/ExternalLinkRow';
import { RowDivider } from '@/shared/ui/RowGroup';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import {
  UseApiKeyButton,
  usePermissionUpgrade,
  useSwitchToApiKey,
  useWriteAccessMissing,
} from '@/features/recording';
import {
  GARMIN_FORUM_THREAD,
  GARMIN_KEY_PAGE,
  connectGarminKey,
  garminDuplicateWarning,
  onGarminConnectorChange,
  readGarminChoices,
  readGarminConnectorState,
  saveGarminFeed,
  saveGarminUpload,
  saveGarminAutoSwap,
  type GarminChoices,
  type GarminConnectorState,
} from '../lib/garmin/garminConnector';
import { useExperimental } from '../lib/experimental';
import { SettingsCard } from './SettingsCard';

const STATUS_KEY = {
  [GarminKeyStatus.Connected]: 'garmin.statusConnected',
  [GarminKeyStatus.Rejected]: 'garmin.statusRejected',
  [GarminKeyStatus.Malformed]: 'garmin.statusMalformed',
  [GarminKeyStatus.Unreachable]: 'garmin.statusUnreachable',
  [GarminKeyStatus.NoActivityAccess]: 'garmin.statusNoActivityAccess',
} as const;

/** What the device holds: the connector's state, and the choices kept beside the key. */
interface Held {
  state: GarminConnectorState;
  choices: GarminChoices;
}

async function readHeld(): Promise<Held> {
  const [state, choices] = await Promise.all([readGarminConnectorState(), readGarminChoices()]);
  return { state, choices };
}

/**
 * The Garmin connector: the athlete pastes their Personal key, it is kept in
 * the keychain and checked with Garmin, and intervals.icu's own Garmin
 * switches are read and linked to, never changed.
 */
export function GarminConnector() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const garminUpdateOn = useExperimental('garminUpdate');
  const { data: athlete } = useAthlete();
  const { upgradePermissions, error: upgradeError, offersApiKey } = usePermissionUpgrade();
  const apiKey = useSwitchToApiKey();
  const writeAccessMissing = useWriteAccessMissing();
  // With no intervals.icu account there are no Garmin switches to read, no write
  // permission to ask for and no copy of a ride to replace.
  const authMethod = useAuthStore((state) => state.authMethod);
  const links = sourceFor({ authMethod })?.links ?? null;
  // The intro and its forum thread are about intervals.icu's Garmin change, so they
  // are shown only while an intervals.icu account is connected.
  const { intervals: intervalsConnected } = useLibraryOrigin();

  const [connected, setConnected] = useState(false);
  const [keyNeeded, setKeyNeeded] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<GarminKeyStatus | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [feedOn, setFeedOn] = useState(true);
  const [uploadOn, setUploadOn] = useState(false);
  const [autoSwapOn, setAutoSwapOn] = useState(false);
  const [autoSwapStopped, setAutoSwapStopped] = useState('');
  const [showMore, setShowMore] = useState(false);

  const showHeld = useCallback(({ state, choices }: Held) => {
    setConnected(state === 'connected');
    setKeyNeeded(state === 'keyNeeded');
    setFeedOn(choices.feed);
    setUploadOn(choices.upload);
    setAutoSwapOn(choices.autoSwap);
    setAutoSwapStopped(choices.autoSwapStopped);
  }, []);

  /**
   * Reads the device again, so a switch or the connection shows what is held
   * after a save or a disconnect that did not finish. A read that fails as
   * well leaves the screen as it is.
   */
  const reloadHeld = useCallback(async () => {
    const held = await readHeld().catch(() => null);
    if (held) showHeld(held);
  }, [showHeld]);

  useEffect(() => {
    let live = true;
    void readHeld().then((held) => {
      if (live) showHeld(held);
    });
    return () => {
      live = false;
    };
  }, [showHeld]);

  // A removal made by the page around this one, or a connect elsewhere, changes what is held.
  useEffect(() => onGarminConnectorChange(() => void reloadHeld()), [reloadHeld]);

  const connect = useCallback(async (key: string) => {
    setChecking(true);
    setSaveFailed(false);
    try {
      const result = await connectGarminKey(key);
      setStatus(result);
      if (result === GarminKeyStatus.Connected) {
        setConnected(true);
        setKeyNeeded(false);
        setSheetOpen(false);
      }
    } catch {
      setSaveFailed(true);
    } finally {
      setChecking(false);
    }
  }, []);

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
    setStatus(null);
    setSaveFailed(false);
  }, []);

  const changeFeed = useCallback(
    async (value: boolean) => {
      setFeedOn(value);
      try {
        if ((await saveGarminFeed(value)) === false) await reloadHeld();
      } catch {
        await reloadHeld();
      }
    },
    [reloadHeld]
  );

  const changeUpload = useCallback(
    async (value: boolean) => {
      if (value && writeAccessMissing) {
        const { granted } = await upgradePermissions();
        if (!granted) return;
      }
      setUploadOn(value);
      try {
        if ((await saveGarminUpload(value)) === false) await reloadHeld();
      } catch {
        await reloadHeld();
      }
    },
    [writeAccessMissing, upgradePermissions, reloadHeld]
  );

  const changeAutoSwap = useCallback(
    async (value: boolean) => {
      if (value && writeAccessMissing) {
        const { granted } = await upgradePermissions();
        if (!granted) return;
      }
      setAutoSwapOn(value);
      if (value) setAutoSwapStopped('');
      try {
        if ((await saveGarminAutoSwap(value)) === false) await reloadHeld();
      } catch {
        await reloadHeld();
      }
    },
    [writeAccessMissing, upgradePermissions, reloadHeld]
  );

  const warn = garminDuplicateWarning({
    syncsActivities: athlete?.garminSyncsActivities,
    uploadOn,
  });
  const autoSwapNotice = garminUpdateOn && autoSwapStopped !== '';
  const hasNotice = autoSwapNotice || warn;
  const secondary = { color: palette.textSecondary };
  const failure = saveFailed
    ? 'garmin.statusSaveFailed'
    : status !== null && status !== GarminKeyStatus.Connected
      ? STATUS_KEY[status]
      : null;
  const permissionFailure = upgradeError;
  // More options holds only what is behind it: the experiment, a failed permission or an offered key.
  const hasMoreOptions = garminUpdateOn || permissionFailure !== null || offersApiKey;

  return (
    <SettingsCard>
      {intervalsConnected && !connected ? (
        <>
          <View style={styles.content}>
            <Text style={[styles.text, secondary]}>{t('garmin.intro')}</Text>
            <ExternalLinkRow
              url={GARMIN_FORUM_THREAD}
              label={t('garmin.readMore')}
              icon="open-in-new"
              testID="garmin-read-more"
            />
          </View>
          <RowDivider />
        </>
      ) : null}
      {connected ? null : (
        <View style={styles.content}>
          {keyNeeded ? (
            <StatusLine tone="info" message={t('garmin.keyNeeded')} testID="garmin-key-needed">
              <Text style={{ color: palette.textPrimary }}>{t('garmin.keyNeeded')}</Text>
              <Text style={[styles.text, secondary]}>{t('garmin.keyNeededHint')}</Text>
            </StatusLine>
          ) : null}
          <Button
            label={t('login.startGarmin')}
            onPress={() => setSheetOpen(true)}
            testID="garmin-add-key"
          />
        </View>
      )}
      {connected ? (
        <>
          <RowDivider />
          <SwitchRow
            title={t('garmin.feedTitle')}
            description={
              intervalsConnected ? t('garmin.feedHintIntervals') : t('garmin.feedHint')
            }
            value={feedOn}
            onValueChange={(value) => void changeFeed(value)}
            testID="garmin-feed-switch"
          />
          {intervalsConnected ? (
            <>
              {hasNotice ? (
                <>
                  <RowDivider />
                  {autoSwapNotice ? (
                    <View style={styles.content}>
                      <InlineNotice
                        tone="warning"
                        icon="alert-outline"
                        title={t('garmin.autoSwapStoppedTitle')}
                        detail={t(garminAutoSwapStoppedNotice(autoSwapStopped).key)}
                        testID="garmin-auto-swap-stopped"
                      />
                    </View>
                  ) : null}
                  {warn ? (
                    <View style={styles.content}>
                      <InlineNotice
                        tone="warning"
                        icon="alert-outline"
                        title={t('garmin.duplicateTitle')}
                        detail={t('garmin.duplicateDetail')}
                        testID="garmin-duplicate-warning"
                      />
                      {links ? (
                        <ExternalLinkRow
                          url={links.connections}
                          label={t('garmin.openConnections')}
                          icon="open-in-new"
                          testID="garmin-open-connections"
                        />
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : null}
              {hasMoreOptions ? (
                <>
                  <RowDivider />
                  <View style={styles.content}>
                    <Button
                      label={t('garmin.moreOptions')}
                      variant="ghost"
                      onPress={() => setShowMore((open) => !open)}
                      expanded={showMore}
                      testID="garmin-more-options"
                    />
                  </View>
                </>
              ) : null}
            </>
          ) : null}
          {showMore && intervalsConnected && hasMoreOptions ? (
            <>
              {garminUpdateOn ? (
                <SwitchRow
                  title={t('garmin.uploadTitle')}
                  description={t('garmin.uploadHint')}
                  value={uploadOn}
                  onValueChange={(value) => void changeUpload(value)}
                  testID="garmin-upload-switch"
                />
              ) : null}
              {garminUpdateOn ? (
                <SwitchRow
                  title={t('garmin.autoSwapTitle')}
                  description={t('garmin.autoSwapHint')}
                  value={autoSwapOn}
                  onValueChange={(value) => void changeAutoSwap(value)}
                  accessory={
                    <Badge
                      testID="garmin-auto-swap-experimental"
                      tone="neutral"
                      size="sm"
                      text={t('common.experimental')}
                      isDark={isDark}
                    />
                  }
                  testID="garmin-auto-swap-switch"
                />
              ) : null}
              {permissionFailure !== null || offersApiKey ? (
                <View style={styles.content}>
                  {permissionFailure !== null ? (
                    <StatusLine
                      tone="error"
                      message={permissionFailure}
                      testID="garmin-permission-failure"
                    >
                      <Text style={{ color: palette.textPrimary }}>{permissionFailure}</Text>
                    </StatusLine>
                  ) : null}
                  {offersApiKey ? (
                    <UseApiKeyButton
                      onPress={apiKey.switchToApiKey}
                      small
                      testID="garmin-use-api-key"
                    />
                  ) : null}
                  {apiKey.keySheet}
                </View>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      <GarminKeySheet
        visible={sheetOpen}
        title={t('login.startGarmin')}
        busy={checking}
        error={failure === null ? null : t(failure)}
        onSubmit={(key) => void connect(key)}
        onDismiss={closeSheet}
        dismissLabel={t('common.cancel')}
        submitLabel={t('garmin.connect')}
        onOpenKeyPage={() => void openExternal(GARMIN_KEY_PAGE)}
      />
    </SettingsCard>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  text: {
    ...typography.bodyCompact,
  },
});
