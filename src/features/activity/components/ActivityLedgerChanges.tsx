import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ActivityLedgerChange } from 'veloqrs';
import { useMetricSystem } from '@/shared/app';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { formatFullDate } from '@/shared/format/format';
import { changeCopy, ledgerDate } from '@/features/routes';
import { Card, CardHeader } from '@/shared/ui';
import { ActivityChangeRow } from './ActivityChangeRow';
import { spacing } from '@/theme';

interface ActivityLedgerChangesProps {
  changes: readonly ActivityLedgerChange[];
  isDark: boolean;
}

/**
 * The section changes whose ledger rows name this activity, worded as the
 * section's own history words them. An activity was around a change, it did not
 * cause one.
 */
export function ActivityLedgerChanges({ changes, isDark }: ActivityLedgerChangesProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const openDetail = useOpenDetail();
  if (changes.length === 0) return null;

  return (
    <View style={styles.frame} testID="activity-ledger-changes">
      <Card variant="flat" padding="none">
        <View style={styles.body}>
          <View style={styles.header}>
            <CardHeader title={t('sectionHistory.changesTitle')} />
          </View>
          {changes.map((change) => {
            const copy = changeCopy(
              t,
              { kind: change.kind, summary: change.summary, relation: change.relation },
              isMetric
            );
            const headline = copy.headline;
            const lines = [copy.reason, ...copy.records, copy.relationLine].filter(
              (line): line is string => line != null
            );
            const name = change.sectionName ?? headline ?? change.kind;
            const date = formatFullDate(ledgerDate(change.at));
            return (
              <ActivityChangeRow
                key={`${change.eventId}-${change.relation}`}
                testID={`activity-ledger-change-${change.eventId}`}
                isDark={isDark}
                name={name}
                headline={change.sectionName != null ? headline : null}
                lines={lines}
                date={date}
                accessibilityLabel={[name, headline, ...lines, date].filter(Boolean).join(', ')}
                onPress={() =>
                  openDetail({
                    kind: 'section-history',
                    id: change.sectionId,
                    params: { event: String(change.eventId) },
                  })
                }
              />
            );
          })}
        </View>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  body: {
    paddingVertical: spacing.md,
  },
  header: {
    paddingHorizontal: spacing.md,
  },
});
