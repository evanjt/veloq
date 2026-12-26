import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, FfiPlanAnchor, FfiWeekPlanCommand, type FfiPlanUse } from 'veloqrs';

import { lineName, shiftWeek, weekOf, weekRange } from '@/features/fitness';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import { engineErrorMessage } from '@/shared/native/engineError';
import { Button, SheetActions, SheetHeader, Stack, ToggleButtonRow, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing } from '@/theme';

/** What "Use a plan" opens on: the saved plan, and the athlete's day, which the races start from. */
export interface PlanUseSheetInput {
  id: string;
  name: string;
  today: string;
}

type Anchor = 'start' | 'race';

/** Everything already there, named and counted, on one line. */
const THERE_SHOWN = 3;

/**
 * Lay a saved plan down. It asks one thing: start on a Monday, or end on a race already in the
 * plan. It lists each week it fills with what it adds and what is there, and only adds. A week it
 * would take past full is named and Done stays off, so nothing is written.
 */
export function PlanUseSheet() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/plan-use'>();
  const readPlan = useEngineRead(['settings', 'calendar', 'activities']);
  const races = useMemo(
    () => (input ? readPlan(() => fitness.getPlanUseRaces(input.today)) : []),
    [input, readPlan]
  );
  const [anchor, setAnchor] = useState<Anchor>('start');
  const [monday, setMonday] = useState(() =>
    input ? shiftWeek(weekOf(input.today).monday, 1) : ''
  );
  const [race, setRace] = useState<string | null>(() => races[0]?.id ?? null);

  const chosen = useMemo(() => {
    if (anchor === 'race') {
      return race ? FfiPlanAnchor.EndOnRace.new({ race }) : null;
    }
    return monday ? FfiPlanAnchor.StartOn.new({ week: monday }) : null;
  }, [anchor, monday, race]);

  const answer = useMemo((): { preview: FfiPlanUse } | { refused: string } | null => {
    if (!input || !chosen) return null;
    try {
      const preview = readPlan(() => fitness.planUsePreview(input.id, chosen as never));
      return preview ? { preview } : null;
    } catch (error) {
      return { refused: engineErrorMessage(error) || String(error) };
    }
  }, [input, chosen, readPlan]);

  if (!input) return null;

  const preview = answer && 'preview' in answer ? answer.preview : null;
  const refused = answer && 'refused' in answer ? answer.refused : null;
  const canLay = preview != null && preview.fullWeek == null && preview.adds > 0;
  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'plan-use-cancel',
    confirm: {
      label: t('planLibrary.useConfirm', { count: preview?.adds ?? 0 }),
      onPress: () => {
        if (canLay && chosen) {
          resolve(
            FfiWeekPlanCommand.UsePlan.new({ id: input.id, anchor: chosen as never }) as never
          );
        }
      },
      disabled: !canLay,
      testID: 'plan-use-confirm',
    },
  };

  const summary =
    refused ??
    (preview
      ? preview.fullWeek != null
        ? t('planLibrary.useFull', { week: weekRange(preview.fullWeek, t) })
        : [
            t('planLibrary.useCount', { count: preview.adds }),
            preview.skipped > 0 ? t('weekPlan.copySkipped', { count: preview.skipped }) : '',
          ]
            .filter(Boolean)
            .join(' ')
      : ' ');

  return (
    <SheetScrollView testID="plan-use-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader title={t('planLibrary.useTitle', { name: input.name })} {...actions} />
      <View style={styles.body}>
        <Stack gap="md">
          <ToggleButtonRow
            layout="hug"
            testID="plan-use-anchor"
            value={anchor}
            onValueChange={(value) => setAnchor(value === 'race' ? 'race' : 'start')}
            options={[
              { value: 'start', label: t('planLibrary.startOn'), testID: 'plan-use-start' },
              ...(races.length > 0
                ? [{ value: 'race', label: t('planLibrary.endOnRace'), testID: 'plan-use-race' }]
                : []),
            ]}
          />
          {anchor === 'start' ? (
            <Stack row gap="sm" align="center">
              <Button
                testID="plan-use-earlier"
                label={t('weekPlan.earlierWeek')}
                variant="ghost"
                onPress={() => setMonday(shiftWeek(monday, -1))}
              />
              <Txt role="body" numberOfLines={1} testID="plan-use-monday">
                {t('planLibrary.startsMonday', { day: formatShortDateWithWeekday(monday) })}
              </Txt>
              <Button
                testID="plan-use-later"
                label={t('weekPlan.laterWeek')}
                variant="ghost"
                onPress={() => setMonday(shiftWeek(monday, 1))}
              />
            </Stack>
          ) : (
            <ToggleButtonRow
              layout="hug"
              testID="plan-use-races"
              value={race ?? ''}
              onValueChange={(value) => setRace(value)}
              options={races.map((line) => ({
                value: line.id,
                label: `${lineName(line, t)} · ${formatShortDateWithWeekday(line.day ?? line.week)}`,
                testID: `plan-use-race-${line.id}`,
              }))}
            />
          )}
          {/* Held at two lines so a changing answer never moves the sheet. */}
          <Txt role="caption" tone="secondary" numberOfLines={2} testID="plan-use-answer">
            {summary}
          </Txt>
          {preview?.weeks.map((week) => {
            const there = week.there.map((line) => lineName(line, t));
            const named =
              there.length > THERE_SHOWN
                ? [
                    ...there.slice(0, THERE_SHOWN),
                    t('planLibrary.andMore', { count: there.length - THERE_SHOWN }),
                  ]
                : there;
            return (
              <Stack key={week.number} gap="xs" testID={`plan-use-week-${week.number}`}>
                <Stack row justify="between" gap="sm">
                  <Txt role="bodyBold" numberOfLines={1}>
                    {t('planLibrary.weekOf', { number: week.number, count: preview.weeks.length })}
                  </Txt>
                  <Txt role="caption" tone="secondary" numberOfLines={1}>
                    {weekRange(week.week, t)}
                  </Txt>
                </Stack>
                <Txt role="caption" tone={week.full ? 'danger' : 'secondary'} numberOfLines={1}>
                  {week.full
                    ? t('planLibrary.weekFull')
                    : t('planLibrary.weekAdds', { count: week.adds })}
                </Txt>
                <Txt role="caption" tone="secondary" numberOfLines={1}>
                  {named.length > 0
                    ? t('planLibrary.alreadyThere', { names: named.join(', ') })
                    : t('planLibrary.nothingThere')}
                </Txt>
              </Stack>
            );
          })}
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});
