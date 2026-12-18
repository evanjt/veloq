import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiPullTrigger, FfiSourceKind, settings } from 'veloqrs';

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

/**
 * The kinds of source the engine's account screen read says can be added, each
 * starting its own connect flow. A kind that opens a screen leaves the sheet
 * first. One that connects in place closes the sheet once the read no longer
 * offers it, so a cancelled sign-in or a refused permission leaves it open.
 */
export function AddSourceSheet() {
  const { t } = useTranslation();
  const { data, reload } = useAccountScreen();
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<FfiSourceKind | null>(null);
  const { handleOAuthLogin, isLoading } = useOAuthLogin({ setError });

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
          .catch((e: unknown) => setError(String(e)));
      } else if (kind === FfiSourceKind.AppleHealth) {
        askThenRequestHealth(t, kind, connectAppleHealth)
          .then((added) => {
            if (!added) return;
            reload();
            pullSources(FfiPullTrigger.Connected);
          })
          .catch((e: unknown) => setError(String(e)));
      }
    },
    [handleOAuthLogin, reload, t]
  );

  return (
    <View testID="add-source-sheet">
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
            .map(({ kind, labelKey }) => (
              <NavRow
                key={kind}
                icon={SOURCE_KIND_ICON[kind]}
                title={t(labelKey as never)}
                subtitle={t(DETAIL_KEY[kind as AddableKind] as never)}
                disabled={kind === FfiSourceKind.Intervals && isLoading}
                onPress={() => addSource(kind)}
                testID={`source-add-${sourceKindKey(kind)}`}
              />
            ))}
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
