import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ActivityRouteChange } from 'veloqrs';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { formatFullDate } from '@/shared/format/format';
import { formatPercent } from '@/shared/format';
import { ledgerDate, routeChangeCopy } from '@/features/routes';
import { Card, CardHeader } from '@/shared/ui';
import { spacing } from '@/theme';
import { ActivityChangeRow } from './ActivityChangeRow';

interface ActivityRouteChangesProps {
  changes: readonly ActivityRouteChange[];
  isDark: boolean;
}

/**
 * The route changes whose history rows name this activity, worded as the route's own history
 * words them. Each opens that change in the route's history, which a route that has merged away
 * still has.
 */
export function ActivityRouteChanges({ changes, isDark }: ActivityRouteChangesProps) {
  const { t } = useTranslation();
  const openDetail = useOpenDetail();
  if (changes.length === 0) return null;

  return (
    <View style={styles.frame} testID="activity-route-changes">
      <Card variant="flat" padding="none">
        <View style={styles.body}>
          <View style={styles.header}>
            <CardHeader title={t('routeHistory.changesTitle')} />
          </View>
          {changes.map((change) => {
            const { headline } = routeChangeCopy(t, change.event);
            const name = change.routeName?.trim() || t('routeHistory.otherRoute');
            const lines = [
              headline,
              change.matchPercentage != null && change.relation === 'joined'
                ? t('routeHistory.matchPercent', {
                    percent: formatPercent(Math.round(change.matchPercentage)),
                  })
                : null,
            ].filter((line): line is string => line != null);
            const date = formatFullDate(ledgerDate(change.event.at));
            return (
              <ActivityChangeRow
                key={`${change.event.id}-${change.routeId}`}
                testID={`activity-route-change-${change.event.id}`}
                isDark={isDark}
                name={name}
                lines={lines}
                date={date}
                accessibilityLabel={[name, ...lines, date].join(', ')}
                onPress={() =>
                  openDetail({
                    kind: 'route-history',
                    id: change.routeId,
                    params: { event: String(change.event.id) },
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
