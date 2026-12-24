/**
 * The ride packs a restore found beside the record: how many rides and how large, asked before
 * anything is fetched, then the run's progress and what it did.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Txt } from '@/shared/ui';
import { confirmAction } from '@/shared/ui/dialog';
import { formatFileSize, formatMonthYear } from '@/shared/format/format';
import { spacing } from '@/theme';

import type { PackRestoreProgress, PackRestoreSummary } from '../lib/backup/packRestore';
import type { PendingPackOffer } from '../lib/backup/restorePackOffer';

/** A pack's stored month key, `2026-04`, as the month the athlete reads; any other key stays as it is. */
function monthLabel(key: string): string {
  return /^\d{4}-\d{2}$/.test(key) ? formatMonthYear(`${key}-01`) : key;
}

const monthList = (keys: string[]) => keys.map(monthLabel).join(', ');

interface PackRestoreCardProps {
  pending: PendingPackOffer;
  running: boolean;
  progress: PackRestoreProgress | null;
  summary: PackRestoreSummary | null;
  onAccept: () => void;
  onDismiss: () => void;
  /** The offer is one a held pack run waits on: the rides it names are the only copy. */
  held?: boolean;
  /** Let those rides go, after the athlete confirms. */
  onLetGo?: () => void;
}

export function PackRestoreCard({
  pending,
  running,
  progress,
  summary,
  onAccept,
  onDismiss,
  held = false,
  onLetGo,
}: PackRestoreCardProps) {
  const { t } = useTranslation();
  const size = formatFileSize(pending.offer.bytes);
  let offerBody = t('backup.packOfferBody', { activities: pending.offer.rides, size });
  if (held) offerBody = t('backup.packHeldBody', { activities: pending.offer.rides, size });
  else if (pending.offer.listMissing) offerBody = t('backup.packOfferBodyUnlisted', { size });

  return (
    <View testID="pack-restore-card" style={styles.card}>
      <Txt role="bodyBold">{t(held ? 'backup.packHeldTitle' : 'backup.packOfferTitle')}</Txt>
      <Txt testID="pack-restore-offer" role="caption" tone="secondary">
        {offerBody}
      </Txt>
      {running && progress ? (
        <Txt testID="pack-restore-progress" role="caption" tone="secondary">
          {t('backup.packProgress', {
            done: progress.packsDone,
            total: progress.packsTotal,
            stored: progress.stored,
          })}
        </Txt>
      ) : null}
      {summary ? (
        <View testID="pack-restore-summary">
          <Txt role="caption" tone="secondary">
            {t('backup.packSummary', {
              stored: summary.stored,
              skipped: summary.skipped,
              refused: summary.refused,
            })}
          </Txt>
          {summary.refusedMonths.length > 0 ? (
            <Txt role="caption" tone="secondary">
              {t('backup.packRefusedMonths', { months: monthList(summary.refusedMonths) })}
            </Txt>
          ) : null}
          {summary.incomplete.length > 0 ? (
            <Txt testID="pack-restore-incomplete" role="caption" tone="secondary">
              {t('backup.packIncomplete', {
                months: summary.incomplete
                  .map((pack) =>
                    t('backup.packIncompleteMonth', {
                      month: monthLabel(pack.month),
                      found: pack.found,
                      listed: pack.listed,
                    })
                  )
                  .join(', '),
              })}
            </Txt>
          ) : null}
          {summary.listMissing ? (
            <Txt testID="pack-restore-list-missing" role="caption" tone="secondary">
              {t('backup.packListMissing')}
            </Txt>
          ) : null}
          {summary.missingMonths.length > 0 ? (
            <Txt role="caption" tone="secondary">
              {t('backup.packMissingMonths', { months: monthList(summary.missingMonths) })}
            </Txt>
          ) : null}
          {summary.owedMonths.length > 0 ? (
            <Txt role="caption" tone="secondary">
              {t('backup.packOwed', { months: monthList(summary.owedMonths) })}
            </Txt>
          ) : null}
          {summary.activity === 'owed' ? (
            <Txt testID="pack-restore-activity-owed" role="caption" tone="secondary">
              {t('backup.activityOwed')}
            </Txt>
          ) : null}
          {summary.activity === 'refused' ? (
            <Txt testID="pack-restore-activity-refused" role="caption" tone="secondary">
              {t('backup.activityRefused')}
            </Txt>
          ) : null}
          {summary.wellness === 'owed' ? (
            <Txt testID="pack-restore-wellness-owed" role="caption" tone="secondary">
              {t('backup.wellnessOwed')}
            </Txt>
          ) : null}
          {summary.wellness === 'refused' ? (
            <Txt testID="pack-restore-wellness-refused" role="caption" tone="secondary">
              {t('backup.wellnessRefused')}
            </Txt>
          ) : null}
        </View>
      ) : null}
      {summary ? (
        <Button
          testID="pack-restore-done"
          label={t('common.done')}
          variant="secondary"
          onPress={onDismiss}
        />
      ) : (
        <>
          <Button
            testID="pack-restore-accept"
            label={t('backup.packOfferAccept')}
            variant="primary"
            onPress={onAccept}
            loading={running}
            disabled={running}
          />
          <Button
            testID="pack-restore-later"
            label={t('backup.packOfferLater')}
            variant="secondary"
            onPress={onDismiss}
            disabled={running}
          />
          {held && onLetGo ? (
            <Button
              testID="pack-restore-let-go"
              label={t('backup.packHeldLetGo')}
              variant="ghost"
              disabled={running}
              onPress={() =>
                confirmAction({
                  title: t('backup.packHeldLetGoTitle'),
                  message: t('backup.packHeldLetGoMessage', { count: pending.offer.rides }),
                  confirmLabel: t('backup.packHeldLetGo'),
                  cancelLabel: t('common.cancel'),
                  destructive: true,
                  onConfirm: onLetGo,
                })
              }
            />
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm },
});
