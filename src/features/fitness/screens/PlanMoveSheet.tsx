import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, type FfiWeekPlanRelocation } from 'veloqrs';

import {
  copyToCommand,
  lineName,
  moveSeriesCommand,
  moveToCommand,
  moveWeeksCommand,
  reachOffersLater,
  seriesReachOrUnknown,
  shiftWeek,
  weekRange,
  type SeriesScope,
} from '@/features/fitness';
import { SeriesScopeRow } from '@/features/fitness/components/SeriesScopeRow';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import { Button, PressTarget, SheetActions, SheetHeader, Stack, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing } from '@/theme';

const DAYS_IN_WEEK = 7;

function daysOf(monday: string): string[] {
  const start = new Date(`${monday}T12:00:00`);
  return Array.from({ length: DAYS_IN_WEEK }, (_, i) => formatLocalDate(addLocalDays(start, i)));
}

/** What the engine would change, or null when it refuses, which the confirm then stays off for. */
function previewOf(
  command: ReturnType<typeof moveToCommand> | null,
  readPlan: <T>(read: () => T) => T
): { preview: FfiWeekPlanRelocation } | { refused: string } | null {
  if (!command) return null;
  try {
    return { preview: readPlan(() => fitness.weekPlanRelocation(command)) };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Move or copy one entry: a week stepper, the seven days, and Any day for a move. A whole week
 * moves by the stepper alone, to the week it shows.
 */
export function PlanMoveSheet() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/plan-move'>();
  const weeks = input?.mode === 'weeks';
  const [week, setWeek] = useState(() =>
    weeks && input ? shiftWeek(input.week, 1) : (input?.week ?? '')
  );
  const line = input && input.mode !== 'weeks' ? input.line : undefined;
  const [moveDay, setMoveDay] = useState<string | null>(line?.day ?? null);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [scope, setScope] = useState<SeriesScope>('one');
  const [today] = useState(() => formatLocalDate(new Date()));
  const reach = useMemo(() => seriesReachOrUnknown(line ?? null, today), [line, today]);
  const days = useMemo(() => (week ? daysOf(week) : []), [week]);

  const copying = input?.mode === 'copy';
  // A move is to the day chosen, in the week shown; no day chosen in it is Any day.
  const moveHere = moveDay != null && days.includes(moveDay) ? moveDay : null;
  const sameWeek = weeks && input?.week === week;
  const command = useMemo(() => {
    if (weeks && input) return sameWeek ? null : moveWeeksCommand(input.week, week);
    if (!line) return null;
    if (copying) return picked.length > 0 ? copyToCommand(line, picked) : null;
    if (scope === 'later' && reachOffersLater(reach))
      return moveSeriesCommand(line, week, moveHere, today);
    return moveToCommand(line, week, moveHere);
  }, [weeks, input, sameWeek, line, copying, picked, week, moveHere, scope, reach, today]);
  const readPlan = useEngineRead(['settings', 'calendar', 'activities']);
  const answer = useMemo(() => previewOf(command, readPlan), [command, readPlan]);

  if (!input || (!line && !weeks)) return null;

  const toggle = (day: string) =>
    setPicked((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  const refused = answer && 'refused' in answer ? answer.refused : null;
  const preview = answer && 'preview' in answer ? answer.preview : null;
  const names = (preview?.landsOn ?? []).map((l) => lineName(l, t)).join(', ');
  const target = copying ? picked[0] : moveHere;
  const series = !copying && !weeks && reachOffersLater(reach);
  const seriesMove = series && scope === 'later';

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'plan-move-cancel',
    confirm: {
      label: t(copying ? 'weekPlan.copyConfirm' : 'weekPlan.moveConfirm'),
      onPress: () => {
        if (command) resolve(command);
      },
      disabled: command == null || preview == null,
      testID: 'plan-move-confirm',
    },
  };

  return (
    <SheetScrollView testID="plan-move-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader
        title={t(
          weeks ? 'weekPlan.moveWeekTitle' : copying ? 'weekPlan.copyTitle' : 'weekPlan.moveTitle'
        )}
        {...actions}
      />
      <View style={styles.body}>
        <Stack gap="sm">
          <Txt role="bodyBold">{line ? lineName(line, t) : weekRange(input.week, t)}</Txt>
          <Stack row gap="sm">
            <Button
              testID="plan-move-earlier"
              label={t('weekPlan.earlierWeek')}
              variant="ghost"
              onPress={() => setWeek(shiftWeek(week, -1))}
            />
            <Txt role="body" testID="plan-move-week">
              {weekRange(week, t)}
            </Txt>
            <Button
              testID="plan-move-later-week"
              label={t('weekPlan.laterWeek')}
              variant="ghost"
              onPress={() => setWeek(shiftWeek(week, 1))}
            />
          </Stack>
          {(weeks ? [] : days).map((day) => {
            const on = copying ? picked.includes(day) : moveHere === day;
            return (
              <PressTarget
                key={day}
                testID={`plan-move-day-${day}`}
                accessibilityRole={copying ? 'checkbox' : 'radio'}
                accessibilityState={{ checked: on }}
                onPress={() => (copying ? toggle(day) : setMoveDay(day))}
              >
                <Txt role={on ? 'bodyBold' : 'body'}>{formatShortDateWithWeekday(day)}</Txt>
              </PressTarget>
            );
          })}
          {copying || weeks || (seriesMove && line?.day != null) ? null : (
            <PressTarget
              testID="plan-move-any"
              accessibilityRole="radio"
              accessibilityState={{ checked: moveHere == null }}
              onPress={() => setMoveDay(null)}
            >
              <Txt role={moveHere == null ? 'bodyBold' : 'body'}>{t('weekPlan.anyDay')}</Txt>
            </PressTarget>
          )}
          {series ? (
            <SeriesScopeRow
              testID="plan-move-scope"
              scope={scope}
              onChange={setScope}
              reach={reach}
            />
          ) : null}
          {/* Held at two lines so a changing answer never moves the sheet. */}
          <Txt role="caption" tone="secondary" numberOfLines={2} testID="plan-move-answer">
            {refused ??
              (preview
                ? [
                    weeks
                      ? t('weekPlan.moveWeekCount', { count: preview.moved })
                      : seriesMove
                        ? t('weekPlan.moveSeriesCount', { count: preview.moved })
                        : copying
                          ? t('weekPlan.copyCount', { count: preview.copied })
                          : target != null
                            ? t(names ? 'weekPlan.landsWith' : 'weekPlan.lands', {
                                day: formatShortDateWithWeekday(target),
                                names,
                              })
                            : t('weekPlan.landsAny'),
                    preview.skipped > 0
                      ? t('weekPlan.copySkipped', { count: preview.skipped })
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')
                : ' ')}
          </Txt>
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});
