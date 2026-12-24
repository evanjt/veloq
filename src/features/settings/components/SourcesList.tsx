import React, { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { sourceFailureNotice } from '@/features/settings/lib/sourceFailure';
import type { TFunction } from 'i18next';
import {
  FfiDataKind,
  FfiNotifyTiming,
  FfiProviderAction,
  FfiProviderState_Tags,
  FfiPullTrigger,
  FfiSourceKind,
  FfiSourceScheme,
  FfiUpdateTiming,
  settings,
  type FfiAccountScreenData,
  type FfiProvider,
} from 'veloqrs';

import { useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceKindKey } from '@/shared/app/source/sourceKindKey';
import { navigateTo } from '@/shared/app/navigation';
import { openAddSource } from '@/shared/app/openAddSource';
import { useAccountScreen } from '../hooks/useAccountScreen';
import { useGarminOffer } from '../hooks/useGarminOffer';
import { useIntervalsKeySwitch } from '../hooks/useIntervalsKeySwitch';
import { openGarminConnector } from '../lib/openGarminConnector';
import { SOURCE_KIND_ICON } from '../lib/sourceKindIcon';
import { providerStateText, providerWarns } from '../lib/providerState';
import { confirmRemoveSource, removalLines } from '../lib/sourceRemoval';
import { askThenRequestHealth } from '../lib/autobackup/healthNotice';
import { pullSources } from '@/shared/native/pullSources';
import { watchModuleBuilt } from '@/shared/native/garminWatch';
import { useOAuthLogin } from '@/features/auth';
import { parseScopes } from '@/features/auth/light';
import { UseApiKeyButton } from '@/features/recording';
import { useUploadPermissionStore } from '@/features/recording/light';
import {
  APPLE_HEALTH_AVAILABLE,
  appleHealthFirstReadEmpty,
  connectAppleHealth,
  disableAppleWellness,
  enableAppleWellness,
  healthConnectHistoryHeld,
  isAppleWellnessOn,
  readAppleHealthIfEnabled,
  requestHealthConnectAccess,
} from '@/features/health';
import { formatDateTime } from '@/shared/format/format';
import { SOURCE_NAME_KEY, syncErrorLine } from '@/shared/format/syncErrorReason';
import { Button, InlineNotice, NavRow, SectionTitle, Txt } from '@/shared/ui';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { colors, darkColors, spacing, typography } from '@/theme';
import { SettingsCard, SettingsNotice } from './SettingsCard';
import { settingsStyles } from './settingsStyles';

/** A row's second line: the provider's state, then when it last answered. */
function rowLine(t: TFunction, state: string, lastReadAt: number | undefined): string {
  if (lastReadAt == null) return state;
  return t('sources.stateLastAnswered', { state, when: formatDateTime(lastReadAt * 1000) });
}

/**
 * A provider row's second line. One that waits on the athlete says what to do in place of
 * when it last answered.
 */
function providerLine(t: TFunction, provider: FfiProvider): string {
  const line = stateLine(t, provider);
  return provider.account ? t('sources.accountLine', { account: provider.account, line }) : line;
}

function stateLine(t: TFunction, provider: FfiProvider): string {
  const state = providerStateText(t, provider);
  switch (provider.state.tag) {
    case FfiProviderState_Tags.KeyNeeded:
      return t('sources.keyNeededLine', { state });
    case FfiProviderState_Tags.AccessNeeded:
      return t('sources.accessNeededLine', { state });
    default:
      return rowLine(t, state, provider.lastReadAt);
  }
}

const SCHEME_KEY = {
  [FfiSourceScheme.Oauth]: 'sources.scheme.oauth',
  [FfiSourceScheme.ApiKey]: 'sources.scheme.apiKey',
  [FfiSourceScheme.PersonalKey]: 'sources.scheme.personalKey',
} as const satisfies Record<FfiSourceScheme, string>;

/**
 * The nouns a source page names its data by, in the order it names them. A kind
 * with no noun is kept in the library and not named on the page.
 */
const BRINGS_NOUNS = [
  { kinds: [FfiDataKind.Activities], key: 'sources.brings.activities' },
  { kinds: [FfiDataKind.Wellness], key: 'sources.brings.wellness' },
  { kinds: [FfiDataKind.Fitness], key: 'sources.brings.fitness' },
  { kinds: [FfiDataKind.Calendar], key: 'sources.brings.calendar' },
  { kinds: [FfiDataKind.Profile, FfiDataKind.SportSettings], key: 'sources.brings.profile' },
] as const;

/** Only a source that reads something has a line for when it updates. */
const UPDATES_KEY: Partial<Record<FfiUpdateTiming, string>> = {
  [FfiUpdateTiming.Push]: 'sources.updateWhen.push',
  [FfiUpdateTiming.Open]: 'sources.updateWhen.open',
  [FfiUpdateTiming.Pull]: 'sources.updateWhen.pull',
};

/** The line naming what a source brings, or null when none of it has a noun. */
function bringsText(t: TFunction, brings: FfiDataKind[]): string | null {
  const things = BRINGS_NOUNS.filter(({ kinds }) =>
    kinds.some((kind) => brings.includes(kind))
  ).map(({ key }) => t(key as never) as string);
  return things.length > 0 ? t('sources.whatItBrings', { things: things.join(', ') }) : null;
}

/** The line saying when a source updates the library, or null when nothing reads it. */
function updatesText(t: TFunction, updates: FfiUpdateTiming): string | null {
  const key = UPDATES_KEY[updates];
  return key ? t('sources.updates', { when: t(key as never) as string }) : null;
}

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

/** What names a provider in the overlap line: its account, else the kind's name. */
function overlapName(t: TFunction, data: FfiAccountScreenData, kind: FfiSourceKind): string {
  const held = data.providers.find((provider) => provider.kind === kind);
  return held?.account ?? (t(SOURCE_NAME_KEY[kind] as never) as string);
}

/**
 * A failure of a source action, shown above the rows that started it. On a page it takes the
 * page's inset; `inCard` is for a notice inside a card, which already insets it.
 */
function SourceError({ error, inCard = false }: { error: string | null; inCard?: boolean }) {
  if (!error) return null;
  const notice = (
    <InlineNotice testID="sources-error" tone="error" icon="alert-circle-outline" title={error} />
  );
  return inCard ? notice : <SettingsNotice testID="sources-error-frame">{notice}</SettingsNotice>;
}

/**
 * The library's providers, one row per kind: the ones it reads and the ones it
 * had, then the row that opens the add-a-source sheet while something can be
 * added. A row opens the provider's screen. `only` narrows the list to one kind.
 */
export function SourcesList({ only }: { only?: FfiSourceKind | undefined }) {
  const { data } = useAccountScreen();
  const { offer: garminOffer } = useGarminOffer();
  return (
    <SourcesListView
      data={data}
      only={only}
      linkInIntervals={garminOffer?.kind === 'linkInIntervals'}
    />
  );
}

/** The list as the engine's account read describes it, drawn the same wherever it comes from. */
export function SourcesListView({
  data,
  only,
  linkInIntervals: offered = false,
}: {
  data: FfiAccountScreenData | undefined;
  only?: FfiSourceKind | undefined;
  linkInIntervals?: boolean;
}) {
  const { t } = useTranslation();
  const wanted = ({ kind }: { kind: FfiSourceKind }) => only === undefined || kind === only;
  const { providers, removed, addable, overlap } = data ?? EMPTY;
  const canAdd = addable.some(wanted);
  const linkInIntervals = offered && wanted({ kind: FfiSourceKind.Garmin });
  // A removed source the sheet can add is connected again through it, with every
  // way in that kind offers. Any other opens its own screen.
  const openRemoved = (kind: FfiSourceKind) => {
    if (addable.some((held) => held.kind === kind)) openAddSource();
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
          subtitle={providerLine(t, provider)}
          tone={providerWarns(provider) ? 'warning' : undefined}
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
          subtitle={t('sources.removedKeeps')}
          onPress={() => openRemoved(provider.kind)}
          testID={`source-row-${sourceKindKey(provider.kind)}`}
        />
      )),
    ...(wanted({ kind: FfiSourceKind.Garmin }) && watchModuleBuilt()
      ? [
          <NavRow
            key="garmin-watch"
            icon="watch-variant"
            title={t('garminWatch.title')}
            onPress={() => navigateTo('/garmin-watch')}
            testID="source-row-garmin-watch"
          />,
        ]
      : []),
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
        <SettingsNotice testID="sources-link-intervals-frame">
          <InlineNotice
            testID="sources-link-intervals"
            tone="neutral"
            icon="link-variant"
            title={t('sources.linkIntervalsTitle')}
            detail={t('sources.linkIntervalsBody')}
          />
        </SettingsNotice>
      ) : null}
      {overlap && only === undefined && data ? (
        <SettingsNotice testID="sources-overlap-frame">
          <InlineNotice
            testID="sources-overlap"
            tone="neutral"
            icon="content-duplicate"
            title={t('sources.overlapTitle', {
              first: overlapName(t, data, FfiSourceKind.Intervals),
              second: overlapName(t, data, FfiSourceKind.Garmin),
            })}
            detail={t('sources.overlapBody')}
          />
        </SettingsNotice>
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
 * what it last failed with, what it brings and when it updates, and the moves it allows. Removing asks once, says how
 * its rides are held and keeps every one, and the session lives on whatever the library
 * still holds. Garmin's sign-in is the key field of its connector, so only its removal is
 * offered here. The page is always the status card, then the source's own controls as
 * `children`, then the removal with what it leaves.
 */
export function SourceDetail({ kind, children }: { kind: FfiSourceKind; children?: ReactNode }) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const removeSource = useAuthStore((s) => s.removeSource);
  const { switchToApiKey, keySheet } = useIntervalsKeySwitch();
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

  // Null until the phone has answered, and null again when it cannot say.
  const [historyHeld, setHistoryHeld] = useState<boolean | null>(null);
  useEffect(() => {
    if (kind !== FfiSourceKind.HealthConnect) return undefined;
    const check = () => {
      healthConnectHistoryHeld().then(setHistoryHeld, () => setHistoryHeld(null));
    };
    check();
    // The history grant is changed in the phone's settings, so it is read again on return.
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') check();
    });
    return () => subscription.remove();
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
        .catch((e: unknown) => setError(sourceFailureNotice(t, e)));
    },
    [t]
  );

  const allowAccess = useCallback(() => {
    // A permission the phone refuses is said so, once the athlete has answered the notice.
    const refusable = (request: () => Promise<boolean>) => async () => {
      const granted = await request();
      if (!granted) setError(t('sources.accessRefused'));
      return granted;
    };
    const done =
      kind === FfiSourceKind.HealthConnect
        ? askThenRequestHealth(t, kind, refusable(requestHealthConnectAccess)).then((granted) => {
            if (!granted) return;
            settings.addLibrarySource(FfiSourceKind.HealthConnect, null, null);
            pullSources(FfiPullTrigger.Connected, { askForRoutes: true });
          })
        : askThenRequestHealth(t, kind, connectAppleHealth).then(async () => {
            pullSources(FfiPullTrigger.Connected);
            // iOS never reports a refused read, so a first read that found nothing is the notice.
            if (await appleHealthFirstReadEmpty()) setError(t('sources.appleHealthEmpty'));
          });
    done.catch((e: unknown) => setError(sourceFailureNotice(t, e))).finally(reload);
  }, [kind, reload, t]);

  const provider = data?.providers.find((held) => held.kind === kind);
  const shown = provider ?? data?.removed.find((held) => held.kind === kind);
  const id = sourceKindKey(kind);
  // With no row for the kind there is nothing to describe, but the page's own content still
  // belongs on it: a connector opened for an athlete who has never added the source.
  if (!shown)
    return (
      <View testID={`source-detail-${id}`}>
        <SourceError error={error} />
        {children}
      </View>
    );

  const brings = provider ? bringsText(t, provider.brings) : null;
  const updates = provider ? updatesText(t, provider.updates) : null;
  const garmin = kind === FfiSourceKind.Garmin;
  // Both health stores remove a deleted workout the same way, so both pages say so.
  const healthStore = kind === FfiSourceKind.HealthConnect || kind === FfiSourceKind.AppleHealth;
  const keyNeeded = provider?.state.tag === FfiProviderState_Tags.KeyNeeded;
  const allows = (action: FfiProviderAction) =>
    provider?.actions.includes(action) === true &&
    (!garmin || keyNeeded || action === FfiProviderAction.Remove);

  const hasActions =
    provider != null &&
    ((!garmin && allows(FfiProviderAction.Reconnect)) ||
      allows(FfiProviderAction.UseOauth) ||
      allows(FfiProviderAction.UseApiKey));

  const askRemove = () => {
    // Only the intervals.icu source ends Veloq's access at intervals.icu, and
    // only an OAuth one holds a token to end.
    const endRemoteAccess =
      kind === FfiSourceKind.Intervals && shown.scheme === FfiSourceScheme.Oauth;
    confirmRemoveSource(
      t,
      kind,
      () => {
        removeSource(kind, { endRemoteAccess })
          .then(({ remoteAccessEnded }) => {
            if (!remoteAccessEnded) setError(t('sources.removeAccessNotEnded'));
          })
          .catch((e: unknown) => setError(sourceFailureNotice(t, e)))
          .finally(reload);
      },
      endRemoteAccess
    );
  };

  const signIn = () => {
    if (shown.scheme === FfiSourceScheme.ApiKey) switchToApiKey();
    else void handleOAuthLogin();
  };

  return (
    <View testID={`source-detail-${id}`}>
      <SourceError error={error} />
      {keySheet}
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
          {provider?.account ? (
            <Text style={[styles.detail, { color: muted }]} testID={`source-account-${id}`}>
              {provider.account}
            </Text>
          ) : null}
          {shown.scheme != null ? (
            <Text style={[styles.detail, { color: muted }]} testID={`source-scheme-${id}`}>
              {t(SCHEME_KEY[shown.scheme])}
            </Text>
          ) : null}
          {brings ? (
            <Text style={[styles.detail, { color: muted }]} testID={`source-brings-${id}`}>
              {brings}
            </Text>
          ) : null}
          {updates ? (
            <Text style={[styles.detail, { color: muted }]} testID={`source-updates-${id}`}>
              {updates}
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
          {provider && kind === FfiSourceKind.HealthConnect && historyHeld === false ? (
            <Text style={[styles.detail, { color: muted }]} testID={`source-history-${id}`}>
              {t('sources.historyLimit')}
            </Text>
          ) : null}
          {provider && healthStore ? (
            <Text style={[styles.detail, { color: muted }]} testID={`source-delete-${id}`}>
              {t('sources.healthDeleteRemoves')}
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
                <UseApiKeyButton small onPress={switchToApiKey} testID="source-use-key-intervals" />
              ) : null}
            </View>
          ) : null}
        </View>
      </SettingsCard>
      {children}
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
