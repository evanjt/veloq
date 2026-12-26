import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness } from 'veloqrs';

import { entriesForActivity, lineName, shiftWeek, weekOf, weekRange } from '@/features/fitness';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { sportIcon } from '@/shared/activity/sportIcon';
import { formatWeekdayName } from '@/shared/format/format';
import { Icon, IconButton, Row, SheetHeader, Stack, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { iconSize, layout, spacing } from '@/theme';

/**
 * The plan entries one activity can answer, a week at a time with the activity's own day first.
 * An entry that already has an activity says so, and the activity is added beside it. The foot adds
 * a new entry from the activity, or, for one on an entry, says it is in no plan.
 */
export function PlanForActivitySheet() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/plan-for-activity'>();
  const [shown, setShown] = useState<string | null>(null);
  const subject = input?.subject;
  const monday = weekOf(shown ?? input?.week ?? '').monday;
  const readPlan = useEngineRead(['settings', 'calendar', 'activities']);
  const entries = useMemo(() => {
    if (!input || !subject) return null;
    const week = readPlan(() => fitness.getPlanWeek(monday, input.today));
    return week ? entriesForActivity(week, subject.day) : [];
  }, [input, subject, monday, readPlan]);
  if (!input || !subject) return null;

  const current = input.current;
  const step = (weeks: number) => setShown(shiftWeek(monday, weeks));

  return (
    <SheetScrollView testID="plan-for-activity-sheet">
      <SheetHeader
        title={t('weekPlan.planForActivity', { name: subject.name })}
        onCancel={() => goBack()}
        cancelTestID="plan-for-activity-cancel"
      />
      <View style={styles.body}>
        <Stack row gap="sm" justify="between" style={styles.bar}>
          <IconButton
            testID="plan-for-activity-previous"
            accessibilityLabel={t('weekPlan.previousWeek')}
            onPress={() => step(-1)}
          >
            <IconButton.Glyph name="chevron-left" size={iconSize.md} />
          </IconButton>
          <Txt role="bodyBold" numberOfLines={1} testID="plan-for-activity-range">
            {weekRange(monday, t)}
          </Txt>
          <IconButton
            testID="plan-for-activity-next"
            accessibilityLabel={t('weekPlan.nextWeek')}
            onPress={() => step(1)}
          >
            <IconButton.Glyph name="chevron-right" size={iconSize.md} />
          </IconButton>
        </Stack>
        {entries && entries.length === 0 ? (
          <Txt role="body" tone="secondary" testID="plan-for-activity-empty">
            {t('weekPlan.noEntries')}
          </Txt>
        ) : null}
        {(entries ?? []).map((entry) => {
          const name = entry.line ? lineName(entry.line, t) : entry.name;
          const day = entry.line?.day ?? null;
          const when = day ? formatWeekdayName(day, 'short') : t('weekPlan.anyDay');
          const has = entry.activities.length > 0 ? t('weekPlan.entryHasActivity') : '';
          const here = current?.owner === entry.owner && current.key === entry.key;
          return (
            <Row
              key={`${entry.owner}-${entry.key}`}
              testID={`plan-for-activity-${entry.key}`}
              behaviour="act"
              accessibilityLabel={[name, when, has].filter(Boolean).join(', ')}
              {...(here ? { accessibilityState: { selected: true } } : {})}
              onPress={() => resolve({ kind: 'entry', entry })}
            >
              <Stack gap="xs" style={styles.cell}>
                <Stack row gap="sm">
                  <Icon name={sportIcon(entry.sport).glyph} size={iconSize.sm} />
                  <Txt role="bodyBold" numberOfLines={1} style={styles.cell}>
                    {name}
                  </Txt>
                </Stack>
                <Txt role="caption" tone="secondary" numberOfLines={1}>
                  {when}
                </Txt>
                {/* Held open so an entry with an activity is the height of one without. */}
                <Txt role="caption" tone="secondary" numberOfLines={1}>
                  {has || ' '}
                </Txt>
              </Stack>
            </Row>
          );
        })}
        <Row
          testID="plan-for-activity-new"
          behaviour="act"
          accessibilityLabel={t('weekPlan.newFromActivity')}
          onPress={() => resolve({ kind: 'new' })}
        >
          <Txt role="bodyBold" numberOfLines={1}>
            {t('weekPlan.newFromActivity')}
          </Txt>
        </Row>
        {current ? (
          <Row
            testID="plan-for-activity-none"
            behaviour="act"
            accessibilityLabel={t('weekPlan.notInPlan')}
            onPress={() => resolve({ kind: 'none' })}
          >
            <Txt role="bodyBold" numberOfLines={1}>
              {t('weekPlan.notInPlan')}
            </Txt>
          </Row>
        ) : null}
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  bar: { alignItems: 'center' },
  cell: { flex: 1 },
});
