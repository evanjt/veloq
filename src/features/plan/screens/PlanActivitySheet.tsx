import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, FfiPlanOwner } from 'veloqrs';

import { lineName, shiftWeek, weekRange } from '@/features/fitness';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { sportIcon } from '@/shared/activity/sportIcon';
import { ABSENT } from '@/shared/format/absent';
import { formatDistance, formatDuration, formatWeekdayName } from '@/shared/format/format';
import { Icon, IconButton, Row, SheetHeader, Stack, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { iconSize, layout, spacing } from '@/theme';

/**
 * The activity picker for one plan entry. The engine orders the week: the entry's own day first,
 * then the nearest days. Nothing is preselected and no row is marked as likely, and one tap on a
 * row answers and closes. The arrows step the list a week.
 */
export function PlanActivitySheet() {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { input, resolve } = useSheetRequest<'sheets/plan-activity'>();
  const [shown, setShown] = useState<string | null>(null);
  const entry = input?.entry;
  const week = shown ?? input?.week;
  const readPlan = useEngineRead(['settings', 'calendar', 'activities']);
  const read = useMemo(
    () =>
      entry && week && input
        ? readPlan(() => fitness.getPairCandidates(entry.owner, entry.key, week, input.today))
        : null,
    [entry, week, input, readPlan]
  );
  if (!input || !entry || !week) return null;

  const name = entry.line ? lineName(entry.line, t) : entry.name;
  const step = (weeks: number) => setShown(shiftWeek(week, weeks));

  return (
    <SheetScrollView testID="plan-activity-sheet">
      <SheetHeader
        title={t('weekPlan.activityFor', { name })}
        onCancel={() => goBack()}
        cancelTestID="plan-activity-cancel"
      />
      <View style={styles.body}>
        <Stack row gap="sm" justify="between" style={styles.bar}>
          <IconButton
            testID="plan-activity-previous"
            accessibilityLabel={t('weekPlan.previousWeek')}
            onPress={() => step(-1)}
          >
            <IconButton.Glyph name="chevron-left" size={iconSize.md} />
          </IconButton>
          <Txt role="bodyBold" numberOfLines={1} testID="plan-activity-range">
            {weekRange(week, t)}
          </Txt>
          <IconButton
            testID="plan-activity-next"
            accessibilityLabel={t('weekPlan.nextWeek')}
            onPress={() => step(1)}
          >
            <IconButton.Glyph name="chevron-right" size={iconSize.md} />
          </IconButton>
        </Stack>
        {read && read.candidates.length === 0 ? (
          <Txt role="body" tone="secondary" testID="plan-activity-empty">
            {t('weekPlan.noActivities')}
          </Txt>
        ) : null}
        {(read?.candidates ?? []).map((candidate) => {
          const other = candidate.on;
          const where = other
            ? t('weekPlan.activityOn', {
                name:
                  other.name ||
                  (other.owner === FfiPlanOwner.Source
                    ? t('weekPlan.source')
                    : t('weekPlan.otherEntry')),
              })
            : '';
          const figures = [
            `${formatWeekdayName(candidate.day, 'short')} ${candidate.startsAt}`,
            candidate.movingTime > 0 ? formatDuration(candidate.movingTime) : ABSENT,
            candidate.distance > 0 ? formatDistance(candidate.distance, isMetric) : ABSENT,
          ].join(' \u00B7 ');
          return (
            <Row
              key={candidate.id}
              testID={`plan-activity-${candidate.id}`}
              behaviour="act"
              accessibilityLabel={[candidate.name, figures, where].filter(Boolean).join(', ')}
              onPress={() => resolve(candidate)}
            >
              <Stack gap="xs" style={styles.cell}>
                <Stack row gap="sm">
                  <Icon name={sportIcon(candidate.sportType).glyph} size={iconSize.sm} />
                  <Txt role="bodyBold" numberOfLines={1} style={styles.cell}>
                    {candidate.name}
                  </Txt>
                </Stack>
                <Txt role="caption" tone="secondary" numberOfLines={1}>
                  {figures}
                </Txt>
                {/* Held open so a row on another entry is the height of one on none. */}
                <Txt role="caption" tone="secondary" numberOfLines={1}>
                  {where || ' '}
                </Txt>
              </Stack>
            </Row>
          );
        })}
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  bar: { alignItems: 'center' },
  cell: { flex: 1 },
});
