import React, { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  FfiNotifyTiming,
  FfiProviderAction,
  FfiProviderState_Tags,
  FfiPullTrigger,
  FfiSourceKind,
  FfiSourceScheme,
  settings,
  type FfiAccountScreenData,
} from 'veloqrs';

import { useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceKindKey } from '@/shared/app/source/sourceKindKey';
import { setLoginEntrySection } from '@/shared/app/loginEntrySection';
import { navigateTo } from '@/shared/app/navigation';
import { openAddSource } from '@/shared/app/openAddSource';
import { useAccountScreen } from '../hooks/useAccountScreen';
import { useGarminOffer } from '../hooks/useGarminOffer';
import { openGarminConnector } from '../lib/openGarminConnector';
import { SOURCE_KIND_ICON } from '../lib/sourceKindIcon';
import { providerStateText } from '../lib/providerState';
import { confirmRemoveSource, removalLines } from '../lib/sourceRemoval';
import { askThenRequestHealth } from '../lib/autobackup/healthNotice';
import { pullSources } from '@/shared/native/pullSources';
import { useOAuthLogin } from '@/features/auth';
import { parseScopes } from '@/features/auth/light';
import { useSwitchToApiKey } from '@/features/recording';
import { useUploadPermissionStore } from '@/features/recording/light';
import {
  APPLE_HEALTH_AVAILABLE,
  connectAppleHealth,
  disableAppleWellness,
  enableAppleWellness,
  isAppleWellnessOn,
  readAppleHealthIfEnabled,
  requestHealthConnectAccess,
} from '@/features/health';
import { formatDateTime } from '@/shared/format/format';
import { syncErrorLine } from '@/shared/format/syncErrorReason';
import { Button, InlineNotice, NavRow, SectionTitle, Txt } from '@/shared/ui';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { colors, darkColors, spacing, typography } from '@/theme';
import { SettingsCard } from './SettingsCard';
import { settingsStyles } from './settingsStyles';

/** A row's second line: the provider's state, then when it last answered. */
function rowLine(t: TFunction, state: string, lastReadAt: number | undefined): string {
  if (lastReadAt == null) return state;
  return t('sources.stateLastAnswered', { state, when: formatDateTime(lastReadAt * 1000) });
}

const SCHEME_KEY = {
  [FfiSourceScheme.Oauth]: 'sources.scheme.oauth',
  [FfiSourceScheme.ApiKey]: 'sources.scheme.apiKey',
  [FfiSourceScheme.PersonalKey]: 'sources.scheme.personalKey',
} as const satisfies Record<FfiSourceScheme, string>;

/** Garmin's screen is its connector; every other provider has a screen of its own. */
function openProvider(kind: FfiSourceKind): void {
  if (kind === FfiSourceKind.Garmin) openGarminConnector();
  else navigateTo({ pathname: '/source/[kind]', params: { kind: sourceKindKey(kind) } });
}

const EMPTY: FfiAccountScreenData = {
  providers: [],
  removed: [],
  addable: [],
  compare: { now: { rows: [], notify: FfiNotifyTiming.None }, adding: [] },
};

/** A failure of a source action, shown above the rows that started it. */
function SourceError({ error }: { error: string | null }) {
  return error ? (
    <InlineNotice testID="sources-error" tone="error" icon="alert-circle-outline" title={error} />
  ) : null;
}

/**
 * The library's providers, one row per kind: the ones it reads and the ones it
 * had, then the row that opens the add-a-source sheet while something can be
 * added. A row opens the provider's screen. `only` narrows the list to one kind.
 */
export function SourcesList({ only }: { only?: FfiSourceKind | undefined }) {
  const { t } = useTranslation();
  const { data } = useAccountScreen();
  const wanted = ({ kind }: { kind: FfiSourceKind }) => only === undefined || kind === only;
  const { providers, removed, addable } = data ?? EMPTY;
  const canAdd = addable.some(wanted);
  const { offer: garminOffer } = useGarminOffer();
  const linkInIntervals =
    garminOffer?.kind === 'linkInIntervals' && wanted({ kind: FfiSourceKind.Garmin });
  // A removed Garmin's screen is its connector, so it is connected again through the sheet.
  const openRemoved = (kind: FfiSourceKind) => {
    if (kind === FfiSourceKind.Garmin && addable.some((held) => held.kind === kind))
      openAddSource();
    else openProvider(kind);
  };
  const rows = [
    ...providers
      .filter(wanted)
      .map((provider) => (
        <NavRow
          key={provider.kind}
          icon={SOURCE_KIND_ICON[provider.kind]}
          title={t(provider.labelKey as never)}
          subtitle={rowLine(t, providerStateText(t, provider), provider.lastReadAt)}
          onPress={() => openProvider(provider.kind)}
          testID={`source-row-${sourceKindKey(provider.kind)}`}
        />
      )),
    ...removed
      .filter(wanted)
      .map((provider) => (
        <NavRow
          key={provider.kind}
          icon={SOURCE_KIND_ICON[provider.kind]}
          title={t(provider.labelKey as never)}
          subtitle={rowLine(t, t('sources.removed'), provider.lastReadAt)}
          onPress={() => openRemoved(provider.kind)}
          testID={`source-row-${sourceKindKey(provider.kind)}`}
        />
      )),
    ...(canAdd
      ? [
          <Row
            key="add"
            icon="plus"
            behaviour="act"
            onPress={openAddSource}
            accessibilityLabel={t('feed.emptyLibrary.addSource')}
            testID="sources-add"
          >
            <Txt style={settingsStyles.actionRowFill}>{t('feed.emptyLibrary.addSource')}</Txt>
          </Row>,
        ]
      : []),
  ];

  return (
    <View testID="sources-screen">
      {linkInIntervals ? (
        <InlineNotice
          testID="sources-link-intervals"
          tone="neutral"
          icon="link-variant"
          title={t('sources.linkIntervalsTitle')}
          detail={t('sources.linkIntervalsBody')}
        />
      ) : null}
      {rows.length > 0 ? (
        <>
          <SectionTitle level="group" style={settingsStyles.groupLabel}>
            {t('sources.title')}
          </SectionTitle>
          <SettingsCard>
            <RowGroup>{rows}</RowGroup>
          </SettingsCard>
        </>
      ) : null}
    </View>
  );
}

/**
 * One provider of the library: its state, how it signs in, when it last answered,
 * what it last failed with, and the moves it allows. Removing asks once, says how
 * its rides are held and keeps every one, and the session lives on whatever the library
 * still holds. Garmin's sign-in is the key field of its connector, so only the
 * removal of a source waiting for a key is offered here.
 */
export function SourceDetail({ kind }: { kind: FfiSourceKind }) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const removeSource = useAuthStore((s) => s.removeSource);
  const exitFilesMode = useAuthStore((s) => s.exitFilesMode);
  const authMethod = useAuthStore((s) => s.authMethod);
  const { switchToApiKey: switchKeySession, error: switchError } = useSwitchToApiKey();
  const { data, reload } = useAccountScreen();
  const [error, setError] = useState<string | null>(null);
  const { handleOAuthLogin, isLoading } = useOAuthLogin({ setError });
  const muted = isDark ? darkColors.textSecondary : colors.textSecondary;

  const [wellnessOn, setWellnessOn] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios' || kind !== FfiSourceKind.AppleHealth) return;
    // empty-on-error: a switch that cannot be read shows off.
    isAppleWellnessOn().then(setWellnessOn, () => undefined);
  }, [kind]);

  const toggleWellness = useCallback(
    (next: boolean) => {
      const done = next
        ? askThenRequestHealth(t, FfiSourceKind.AppleHealth, enableAppleWellness)
        : disableAppleWellness().then(() => true);
      done
        .then((ok) => {
          if (!ok) return;
          setWellnessOn(next);
          if (next) void readAppleHealthIfEnabled();
        })
        .catch((e: unknown) => setError(String(e)));
    },
    [t]
  );

  const allowAccess = useCallback(() => {
    const done =
      kind === FfiSourceKind.HealthConnect
        ? askThenRequestHealth(t, kind, requestHealthConnectAccess).then((granted) => {
            if (!granted) return;
            settings.addLibrarySource(FfiSourceKind.HealthConnect, null, null);
            pullSources(FfiPullTrigger.Connected, { askForRoutes: true });
          })
        : askThenRequestHealth(t, kind, connectAppleHealth).then(() => {
            pullSources(FfiPullTrigger.Connected);
          });
    done.catch((e: unknown) => setError(String(e))).finally(reload);
  }, [kind, reload, t]);

  const switchToApiKey = useCallback(() => {
    // Only a session holding an intervals.icu credential is signed out through
    // the switch, which deletes it. A Garmin session holds none, and its sign-out
    // would disconnect Garmin, so a session without a credential keeps the files exit.
    if (authMethod === 'oauth' || authMethod === 'apiKey') {
      void switchKeySession();
      return;
    }
    setLoginEntrySection('apiKey');
    void exitFilesMode();
  }, [authMethod, exitFilesMode, switchKeySession]);

  const provider = data?.providers.find((held) => held.kind === kind);
  const shown = provider ?? data?.removed.find((held) => held.kind === kind);
  if (!shown) return <SourceError error={error} />;

  const id = sourceKindKey(kind);
  const garmin = kind === FfiSourceKind.Garmin;
  const keyNeeded = provider?.state.tag === FfiProviderState_Tags.KeyNeeded;
  const allows = (action: FfiProviderAction) =>
    provider?.actions.includes(action) === true && (!garmin || keyNeeded);

  const hasActions =
    provider != null &&
    ((!garmin && allows(FfiProviderAction.Reconnect)) ||
      allows(FfiProviderAction.UseOauth) ||
      allows(FfiProviderAction.UseApiKey));

  const askRemove = () => {
    confirmRemoveSource(t, kind, () => {
      removeSource(kind)
        .catch((e: unknown) => setError(String(e)))
        .finally(reload);
    });
  };

  const signIn = () => {
    if (shown.scheme === FfiSourceScheme.ApiKey) switchToApiKey();
    else void handleOAuthLogin();
  };

  return (
    <View testID={`source-detail-${id}`}>
      <SourceError error={error ?? switchError} />
      <SettingsCard>
        <View style={styles.row}>
          <Text
            style={[styles.title, { color: isDark ? darkColors.textPrimary : colors.textPrimary }]}
          >
            {t(shown.labelKey as never)}
          </Text>
          <Text style={[styles.detail, { color: muted }]} testID={`source-state-${id}`}>
            {provider ? providerStateText(t, provider) : t('sources.removed')}
          </Text>
          {shown.scheme != null ? (
            <Text style={[styles.detail, { color: muted }]} testID={`source-scheme-${id}`}>
              {t(SCHEME_KEY[shown.scheme])}
            </Text>
          ) : null}
          {provider &&
          kind === FfiSourceKind.Intervals &&
          shown.scheme === FfiSourceScheme.Oauth ? (
            <GrantedScopes />
          ) : null}
          {shown.lastReadAt != null ? (
            <Text style={[styles.detail, { color: muted }]} testID={`source-success-${id}`}>
              {t('sources.lastSuccess', { when: formatDateTime(shown.lastReadAt * 1000) })}
            </Text>
          ) : null}
          {provider?.lastErrorReason ? (
            <Text style={[styles.detail, { color: muted }]} testID={`source-error-${id}`}>
              {syncErrorLine(t, kind, provider.lastErrorReason)}
            </Text>
          ) : null}
          {provider &&
          kind === FfiSourceKind.AppleHealth &&
          APPLE_HEALTH_AVAILABLE &&
          provider.state.tag !== FfiProviderState_Tags.Unavailable ? (
            <SwitchRow
              title={t('sources.wellnessTitle')}
              description={t('sources.wellnessDescription')}
              value={wellnessOn}
              onValueChange={toggleWellness}
              inset="none"
              testID="source-wellness-appleHealth"
            />
          ) : null}
          {hasActions ? (
            <View style={styles.actions}>
              {garmin || !allows(FfiProviderAction.Reconnect) ? null : keyNeeded ? (
                <Button
                  label={t('sources.signIn')}
                  variant="secondary"
                  size="sm"
                  disabled={isLoading}
                  onPress={signIn}
                  testID={`source-sign-in-${id}`}
                />
              ) : (
                <Button
                  label={t('sources.allowAccess')}
                  variant="primary"
                  size="sm"
                  onPress={allowAccess}
                  testID={`source-allow-${id}`}
                />
              )}
              {allows(FfiProviderAction.UseOauth) ? (
                <Button
                  label={t('sources.useOAuth')}
                  variant="secondary"
                  size="sm"
                  disabled={isLoading}
                  onPress={() => void handleOAuthLogin()}
                  testID="source-use-oauth-intervals"
                />
              ) : null}
              {allows(FfiProviderAction.UseApiKey) ? (
                <Button
                  label={t('sources.useApiKey')}
                  variant="secondary"
                  size="sm"
                  onPress={switchToApiKey}
                  testID="source-use-key-intervals"
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </SettingsCard>
      {provider && allows(FfiProviderAction.Remove) ? (
        <SettingsCard>
          <Row
            testID={`source-remove-${id}`}
            behaviour="act"
            onPress={askRemove}
            accessibilityLabel={t('sources.remove')}
          >
            <Txt tone="danger" style={settingsStyles.actionRowFill}>
              {t('sources.remove')}
            </Txt>
          </Row>
          <View style={styles.removal} testID={`source-removal-${id}`}>
            {removalLines(t, provider.removal).map((line) => (
              <Txt key={line} role="bodyCompact" tone="secondary">
                {line}
              </Txt>
            ))}
          </View>
        </SettingsCard>
      ) : null}
    </View>
  );
}

/** What the OAuth grant allows, one line per category with its level. */
function GrantedScopes() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const grantedScopes = useUploadPermissionStore((s) => s.grantedScopes);
  if (!grantedScopes) return null;
  const color = isDark ? darkColors.textSecondary : colors.textSecondary;
  const categoryNames: Record<string, string> = {
    ACTIVITY: t('settings.activities', 'Activities'),
    WELLNESS: t('navigation.wellness', 'Wellness'),
    CALENDAR: t('navigation.training', 'Calendar'),
    SETTINGS: t('settings.title', 'Settings'),
    CHATS: t('settings.scopeChats', 'Chats'),
    LIBRARY: t('settings.scopeLibrary', 'Library'),
  };
  return (
    <View testID="source-scopes-intervals" style={styles.scopes}>
      <Text style={[styles.detail, { color }]}>{t('settings.permissions', 'Permissions')}</Text>
      {[...parseScopes(grantedScopes)].map(([cat, level]) => (
        <Text key={cat} style={[styles.detail, { color }]}>
          {categoryNames[cat] ?? cat.charAt(0) + cat.slice(1).toLowerCase()}:{' '}
          {level === 'WRITE' ? t('settings.scopeWrite', 'Write') : t('settings.scopeRead', 'Read')}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { padding: spacing.md, gap: spacing.xs },
  title: { ...typography.body },
  detail: { ...typography.bodyCompact },
  scopes: { gap: spacing.xxs },
  removal: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.xxs },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
});
