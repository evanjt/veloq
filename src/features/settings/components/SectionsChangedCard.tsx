/**
 * The feed card that says the sections were re-cut, and where the old ones are.
 *
 * It asks once a cutover has settled and stored its summary, or when a record
 * restore archived sections, and the athlete has not answered it. A cutover that
 * is running, or that failed, has no summary to give. A cut stored before
 * elevation was decided has no counts yet, so the card says the rebuild happened
 * and that older activities join as they download. The summary line is the
 * stored diff; See them opens the retired screen and shows only when sections
 * were retired and the counts are final. Not now is remembered across launches.
 * Whether it shows is the session's one ask.
 *
 * It has two messages. While elevation is owed it says the newest activities
 * are ready, the rest download under the daily limit, and how long that takes.
 * When the final counts are written it returns once with the outcome, even if
 * the first message was dismissed, because each is dismissed on its own.
 */
import React, { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CutoverCounts } from 'veloqrs';

import { useArchivedRetiredCount, useCutoverSummary } from '@/features/routes';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { openHistoryRange, useHistoryRangeOffered } from '@/shared/app/historyRange';
import { Icon } from '@/shared/ui/Icon';
import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';
import { Stack } from '@/shared/ui/Stack';
import { iconSize, themePalette } from '@/theme';

import {
  describeCutoverCounts,
  describeSettingsReset,
  type Translate,
} from '../lib/cutoverDescribe';
import { useStagedHistory } from '../hooks/useBackgroundJobs';
import { useSectionsChangedEligible } from '../hooks/useFeedAsk';
import { useWhatsNewStore } from '../stores/WhatsNewStore';

export function SectionsChangedCard() {
  const total = useArchivedRetiredCount();
  const { counts, countsOwed, settingsReset } = useCutoverSummary();
  const staged = useStagedHistory();
  const state = countsOwed ? 'owed' : 'final';
  const dismissState = useWhatsNewStore((s) => s.dismissSectionsChanged);
  const eligible = useSectionsChangedEligible();
  const rangeOffered = useHistoryRangeOffered();

  const { t } = useTranslation();
  const changes = settingsReset ? describeSettingsReset(settingsReset, t as Translate) : '';

  const dismiss = useCallback(() => dismissState(state), [dismissState, state]);
  const open = useCallback(() => {
    dismiss();
    navigateTo('/detection-preview?layer=retired');
  }, [dismiss]);
  const openProgress = useCallback(() => {
    dismiss();
    openHistoryRange();
  }, [dismiss]);

  if (!eligible) return null;

  return (
    <SectionsChangedCardView
      total={total}
      counts={counts}
      countsOwed={countsOwed}
      staged={staged}
      changes={changes}
      dismiss={dismiss}
      open={open}
      openProgress={rangeOffered ? openProgress : undefined}
    />
  );
}

interface ViewProps {
  total: number;
  counts: CutoverCounts | null;
  countsOwed: boolean;
  staged: { done: number; daysToFinish?: number } | null;
  /** The settings the cut reset, already described, or empty. */
  changes: string;
  dismiss: () => void;
  open: () => void;
  /** Absent where the history sheet is not offered. */
  openProgress?: (() => void) | undefined;
}

export function SectionsChangedCardView({
  total,
  counts,
  countsOwed,
  staged,
  changes,
  dismiss,
  open,
  openProgress,
}: ViewProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  return (
    <OfferCard
      testID="sections-changed-card"
      icon="archive-outline"
      title={countsOwed ? t('feed.sectionsChangedTitleOwed') : t('feed.sectionsChangedTitleDone')}
      dismiss={{
        testID: 'sections-changed-dismiss',
        label: t('feed.sectionsChangedDismiss'),
        onPress: dismiss,
      }}
      actions={[
        ...(countsOwed && openProgress
          ? [
              {
                testID: 'sections-changed-progress',
                label: t('feed.sectionsChangedProgress'),
                onPress: openProgress,
              },
            ]
          : []),
        ...(total > 0 && !countsOwed
          ? [{ testID: 'sections-changed-see', label: t('feed.sectionsChangedSee'), onPress: open }]
          : []),
      ]}
    >
      <OfferLine testID="sections-changed-body">
        {countsOwed
          ? t('feed.sectionsChangedBodyOwed')
          : total > 0
            ? t('feed.sectionsChangedBody', { total })
            : t('feed.sectionsChangedBodyNone')}
      </OfferLine>
      {countsOwed && staged !== null ? (
        <OfferLine testID="sections-changed-ready">
          {t('feed.sectionsChangedReady', { count: staged.done })}
          {typeof staged.daysToFinish === 'number'
            ? ` ${t('backgroundJobs.pacedOnCaps', { count: staged.daysToFinish })}`
            : ''}
        </OfferLine>
      ) : null}
      {counts !== null && (
        <OfferLine testID="sections-changed-counts">
          {describeCutoverCounts(counts, t as Translate)}
        </OfferLine>
      )}
      {counts !== null && changes !== '' && (
        <Stack row gap="sm" testID="sections-changed-settings-reset">
          <Icon name="tune-variant" size={iconSize.md} color={palette.actionPrimary} />
          <View style={styles.flex}>
            <OfferLine>{t('whatsNew.v040.settingsReset', { changes })}</OfferLine>
          </View>
        </Stack>
      )}
    </OfferCard>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
