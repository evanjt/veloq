/**
 * The ride packs a restore found beside the record: how many rides and how large, asked before
 * anything is fetched, then the run's progress and what it did.
 */
import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { Button } from '@/shared/ui';
import { formatFileSize } from '@/shared/format/format';
import { colors, spacing, typography } from '@/theme';

import type { PackRestoreProgress, PackRestoreSummary } from '../lib/packRestore';
import type { PendingPackOffer } from '../lib/restorePackOffer';

interface PackRestoreCardProps {
  pending: PendingPackOffer;
  /** Runs the restore, reporting progress, and resolves with its summary. */
  onAccept: (onProgress: (progress: PackRestoreProgress) => void) => Promise<PackRestoreSummary>;
  onDismiss: () => void;
}

export function PackRestoreCard({ pending, onAccept, onDismiss }: PackRestoreCardProps) {
  const { t } = useTranslation();
  const [progress, setProgress] = useState<PackRestoreProgress | null>(null);
  const [summary, setSummary] = useState<PackRestoreSummary | null>(null);
  const [running, setRunning] = useState(false);

  const accept = useCallback(async () => {
    setRunning(true);
    try {
      setSummary(await onAccept(setProgress));
    } finally {
      setRunning(false);
    }
  }, [onAccept]);

  return (
    <View testID="pack-restore-card" style={styles.card}>
      <Text style={styles.title}>{t('backup.packOfferTitle')}</Text>
      <Text testID="pack-restore-offer" style={styles.detail}>
        {t('backup.packOfferBody', {
          rides: pending.offer.rides,
          size: formatFileSize(pending.offer.bytes),
        })}
      </Text>
      {running && progress ? (
        <Text testID="pack-restore-progress" style={styles.detail}>
          {t('backup.packProgress', {
            done: progress.packsDone,
            total: progress.packsTotal,
            stored: progress.stored,
          })}
        </Text>
      ) : null}
      {summary ? (
        <View testID="pack-restore-summary">
          <Text style={styles.detail}>
            {t('backup.packSummary', {
              stored: summary.stored,
              skipped: summary.skipped,
              refused: summary.refused,
            })}
          </Text>
          {summary.refusedMonths.length > 0 ? (
            <Text style={styles.detail}>
              {t('backup.packRefusedMonths', { months: summary.refusedMonths.join(', ') })}
            </Text>
          ) : null}
          {summary.owedMonths.length > 0 ? (
            <Text style={styles.detail}>
              {t('backup.packOwed', { months: summary.owedMonths.join(', ') })}
            </Text>
          ) : null}
        </View>
      ) : null}
      {summary ? null : (
        <>
          <Button
            testID="pack-restore-accept"
            label={t('backup.packOfferAccept')}
            variant="primary"
            onPress={accept}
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
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm },
  title: { ...typography.bodyBold, color: colors.textPrimary },
  detail: { ...typography.caption, color: colors.textSecondary },
});
