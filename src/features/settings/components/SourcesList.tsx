import React, { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  FfiSourceKind,
  FfiSourceRun_Tags,
  FfiSourceScheme,
  settings,
  type FfiLibrarySourceEntry,
} from 'veloqrs';

import { useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import type { LibrarySourceKind } from '@/shared/app/storedSession';
import { setLoginEntrySection } from '@/shared/app/loginEntrySection';
import { navigateTo } from '@/shared/app/navigation';
import { openGarminConnector } from '../lib/openGarminConnector';
import { useOAuthLogin } from '@/features/auth';
import {
  APPLE_HEALTH_AVAILABLE,
  HEALTH_CONNECT_AVAILABLE,
  connectAppleHealth,
  disableAppleWellness,
  enableAppleWellness,
  healthConnectInstalled,
  isAppleWellnessOn,
  pullHealthConnect,
  requestHealthConnectAccess,
} from '@/features/health';
import { formatClockOrDate, formatDateTime } from '@/shared/format/format';
import { syncErrorLine } from '@/shared/format/syncErrorReason';
import { Button, InlineNotice } from '@/shared/ui';
import { confirmAction } from '@/shared/ui/dialog';
import { RowDivider } from '@/shared/ui/RowGroup';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { colors, darkColors, spacing, typography } from '@/theme';
import { SettingsCard } from './SettingsCard';

export const KIND_IDS: Record<FfiSourceKind, LibrarySourceKind> = {
  [FfiSourceKind.Intervals]: 'intervals',
  [FfiSourceKind.Garmin]: 'garmin',
  [FfiSourceKind.Files]: 'files',
  [FfiSourceKind.Phone]: 'phone',
  [FfiSourceKind.HealthConnect]: 'healthConnect',
  [FfiSourceKind.AppleHealth]: 'appleHealth',
};

// Health Connect is offered only while the build offers it: without its read permissions Android
// refuses the request, so the source cannot be connected. Apple Health is offered only while the
// build holds it in its availability constant.
function addableKinds(): FfiSourceKind[] {
  return [
    FfiSourceKind.Intervals,
    FfiSourceKind.Garmin,
    FfiSourceKind.Files,
    ...(HEALTH_CONNECT_AVAILABLE ? [FfiSourceKind.HealthConnect] : []),
    ...(APPLE_HEALTH_AVAILABLE ? [FfiSourceKind.AppleHealth] : []),
  ];
}

export function kindName(t: TFunction, kind: FfiSourceKind): string {
  switch (kind) {
    case FfiSourceKind.Intervals:
      return t('sources.kind.intervals');
    case FfiSourceKind.Garmin:
      return t('sources.kind.garmin');
    case FfiSourceKind.Files:
      return t('sources.kind.files');
    case FfiSourceKind.HealthConnect:
      return t('sources.kind.healthConnect');
    case FfiSourceKind.AppleHealth:
      return t('sources.kind.appleHealth');
    default:
      return t('sources.kind.phone');
  }
}

/**
 * The state a row shows: removed, or the run the engine reports for a connected
 * source. A source that is only idle reads as connected.
 */
function sourceState(t: TFunction, source: FfiLibrarySourceEntry): string {
  if (!source.enabled) return t('sources.removed');
  switch (source.run.tag) {
    case FfiSourceRun_Tags.Running:
      return t('sources.syncing');
    case FfiSourceRun_Tags.Paused:
      return t('sources.pausedUntil', {
        time: formatClockOrDate(source.run.inner.resumesAtMs),
      });
    default:
      return t('sources.connected');
  }
}

function readSources(): FfiLibrarySourceEntry[] {
  try {
    return settings.getLibrarySources() ?? [];
  } catch {
    return [];
  }
}

/**
 * Every source the library has had, with its state, how it signs in, when it last
 * answered and what it last failed with, and the moves each one allows: add,
 * switch how intervals.icu signs in, remove. Removing asks once and keeps every row
 * the source brought, and the session lives on whatever the library still holds.
 */
export function SourcesList() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const removeSource = useAuthStore((s) => s.removeSource);
  const exitFilesMode = useAuthStore((s) => s.exitFilesMode);
  const [sources, setSources] = useState(readSources);
  const [error, setError] = useState<string | null>(null);
  const { handleOAuthLogin, isLoading } = useOAuthLogin({ setError });
  const muted = isDark ? darkColors.textSecondary : colors.textSecondary;

  const [wellnessOn, setWellnessOn] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    // empty-on-error: a switch that cannot be read shows off.
    isAppleWellnessOn().then(setWellnessOn, () => undefined);
  }, []);

  // Health Connect is offered to add only on a phone that has it. Until the read answers yes, the
  // row stays out; a connected row is listed whatever the answer.
  const [healthConnectOnPhone, setHealthConnectOnPhone] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    // empty-on-error: a phone whose status cannot be read is offered no Health Connect row.
    healthConnectInstalled().then(setHealthConnectOnPhone, () => undefined);
  }, []);

  const toggleWellness = useCallback((next: boolean) => {
    const done = next ? enableAppleWellness() : disableAppleWellness().then(() => true);
    done
      .then((ok) => {
        if (ok) setWellnessOn(next);
      })
      .catch((e: unknown) => setError(String(e)));
  }, []);

  const reload = useCallback(() => setSources(readSources()), []);

  const addSource = useCallback(
    (kind: FfiSourceKind) => {
      if (kind === FfiSourceKind.Intervals) void handleOAuthLogin();
      else if (kind === FfiSourceKind.Garmin) openGarminConnector();
      else if (kind === FfiSourceKind.HealthConnect) {
        requestHealthConnectAccess()
          .then((granted) => {
            if (!granted) return;
            settings.addLibrarySource(FfiSourceKind.HealthConnect, null, null);
            reload();
            void pullHealthConnect();
          })
          .catch((e: unknown) => setError(String(e)));
      } else if (kind === FfiSourceKind.AppleHealth) {
        connectAppleHealth()
          .then((added) => {
            if (added) reload();
          })
          .catch((e: unknown) => setError(String(e)));
      } else navigateTo('/import-collection');
    },
    [handleOAuthLogin, reload]
  );

  const askRemove = useCallback(
    (kind: FfiSourceKind) => {
      const name = kindName(t, kind);
      confirmAction({
        title: t('sources.removeTitle', { name }),
        message: t('sources.removeMessage'),
        confirmLabel: t('sources.remove'),
        cancelLabel: t('common.cancel'),
        destructive: true,
        onConfirm: () => {
          removeSource(KIND_IDS[kind])
            .catch((e: unknown) => setError(String(e)))
            .finally(reload);
        },
      });
    },
    [removeSource, reload, t]
  );

  const useApiKey = useCallback(() => {
    setLoginEntrySection('apiKey');
    void exitFilesMode();
  }, [exitFilesMode]);

  const connected = sources.filter((s) => s.enabled);
  const missing = addableKinds().filter(
    (kind) =>
      !connected.some((s) => s.kind === kind) &&
      (kind !== FfiSourceKind.HealthConnect ||
        (Platform.OS === 'android' && healthConnectOnPhone)) &&
      (kind !== FfiSourceKind.AppleHealth || Platform.OS === 'ios')
  );

  return (
    <View testID="sources-screen">
      {error ? (
        <InlineNotice
          testID="sources-error"
          tone="error"
          icon="alert-circle-outline"
          title={error}
        />
      ) : null}
      {sources.length > 0 ? (
        <SettingsCard>
          {sources.map((source, index) => {
            const id = KIND_IDS[source.kind];
            const scheme =
              source.scheme === FfiSourceScheme.Oauth
                ? t('sources.scheme.oauth')
                : source.scheme === FfiSourceScheme.ApiKey
                  ? t('sources.scheme.apiKey')
                  : source.scheme === FfiSourceScheme.PersonalKey
                    ? t('sources.scheme.personalKey')
                    : null;
            return (
              <View key={id}>
                {index > 0 ? <RowDivider /> : null}
                <View style={styles.row} testID={`source-row-${id}`}>
                  <Text
                    style={[
                      styles.title,
                      { color: isDark ? darkColors.textPrimary : colors.textPrimary },
                    ]}
                  >
                    {kindName(t, source.kind)}
                  </Text>
                  <Text style={[styles.detail, { color: muted }]} testID={`source-state-${id}`}>
                    {sourceState(t, source)}
                  </Text>
                  {scheme ? (
                    <Text style={[styles.detail, { color: muted }]} testID={`source-scheme-${id}`}>
                      {scheme}
                    </Text>
                  ) : null}
                  {source.lastSuccessAt != null ? (
                    <Text style={[styles.detail, { color: muted }]} testID={`source-success-${id}`}>
                      {t('sources.lastSuccess', {
                        when: formatDateTime(source.lastSuccessAt * 1000),
                      })}
                    </Text>
                  ) : null}
                  {source.enabled && source.lastErrorReason ? (
                    <Text style={[styles.detail, { color: muted }]} testID={`source-error-${id}`}>
                      {syncErrorLine(t, source.kind, source.lastErrorReason)}
                    </Text>
                  ) : null}
                  {source.enabled &&
                  source.kind === FfiSourceKind.AppleHealth &&
                  APPLE_HEALTH_AVAILABLE ? (
                    <SwitchRow
                      title={t('sources.wellnessTitle')}
                      description={t('sources.wellnessDescription')}
                      value={wellnessOn}
                      onValueChange={toggleWellness}
                      inset="none"
                      testID="source-wellness-appleHealth"
                    />
                  ) : null}
                  {source.enabled ? (
                    <View style={styles.actions}>
                      {source.kind === FfiSourceKind.Intervals ? (
                        source.scheme === FfiSourceScheme.ApiKey ? (
                          <Button
                            label={t('sources.useOAuth')}
                            variant="secondary"
                            size="sm"
                            disabled={isLoading}
                            onPress={() => void handleOAuthLogin()}
                            testID="source-use-oauth-intervals"
                          />
                        ) : (
                          <Button
                            label={t('sources.useApiKey')}
                            variant="secondary"
                            size="sm"
                            onPress={useApiKey}
                            testID="source-use-key-intervals"
                          />
                        )
                      ) : null}
                      <Button
                        label={t('sources.remove')}
                        variant="destructive"
                        size="sm"
                        onPress={() => askRemove(source.kind)}
                        testID={`source-remove-${id}`}
                      />
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}
        </SettingsCard>
      ) : null}
      {missing.length > 0 ? (
        <SettingsCard>
          {missing.map((kind, index) => (
            <View key={kind}>
              {index > 0 ? <RowDivider /> : null}
              <View style={styles.row}>
                <Button
                  label={t('sources.add', { name: kindName(t, kind) })}
                  variant="secondary"
                  size="sm"
                  onPress={() => addSource(kind)}
                  testID={`source-add-${KIND_IDS[kind]}`}
                />
              </View>
            </View>
          ))}
        </SettingsCard>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { padding: spacing.md, gap: spacing.xs },
  title: { ...typography.body },
  detail: { ...typography.bodyCompact },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
});
