import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, type FfiWeekPlanSlot } from 'veloqrs';

import { navigateTo } from '@/shared/app/navigation';
import { formatDuration, formatWeekdayName } from '@/shared/format/format';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';
import { CardHeader, Icon, IconButton, NavRow, Stack, textTone, Txt } from '@/shared/ui';
import { useLargeText } from '@/shared/ui/useLargeText';
import { useTheme } from '@/shared/app';
import { iconSize, spacing } from '@/theme';

import { useWeekPlanActions, useWeekPlanVersion } from '../../hooks/useWeekPlanActions';
import { lineName, shiftWeek, weekOf, weekRange } from '../../lib/weekPlanView';
import { PlanRow } from './PlanRow';

interface WeekPlanCardProps {
  /** The athlete's local day now, which names the week the card opens on. */
  today: string;
}

/** The week's eight rows, Monday to Sunday then Any day: the engine lists Any day first. */
function rowsOf(monday: string, slots: readonly FfiWeekPlanSlot[]) {
  const parts = parseDay(monday);
  const start = parts ? new Date(parts.year, parts.month - 1, parts.day) : new Date();
  const byDay = new Map(slots.map((slot) => [slot.day ?? null, slot]));
  const days: (string | null)[] = Array.from({ length: 7 }, (_, i) =>
    formatLocalDate(addLocalDays(start, i))
  );
  return [...days, null].map((day) => ({ day, slot: byDay.get(day) }));
}

/**
 * The week's plan in eight rows, one line high each, Monday to Sunday then Any day, for the
 * week the arrows have reached. A filled row opens its day and an empty row adds to it.
 * A line never prints a state. Add and a line each open a sheet that answers the commands to
 * write, and Undo puts the lines back as they were. Open plan, at its foot, opens the Plan screen
 * on the week the card shows.
 */
export function WeekPlanCard({ today }: WeekPlanCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const stacked = useLargeText();
  const [version, refresh] = useWeekPlanVersion();
  const [weeksOn, setWeeksOn] = useState(0);
  const thisMonday = useMemo(() => weekOf(today).monday, [today]);
  const monday = useMemo(() => shiftWeek(thisMonday, weeksOn), [thisMonday, weeksOn]);
  // Activities are on the list because the first sync's arrive after the card is first drawn.
  const read = useEngineRead(['settings', 'calendar', 'activities'], [monday, version]);
  const view = useMemo(() => read(() => fitness.getWeekPlanScreen(monday)), [read, monday]);
  const { openLine, openDay } = useWeekPlanActions({
    monday,
    today,
    thisMonday,
    usualSport: view?.usualSport,
    hasIntervals: view?.hasIntervals,
    hasGarmin: view?.hasGarmin,
    exchangeOn: view?.exchangeOn,
    refresh,
  });

  const rows = rowsOf(monday, view?.slots ?? []);
  const ink = textTone('secondary', isDark);

  const range = weekRange(monday, t);
  // The separator is punctuation, shared by every locale, so it is not a string of its own.
  const caption = weeksOn === 0 ? `${t('weekPlan.thisWeek')} · ${range}` : range;

  const arrows = (
    <Stack row gap="xs">
      <IconButton
        testID="week-plan-previous"
        accessibilityLabel={t('weekPlan.previousWeek')}
        onPress={() => setWeeksOn((n) => n - 1)}
      >
        <IconButton.Glyph name="chevron-left" size={iconSize.md} />
      </IconButton>
      <IconButton
        testID="week-plan-next"
        accessibilityLabel={t('weekPlan.nextWeek')}
        onPress={() => setWeeksOn((n) => n + 1)}
      >
        <IconButton.Glyph name="chevron-right" size={iconSize.md} />
      </IconButton>
    </Stack>
  );

  const renderRow = ({ day, slot }: { day: string | null; slot: FfiWeekPlanSlot | undefined }) => {
    const entries = slot?.entries ?? [];
    const first = entries[0];
    const dayText = day == null ? t('weekPlan.anyDay') : formatWeekdayName(day, 'short');
    const dayLong = day == null ? t('weekPlan.anyDay') : formatWeekdayName(day);
    const key = day ?? 'any';

    if (!first) {
      return (
        <PlanRow
          key={key}
          dayText={dayText}
          testID={`week-plan-row-${key}`}
          accessibilityLabel={t('weekPlan.addTo', { day: dayLong })}
          onPress={() => void openLine(null, day ?? undefined)}
          trailing={<Icon name="plus" size={iconSize.sm} color={ink} />}
          stacked={stacked}
        />
      );
    }

    const name = first.line ? lineName(first.line, t) : first.name;
    // Every activity that answered the entry counts toward its time.
    const joined = first.activities;
    const moving =
      joined.length > 0
        ? joined.reduce((sum, activity) => sum + activity.movingTime, 0)
        : undefined;
    const more = entries.length - 1;
    const spoken = [
      dayLong,
      name,
      first.line ? undefined : t('weekPlan.source'),
      moving != null ? formatDuration(moving) : undefined,
      more > 0 ? `+${more}` : undefined,
    ]
      .filter((part) => part != null && part !== '')
      .join(', ');

    // A filled row opens its day, which reads every entry and offers what each allows.
    return (
      <PlanRow
        key={key}
        dayText={dayText}
        sport={first.sport}
        name={name}
        nameTestID={`week-plan-text-${first.key}`}
        testID={first.line ? `week-plan-open-${first.line.id}` : `week-plan-source-${first.key}`}
        accessibilityLabel={spoken}
        onPress={() => void openDay(day, entries, slot?.otherActivities ?? [])}
        stacked={stacked}
        trailing={
          <>
            {more > 0 ? (
              <Txt role="caption" tone="secondary" numberOfLines={1}>
                {`+${more}`}
              </Txt>
            ) : null}
            {moving != null ? (
              <Txt
                role="caption"
                tone="secondary"
                numberOfLines={1}
                testID={`week-plan-recorded-${joined[0]?.id}`}
              >
                {formatDuration(moving)}
              </Txt>
            ) : null}
          </>
        }
      />
    );
  };

  return (
    <View testID="week-plan-card">
      <CardHeader title={t('weekPlan.title')} subtitle={caption} singleLine accessory={arrows} />
      <Stack gap="xs" style={{ paddingTop: spacing.sm }}>
        {rows.map(renderRow)}
      </Stack>
      <NavRow
        testID="week-plan-open-plan"
        title={t('plan.open')}
        inset="none"
        onPress={() => navigateTo({ pathname: '/plan', params: { week: monday } })}
      />
    </View>
  );
}
