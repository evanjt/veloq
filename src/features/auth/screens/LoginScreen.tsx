import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import type { ScrollView } from 'react-native';
import { Platform, View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { FfiSourceKind } from 'veloqrs';
import { useQueryClient } from '@tanstack/react-query';

import {
  Button,
  Card,
  CollapsibleSection,
  InlineNotice,
  ScreenSafeAreaView,
  ScreenScrollView,
  SectionTitle,
  TextLink,
  TextSeparator,
  Txt,
  useLargeText,
} from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { openExternal } from '@/shared/app/openExternal';
import { takeLoginEntrySection } from '@/shared/app/loginEntrySection';
import type { RoutePath } from '@/shared/app/navigation';
import { setPostEntryRoute } from '@/shared/app/postEntryRoute';
import { setPendingGarminSetup } from '@/shared/app/pendingGarminSetup';
import { VELOQ_PRIVACY_URL } from '@/shared/app/supportLinks';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import { useTheme } from '@/shared/app';
import { clearAccountData } from '@/shared/storage';
import { GARMIN_KEY_PAGE, RestoreChooser, useDebugStore } from '@/features/settings';
import {
  useAuthStore,
  INTERVALS_URLS,
  demoEntryAction,
  confirmAccountChange,
  useApiKeyLogin,
  useGarminLogin,
  useOAuthLogin,
  useApiKeyPrefill,
  useSessionExpiryNotice,
  LanguagePicker,
  StartTiles,
  ApiKeyLoginForm,
  GarminKeySheet,
  SessionExpiredNotice,
} from '@/features/auth';
import type { StartTile } from '@/features/auth';
import { installedStore, platformStore, readStartRows } from '@/features/auth/lib/startComparison';
import { connectStoreAfterEntry } from '@/features/auth/lib/connectHealthSource';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

// Written as `testID:` entries so the Maestro id guard can read each id.
const TILE_TEST_ID = {
  record: { testID: 'login-record-start-button' },
  intervals: { testID: 'login-oauth-button' },
  store: { testID: 'login-store-start-button' },
  garmin: { testID: 'login-garmin-start-button' },
  local: { testID: 'login-start-without-account-button' },
} as const;

function LoginScreenContent() {
  const { t } = useTranslation();
  const { isDark, colors: themeColors } = useTheme();
  const largeText = useLargeText();
  const enterDemoMode = useAuthStore((state) => state.enterDemoMode);
  const enterFilesMode = useAuthStore((state) => state.enterFilesMode);
  const libraryOpening = useEngineStatus((s) => s.libraryOpening);
  const queryClient = useQueryClient();
  const resetSyncDateRange = useSyncDateRange((state) => state.reset);
  const [showRestore, setShowRestore] = useState(false);
  // A section a row or a sign-out named opens with the other ways shown, and
  // the Garmin key sheet opens when it is the one named.
  const [entrySection] = useState(() => takeLoginEntrySection());
  const [garminSheetOpen, setGarminSheetOpen] = useState(entrySection === 'garmin');
  const [otherWaysOpen, setOtherWaysOpen] = useState(entrySection === 'apiKey');
  // What each start brings, from the engine's comparison.
  // An Android phone lists the health store start once it has said it has Health Connect.
  const [store, setStore] = useState<FfiSourceKind | undefined>(platformStore);
  useEffect(() => {
    // empty-on-error: a phone whose store cannot be read is offered no store start.
    installedStore().then(setStore, () => setStore(undefined));
  }, []);
  const readStarts = useEngineRead([], [store]);
  const startRows = useMemo(() => readStarts(() => readStartRows(store)), [store, readStarts]);

  // A card-level error (OAuth, demo, a failed start) sits at the top of the card.
  // A refused key or Garmin key sits beside its own field instead.
  const [error, setError] = useState<string | null>(null);
  const [apiKeyError, setApiKeyError] = useState<string | null>(null);
  const [garminError, setGarminError] = useState<string | null>(null);

  // The notice sits at the top of the card and the connect button far below
  // it, so a refusal lands out of sight unless the screen scrolls back to it.
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (error) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [error]);

  // An expired session is not a failed login, so it never takes the red slot.
  // The two do not stack either: whichever arrived last is the one on screen.
  const [sessionNotice, dismissSessionNotice] = useSessionExpiryNotice();
  const prefillApiKey = useApiKeyPrefill(sessionNotice);

  // The key a rejected session left behind sits behind the row, so the row opens
  // for it. Taken while rendering, once per key, so a collapse stays collapsed.
  const [openedForKey, setOpenedForKey] = useState<string | null>(null);
  if (prefillApiKey && prefillApiKey !== openedForKey) {
    setOpenedForKey(prefillApiKey);
    setOtherWaysOpen(true);
  }

  const reportError = useCallback(
    (message: string | null) => {
      if (message) {
        dismissSessionNotice();
        // A sign-in that failed has not set anything up, so no key sheet is owed.
        void setPendingGarminSetup(false);
      }
      setError(message);
    },
    [dismissSessionNotice]
  );
  const reportApiKeyError = useCallback(
    (message: string | null) => {
      if (message) dismissSessionNotice();
      setApiKeyError(message);
    },
    [dismissSessionNotice]
  );
  const reportGarminError = useCallback(
    (message: string | null) => {
      if (message) dismissSessionNotice();
      setGarminError(message);
    },
    [dismissSessionNotice]
  );

  const { handleApiKeyLogin, isApiKeyLoading, queuedMessage, discardQueuedKey } = useApiKeyLogin({
    setError: reportApiKeyError,
  });
  const { handleOAuthLogin, isLoading } = useOAuthLogin({
    setError: reportError,
    discardQueuedKey,
  });
  const { handleGarminLogin, isGarminLoading } = useGarminLogin({
    setError: reportGarminError,
  });

  const handleTryDemo = async () => {
    // Warn before destroying a real account's cached data. Engine holds at
    // most one account at a time, so leftover real-user data has to be
    // wiped before demo can populate. Same dialog as account-switch on login.
    // A backup restored from this screen leaves a library no credential names,
    // so the count is what stands between it and the demo fixtures. The engine
    // is closed here by design and a closed handle reports no activities, so
    // the count comes from the library rather than from the handle.
    if ((await demoEntryAction()) === 'confirm-then-wipe') {
      const proceed = await confirmAccountChange();
      // A refusal drops a key queued offline, as a refused sign-in does.
      if (!proceed) {
        await discardQueuedKey();
        return;
      }
    }
    // A wipe that could not run now says so rather than resolving, and demo
    // mode must not open over a library that is still there: that is how the
    // Demo Mode banner came to be drawn over an athlete's own rides.
    try {
      await clearAccountData(queryClient);
    } catch (error) {
      console.warn('[Login] Demo entry could not wipe the library:', error);
      reportError(t('alerts.failedToClear'));
      return;
    }
    resetSyncDateRange();
    // The root layout takes the athlete in once the library's identity is settled.
    enterDemoMode();
  };

  // A library filled from files has no account to wipe or adopt, so entering it
  // asks nothing and clears nothing: whatever is on the device stays as it is.
  const handleFilesEntry = (route: RoutePath) => {
    setPostEntryRoute(route);
    enterFilesMode();
  };

  const storeRow = startRows.find((row) => row.store !== undefined);
  const handleStoreStart = () => {
    if (!storeRow?.store) return;
    enterFilesMode();
    void connectStoreAfterEntry(t, storeRow.store);
  };

  // What one start brings and when it alerts, read aloud with its tile.
  const tileHint = (row: (typeof startRows)[number]) =>
    [
      t('login.compareBrings', { kinds: row.kindKeys.map((key) => t(key)).join(', ') }),
      row.writeKey ? t(row.writeKey) : null,
      t(row.notifyKey),
    ]
      .filter(Boolean)
      .join(' ');

  const setExperimentalFeature = useDebugStore((s) => s.setExperimentalFeature);
  const handleWatchStart = () => {
    void setExperimentalFeature('usbWatch', true);
    handleFilesEntry('/watch-import');
  };

  const handleCreateAccount = () => {
    void openExternal(INTERVALS_URLS.signup);
  };

  const handleOpenVeloqPrivacy = () => {
    void openExternal(VELOQ_PRIVACY_URL);
  };

  const handleOpenIntervalsPrivacy = () => {
    void openExternal(INTERVALS_URLS.privacyPolicy);
  };

  const handleOpenIntervalsTerms = () => {
    void openExternal(INTERVALS_URLS.termsOfService);
  };

  const handleOpenDeveloperSettings = useCallback(() => {
    void openExternal(INTERVALS_URLS.developerSettings);
  }, []);

  // Plain intervals.icu sign-in owes no Garmin key sheet; the combined start does.
  const handleIntervalsStart = useCallback(() => {
    void setPendingGarminSetup(false).then(handleOAuthLogin);
  }, [handleOAuthLogin]);

  const handleSetUpBoth = useCallback(() => {
    void setPendingGarminSetup(true).then(handleOAuthLogin);
  }, [handleOAuthLogin]);

  const handleOpenGarminKeyPage = useCallback(() => {
    void openExternal(GARMIN_KEY_PAGE);
  }, []);

  // One tile for each start in the engine's table, so none is drawn without a start.
  const busy = isLoading || isApiKeyLoading;
  const tileFor = (row: (typeof startRows)[number]): StartTile => {
    const base = {
      id: row.id,
      testID: TILE_TEST_ID[row.id].testID,
      hint: tileHint(row),
      disabled: busy,
    };
    switch (row.id) {
      case 'record':
        return {
          ...base,
          label: t('login.startRecord'),
          icon: 'record-circle-outline',
          onPress: () => handleFilesEntry('/record'),
        };
      case 'intervals':
        return {
          ...base,
          label: isLoading ? t('login.connecting') : t('login.loginWithIntervals'),
          icon: 'login',
          loading: isLoading,
          onPress: handleIntervalsStart,
        };
      case 'store':
        return {
          ...base,
          label: t('login.startStore', { store: t(row.storeKey ?? 'login.compareStoreTitle') }),
          icon: 'heart-pulse',
          onPress: handleStoreStart,
        };
      case 'garmin':
        return {
          ...base,
          label: t('login.startGarmin'),
          icon: 'key-outline',
          disabled: busy || isGarminLoading,
          onPress: () => setGarminSheetOpen(true),
        };
      default:
        return {
          ...base,
          label: t('login.startWithoutAccount'),
          icon: 'file-import-outline',
          onPress: () => handleFilesEntry('/import-collection?pick=1'),
        };
    }
  };
  // The watch is not in the engine's table: it is an experimental start the athlete's own tap turns on.
  const tiles = startRows.map(tileFor);
  if (Platform.OS === 'android') {
    tiles.push({
      id: 'watch',
      testID: 'login-watch-start-button',
      hint: t('login.watchBrings'),
      disabled: busy,
      label: t('login.startWatch'),
      icon: 'watch-variant',
      onPress: handleWatchStart,
    });
  }

  return (
    <ScreenSafeAreaView testID="login-screen">
      <ScreenScrollView ref={scrollRef} contentContainerStyle={styles.scrollContent}>
        <LanguagePicker />

        {/* Equal spacers above and below the content centre it under the picker. */}
        <View style={styles.centringSpace} />

        {/* Logo/Header */}
        <View style={styles.header}>
          <SectionTitle level="screen" align="center" style={styles.title}>
            {t('login.title')}
          </SectionTitle>
          <Txt tone="secondary">{t('login.subtitle')}</Txt>
        </View>

        {/* The demo first, then every start, the other ways behind one row */}
        <View style={styles.frame}>
          <Card variant="flat">
            {sessionNotice ? <SessionExpiredNotice notice={sessionNotice} /> : null}

            {error && !sessionNotice ? (
              <InlineNotice
                testID="login-error-text"
                tone="error"
                icon="alert-circle-outline"
                title={error}
                style={styles.notice}
              />
            ) : null}

            {libraryOpening && !error ? (
              <InlineNotice
                testID="login-upgrading-text"
                tone="neutral"
                icon="database-sync-outline"
                title={t('login.upgradingLibrary')}
                style={styles.notice}
              />
            ) : null}

            {queuedMessage ? (
              <InlineNotice
                testID="login-queued-text"
                tone="neutral"
                icon="cloud-off-outline"
                title={queuedMessage}
                action={
                  <Button
                    testID="login-discard-queued-key"
                    label={t('recording.discard')}
                    variant="ghost"
                    size="sm"
                    onPress={discardQueuedKey}
                  />
                }
                style={styles.notice}
              />
            ) : null}

            <Button
              testID="login-demo-button"
              label={t('login.tryDemo', { defaultValue: 'Try demo' })}
              onPress={handleTryDemo}
              disabled={isLoading || isApiKeyLoading}
              icon="play-circle-outline"
            />
            <Text style={[styles.demoCaption, isDark && styles.textDark]}>
              {t('login.demoCaption')}
            </Text>

            <StartTiles tiles={tiles} />

            {/* Restore, the API key and Garmin: each enters a different way in */}
            <CollapsibleSection
              testID="login-other-ways-button"
              title={t('login.otherWays')}
              expanded={otherWaysOpen}
              onToggle={setOtherWaysOpen}
              icon="dots-horizontal"
              style={styles.otherWays}
            >
              {/* Restore comes first, as the athlete reads down the list */}
              <Button
                testID="login-restore-button"
                label={t('backup.restoreFromBackup', {
                  defaultValue: 'Restore from backup',
                })}
                variant="ghost"
                size="sm"
                onPress={() => setShowRestore((shown) => !shown)}
                disabled={isLoading || isApiKeyLoading}
                style={styles.restoreButton}
                icon="database-import-outline"
              />
              {showRestore ? (
                <View style={styles.restoreChooser}>
                  <RestoreChooser />
                </View>
              ) : null}

              <Button
                testID="login-both-button"
                label={t('login.startBoth')}
                variant="ghost"
                size="sm"
                onPress={handleSetUpBoth}
                disabled={isLoading || isApiKeyLoading || isGarminLoading}
                icon="link-variant"
                style={styles.restoreButton}
              />
              <Button
                testID="login-link-browser-button"
                label={t('login.importFromComputer')}
                variant="ghost"
                size="sm"
                onPress={() => handleFilesEntry('/linked-devices')}
                disabled={isLoading || isApiKeyLoading}
                icon="laptop"
                style={styles.restoreButton}
              />
              <Button
                testID="login-create-account-button"
                label={t('login.createAccount')}
                variant="ghost"
                size="sm"
                onPress={handleCreateAccount}
                icon="open-in-new"
                style={styles.restoreButton}
              />

              <ApiKeyLoginForm
                onLogin={handleApiKeyLogin}
                isLoading={isApiKeyLoading}
                disabled={isLoading}
                onOpenDeveloperSettings={handleOpenDeveloperSettings}
                prefillApiKey={prefillApiKey}
                error={apiKeyError}
              />
            </CollapsibleSection>
          </Card>
        </View>

        {/* Footer: the disclaimer, then one links row. The Veloq link and the intervals.icu group wrap as units. */}
        <View style={styles.disclaimerContainer}>
          <Text style={[styles.disclaimerText, isDark && styles.textSecondary]}>
            {t('login.disclaimer')}
          </Text>
          <View style={styles.linksRow}>
            <TextLink
              label={t('about.veloqPrivacy')}
              onPress={handleOpenVeloqPrivacy}
              size="caption"
            />
            <View
              style={[styles.intervalsLinks, largeText && styles.intervalsLinksWrap]}
              testID="login-intervals-links"
            >
              <Txt role="caption" tone="secondary">
                intervals.icu:
              </Txt>
              <TextLink
                label={t('login.privacyPolicy')}
                onPress={handleOpenIntervalsPrivacy}
                size="caption"
              />
              <TextSeparator
                mark="bar"
                style={[styles.linkSeparator, isDark && styles.textSecondary]}
              />
              <TextLink
                label={t('login.termsOfService')}
                onPress={handleOpenIntervalsTerms}
                size="caption"
              />
            </View>
          </View>
        </View>

        {/* Security note */}
        <View style={styles.securityNote}>
          <Icon name="shield-lock" size={iconSize.sm} color={themeColors.textSecondary} />
          <Txt role="caption" tone="secondary">
            {t('login.securityNote')}
          </Txt>
        </View>

        <View style={styles.centringSpace} />
      </ScreenScrollView>
      <GarminKeySheet
        visible={garminSheetOpen}
        title={t('login.useGarminOnly')}
        description={t('login.garminOnlyDescription')}
        busy={isGarminLoading}
        error={garminError}
        onSubmit={(key) => void handleGarminLogin(key)}
        onDismiss={() => {
          setGarminSheetOpen(false);
          setGarminError(null);
        }}
        dismissLabel={t('common.cancel')}
        submitLabel={t('login.garminOnlyConnect')}
        onOpenKeyPage={handleOpenGarminKeyPage}
      />
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    padding: layout.screenPadding,
  },
  centringSpace: {
    flexGrow: 1,
  },
  header: {
    alignItems: 'center',
    marginBottom: spacing.xl,
  },
  title: {
    marginBottom: spacing.xs,
  },
  textDark: {
    color: darkColors.textSecondary,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
  notice: {
    marginBottom: spacing.md,
  },
  frame: {
    marginBottom: spacing.md,
  },
  demoCaption: {
    ...typography.caption,
    marginTop: spacing.xs,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  otherWays: {
    marginTop: spacing.md,
  },
  restoreButton: {
    marginTop: spacing.sm,
  },
  restoreChooser: {
    marginTop: spacing.md,
  },
  disclaimerContainer: {
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  disclaimerText: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  linksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: spacing.md,
  },
  intervalsLinks: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  intervalsLinksWrap: {
    flexWrap: 'wrap',
  },
  linkSeparator: {
    color: colors.textSecondary,
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.md,
  },
});

export const LoginScreen = withScreenBoundary(LoginScreenContent, 'Login');
