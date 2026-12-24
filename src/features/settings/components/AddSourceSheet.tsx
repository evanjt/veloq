import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { sourceFailureNotice } from '@/features/settings/lib/sourceFailure';
import { FfiDataKind, FfiPullTrigger, FfiSourceKind, FfiSourceScheme, settings } from 'veloqrs';

import { useOAuthLogin } from '@/features/auth';
import { connectAppleHealth, requestHealthConnectAccess } from '@/features/health';
import { useAuthStore } from '@/shared/app/AuthStore';
import { pullSources } from '@/shared/native/pullSources';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { sourceKindKey } from '@/shared/app/source/sourceKindKey';
import { InlineNotice, NavRow } from '@/shared/ui';
import { RowGroup } from '@/shared/ui/RowGroup';
import { SheetHeader } from '@/shared/ui/SheetHeader';
import { layout, spacing } from '@/theme';
import { useAccountScreen } from '../hooks/useAccountScreen';
import { useIntervalsKeySwitch } from '../hooks/useIntervalsKeySwitch';
import { askThenRequestHealth } from '../lib/autobackup/healthNotice';
import { openGarminConnector } from '../lib/openGarminConnector';
import { SOURCE_KIND_ICON } from '../lib/sourceKindIcon';

/** The kinds the sheet can offer: every kind but the phone, which is recorded rather than added. */
type AddableKind = Exclude<FfiSourceKind, FfiSourceKind.Phone>;

/** The line under each offered kind's name, saying what adding it brings. */
const DETAIL_KEY = {
  [FfiSourceKind.Intervals]: 'sources.addDetail.intervals',
  [FfiSourceKind.Garmin]: 'sources.addDetail.garmin',
  [FfiSourceKind.Files]: 'sources.addDetail.files',
  [FfiSourceKind.HealthConnect]: 'sources.addDetail.healthConnect',
  [FfiSourceKind.AppleHealth]: 'sources.addDetail.appleHealth',
} as const satisfies Record<AddableKind, string>;

/** The data the engine says a source adds that the sheet names, with the line for each. */
const BRINGS_KEY = {
  [FfiDataKind.Calendar]: 'sources.addBrings.calendar',
  [FfiDataKind.RemotePush]: 'sources.addBrings.push',
} as const;

/**
 * The kinds of source the engine's account screen read says can be added, each
 * starting its own connect flow. A kind that opens a screen leaves the sheet
 * first. One that connects in place closes the sheet once the read no longer
 * offers it, so a cancelled sign-in or a refused permission leaves it open.
 * intervals.icu has two rows, its sign-in and its API key, the key first when
 * the source was removed while it signed in with a key.
 */
export function AddSourceSheet() {
  const { t } = useTranslation();
  const { data, reload } = useAccountScreen();
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<FfiSourceKind | null>(null);
  const { handleOAuthLogin, isLoading } = useOAuthLogin({ setError });
  const { switchToApiKey, keySheet } = useIntervalsKeySwitch();
  const keyFirst =
    data?.removed.find((held) => held.kind === FfiSourceKind.Intervals)?.scheme ===
    FfiSourceScheme.ApiKey;

  const connected =
    connecting !== null &&
    data !== undefined &&
    !data.addable.some((source) => source.kind === connecting);
  useEffect(() => {
    if (connected) goBack();
  }, [connected]);

  const addSource = useCallback(
    (kind: FfiSourceKind) => {
      setError(null);
      if (kind === FfiSourceKind.Garmin) {
        goBack();
        openGarminConnector();
        return;
      }
      if (kind === FfiSourceKind.Files) {
        goBack();
        navigateTo('/import-collection');
        return;
      }
      setConnecting(kind);
      if (kind === FfiSourceKind.Intervals) void handleOAuthLogin();
      else if (kind === FfiSourceKind.HealthConnect) {
        askThenRequestHealth(t, kind, requestHealthConnectAccess)
          .then((granted) => {
            if (!granted) return;
            settings.addLibrarySource(FfiSourceKind.HealthConnect, null, null);
            reload();
            pullSources(FfiPullTrigger.Connected, { askForRoutes: true });
          })
          .catch((e: unknown) => setError(sourceFailureNotice(t, e)));
      } else if (kind === FfiSourceKind.AppleHealth) {
        askThenRequestHealth(t, kind, connectAppleHealth)
          .then((added) => {
            if (!added) return;
            reload();
            pullSources(FfiPullTrigger.Connected);
          })
          .catch((e: unknown) => setError(sourceFailureNotice(t, e)));
      }
    },
    [handleOAuthLogin, reload, t]
  );

  const detailLines = (kind: AddableKind): string[] => {
    const adds = data?.compare.adding.find((row) => row.kind === kind)?.adds ?? [];
    const lines = [t(DETAIL_KEY[kind] as never) as string];
    for (const [dataKind, key] of Object.entries(BRINGS_KEY)) {
      if (adds.includes(Number(dataKind))) lines.push(t(key as never) as string);
    }
    const replaces = kind === FfiSourceKind.Intervals && (data?.providers.length ?? 0) > 0;
    if (replaces) lines.push(t('sources.addEffect.intervals' as never) as string);
    return lines;
  };

  return (
    <View testID="add-source-sheet">
      {keySheet}
      <SheetHeader
        title={t('feed.emptyLibrary.addSource')}
        onCancel={() => goBack()}
        cancelTestID="add-source-cancel"
      />
      <View style={styles.body}>
        {error ? (
          <InlineNotice
            testID="add-source-error"
            tone="error"
            icon="alert-circle-outline"
            title={error}
          />
        ) : null}
        <RowGroup>
          {(data?.addable ?? [])
            // A demo has no accounts of its own, so it connects Garmin only.
            .filter(({ kind }) => !isDemoMode || kind === FfiSourceKind.Garmin)
            .flatMap(({ kind, labelKey }) => {
              const row = (
                <NavRow
                  key={kind}
                  icon={SOURCE_KIND_ICON[kind]}
                  title={t(labelKey as never)}
                  subtitle={detailLines(kind as AddableKind).join('\n')}
                  subtitleLines="all"
                  disabled={kind === FfiSourceKind.Intervals && isLoading}
                  onPress={() => addSource(kind)}
                  testID={`source-add-${sourceKindKey(kind)}`}
                />
              );
              if (kind !== FfiSourceKind.Intervals) return [row];
              const keyRow = (
                <NavRow
                  key="intervals-key"
                  icon={SOURCE_KIND_ICON[kind]}
                  title={t('sources.useApiKey')}
                  disabled={isLoading}
                  onPress={() => switchToApiKey()}
                  testID="source-add-intervals-key"
                />
              );
              return keyFirst ? [keyRow, row] : [row, keyRow];
            })}
        </RowGroup>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: spacing.md,
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.md,
  },
});
