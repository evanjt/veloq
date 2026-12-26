import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { FfiActivityBest } from 'veloqrs';
import { useMetricSystem } from '@/shared/app';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { Card, CardHeader, Row } from '@/shared/ui';
import { textStyle } from '@/shared/ui/Txt';
import { spacing, typography, themedStyles, type Palette } from '@/theme';
import { activityBestRows } from '../lib/activityBests';

interface ActivityBestEffortsProps {
  bests: readonly FfiActivityBest[];
  isDark: boolean;
}

/**
 * The one year and all time best efforts this activity holds or held. A best it gave up says
 * when and why, and a beaten one opens the activity that took it over.
 */
export function ActivityBestEfforts({ bests, isDark }: ActivityBestEffortsProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const openDetail = useOpenDetail();
  const styles = themedStyles(makeStyles, isDark);
  const rows = useMemo(() => activityBestRows(bests, t, isMetric), [bests, t, isMetric]);
  if (rows.length === 0) return null;

  return (
    <View style={frameStyles.frame} testID="activity-best-efforts">
      <Card variant="flat" padding="none">
        <View style={frameStyles.body}>
          <View style={frameStyles.header}>
            <CardHeader title={t('activityDetail.bestHeld.title')} />
          </View>
          {rows.map((row) => {
            const next = row.nextActivityId;
            const text = (
              <View style={frameStyles.text}>
                <Text style={textStyle('bodyBold', 'primary', isDark)}>
                  {row.label} {row.figure}
                </Text>
                <Text style={styles.detail}>{row.status}</Text>
              </View>
            );
            const testID = `activity-best-${row.key}`;
            return next ? (
              <Row
                key={row.key}
                testID={testID}
                behaviour="navigate"
                onPress={() => openDetail({ kind: 'activity', id: next })}
                accessibilityLabel={`${row.label}, ${row.figure}, ${row.status}`}
              >
                {text}
              </Row>
            ) : (
              <Row key={row.key} testID={testID}>
                {text}
              </Row>
            );
          })}
        </View>
      </Card>
    </View>
  );
}

const frameStyles = StyleSheet.create({
  frame: { marginHorizontal: spacing.md, marginTop: spacing.sm },
  body: { paddingVertical: spacing.md },
  header: { paddingHorizontal: spacing.md },
  text: { flex: 1 },
});

const makeStyles = (palette: Palette) =>
  StyleSheet.create({
    detail: {
      ...typography.bodyCompact,
      color: palette.textSecondary,
      marginTop: spacing.xxs,
    },
  });
