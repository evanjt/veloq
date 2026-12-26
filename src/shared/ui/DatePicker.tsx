import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { getIntlLocale } from '@/shared/format/locale';
import {
  clampDay,
  daysInMonth,
  GRID_COLUMNS,
  monthGrid,
  monthTouchesRange,
  shiftMonth,
  withPart,
} from '@/shared/time/calendarMonth';
import { formatLocalDate, parseDay } from '@/shared/time/localDay';
import {
  colors,
  darkColors,
  iconSize,
  layout,
  opacity,
  spacing,
  stroke,
  typography,
} from '@/theme';

import { Button } from './Button';
import { FitText } from './FitText';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { PressTarget } from './PressTarget';
import { Stack } from './Stack';
import { Stepper } from './Stepper';
import { useLargeText } from './useLargeText';

const ONE_STEP = { perStored: 1, step: 1 } as const;
const FALLBACK = { year: 2000, month: 1, day: 1 };

export interface DatePickerProps {
  /** The day shown as chosen, `YYYY-MM-DD`. */
  chosen: string;
  /** The first and last day that may be picked. */
  first: string;
  last: string;
  /** A day was picked: a press on a grid day, Today, or Done on the steppers. */
  onPick: (day: string) => void;
  /** Draws the steppers in place of the grid. Defaults to the system text size past 1.3x. */
  stepped?: boolean | undefined;
  /** Base id for the parts. */
  testID?: string;
}

/**
 * A month grid that answers one day, and three steppers in its place at a large text size. The
 * grid always has six rows and the controls keep their places, so changing month moves nothing.
 */
export function DatePicker({
  chosen,
  first,
  last,
  onPick,
  stepped,
  testID = 'pick-date',
}: DatePickerProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const largeText = useLargeText();
  const palette = isDark ? darkColors : colors;
  const locale = getIntlLocale();

  const start = clampDay(chosen, first, last);
  const startDay = parseDay(start) ?? FALLBACK;
  const [draft, setDraft] = useState(start);
  const [shown, setShown] = useState({ year: startDay.year, month: startDay.month });

  const names = useMemo(() => {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
    const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
    const full = new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    return {
      // 5 January 2026 is a Monday, so seven days from it name the weekdays in grid order.
      weekdays: Array.from({ length: GRID_COLUMNS }, (_, i) =>
        weekday.format(new Date(2026, 0, 5 + i))
      ),
      monthTitle: (year: number, m: number) => month.format(new Date(year, m - 1, 1)),
      fullDate: (day: string) => {
        const p = parseDay(day) ?? FALLBACK;
        return full.format(new Date(p.year, p.month - 1, p.day));
      },
    };
  }, [locale]);

  const today = formatLocalDate(new Date());
  const prev = shiftMonth(shown.year, shown.month, -1);
  const next = shiftMonth(shown.year, shown.month, 1);
  const canPrev = monthTouchesRange(prev.year, prev.month, first, last);
  const canNext = monthTouchesRange(next.year, next.month, first, last);

  if (stepped ?? largeText) {
    const d = parseDay(draft) ?? FALLBACK;
    const lo = parseDay(first) ?? d;
    const hi = parseDay(last) ?? d;
    const row = (part: 'day' | 'month' | 'year', value: number, min: number, max: number) => {
      const name = t(`pickDate.${part}`);
      return (
        <View key={part} style={styles.stepperRow}>
          <Text style={[styles.stepperLabel, { color: palette.textSecondary }]}>{name}</Text>
          <Stepper
            testID={`${testID}-${part}`}
            accessibilityLabel={name}
            decrementLabel={t('pickDate.earlier', { part: name })}
            incrementLabel={t('pickDate.later', { part: name })}
            value={value}
            min={min}
            max={max}
            scale={ONE_STEP}
            format={String}
            onChange={(v) => setDraft(withPart(draft, part, v, first, last))}
          />
        </View>
      );
    };
    return (
      <View style={styles.body}>
        {row('day', d.day, 1, daysInMonth(d.year, d.month))}
        {row('month', d.month, 1, 12)}
        {row('year', d.year, lo.year, hi.year)}
        <Button testID={`${testID}-done`} label={t('common.done')} onPress={() => onPick(draft)} />
      </View>
    );
  }

  return (
    <View style={styles.body}>
      <Stack row justify="between" align="center">
        <IconButton
          testID={`${testID}-prev`}
          accessibilityLabel={t('pickDate.previousMonth')}
          variant="secondary"
          disabled={!canPrev}
          onPress={() => setShown(prev)}
        >
          <Icon name="chevron-left" size={iconSize.sm} color={palette.textSecondary} />
        </IconButton>
        <FitText accessibilityRole="header" style={[styles.month, { color: palette.textPrimary }]}>
          {names.monthTitle(shown.year, shown.month)}
        </FitText>
        <IconButton
          testID={`${testID}-next`}
          accessibilityLabel={t('pickDate.nextMonth')}
          variant="secondary"
          disabled={!canNext}
          onPress={() => setShown(next)}
        >
          <Icon name="chevron-right" size={iconSize.sm} color={palette.textSecondary} />
        </IconButton>
      </Stack>
      <View style={styles.row} importantForAccessibility="no-hide-descendants">
        {names.weekdays.map((w, i) => (
          <Text key={i} style={[styles.weekday, { color: palette.textSecondary }]}>
            {w}
          </Text>
        ))}
      </View>
      {monthGrid(shown.year, shown.month).map((row, r) => (
        <View key={r} testID={`${testID}-row-${r}`} style={styles.row}>
          {row.map((day, c) => {
            if (!day) return <View key={c} style={styles.cell} />;
            const allowed = day >= first && day <= last;
            const isChosen = day === chosen;
            const label = [
              names.fullDate(day),
              isChosen ? t('pickDate.selected') : null,
              day === today ? t('time.today') : null,
              allowed ? null : t('pickDate.unavailable'),
            ]
              .filter(Boolean)
              .join(', ');
            return (
              <PressTarget
                key={c}
                testID={`${testID}-day-${day}`}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected: isChosen, disabled: !allowed }}
                disabled={!allowed}
                onPress={() => onPick(day)}
                style={[
                  styles.cell,
                  isChosen && { backgroundColor: palette.actionPrimary },
                  day === today && {
                    borderWidth: stroke.one,
                    borderColor: palette.controlBoundary,
                  },
                  !allowed && { opacity: opacity.dim },
                ]}
              >
                <Text
                  style={[
                    styles.dayText,
                    { color: isChosen ? colors.textOnFill : palette.textPrimary },
                  ]}
                >
                  {Number(day.slice(8))}
                </Text>
              </PressTarget>
            );
          })}
        </View>
      ))}
      <View style={styles.today}>
        <Button
          testID={`${testID}-today`}
          variant="ghost"
          label={t('time.today')}
          disabled={today < first || today > last}
          onPress={() => onPick(today)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, gap: spacing.xs },
  month: { ...typography.bodyBold, flex: 1, textAlign: 'center' },
  row: { flexDirection: 'row' },
  weekday: { ...typography.caption, flex: 1, textAlign: 'center' },
  cell: {
    flex: 1,
    minHeight: layout.minTapTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: layout.borderRadiusFull,
  },
  dayText: { ...typography.body, fontVariant: ['tabular-nums'] },
  today: { alignItems: 'center' },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  stepperLabel: { ...typography.caption },
});
