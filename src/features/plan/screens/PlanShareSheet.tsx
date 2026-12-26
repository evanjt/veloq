import React, { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, FfiPlanShareFormat } from 'veloqrs';

import { goBack } from '@/shared/app/navigation';
import { useSheetOpener, useSheetRequest } from '@/shared/app/sheetRequest';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import { shareFile, type ShareAnchor } from '@/shared/native/shareFile';
import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import { Button, SheetHeader, Stack, SwitchRow, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing } from '@/theme';

/** How far ahead the pick of a day reaches. */
const PICK_AHEAD_DAYS = 730;

/** Share the plan: a first and a last day, what to leave in, and the file to make. */
export function PlanShareSheet() {
  const { t } = useTranslation();
  const { input } = useSheetRequest<'sheets/plan-share'>();
  const openSheet = useSheetOpener();
  const anchor = useRef<React.ComponentRef<typeof View>>(null);
  const [first, setFirst] = useState(input?.first ?? '');
  const [last, setLast] = useState(() =>
    input ? formatLocalDate(addLocalDays(new Date(`${input.first}T12:00:00`), 6)) : ''
  );
  const [notes, setNotes] = useState(false);
  const [received, setReceived] = useState(false);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(0);
  const [failed, setFailed] = useState(false);
  if (!input) return null;

  const pick = async (which: 'first' | 'last') => {
    const answer = await openSheet('sheets/pick-date', {
      title: t(which === 'first' ? 'plan.share.firstDay' : 'plan.share.lastDay'),
      chosen: which === 'first' ? first : last,
      first: which === 'first' ? input.first : first,
      last: formatLocalDate(addLocalDays(new Date(`${input.first}T12:00:00`), PICK_AHEAD_DAYS)),
    });
    if (answer.kind !== 'selected') return;
    if (which === 'first') {
      setFirst(answer.value);
      if (answer.value > last) setLast(answer.value);
    } else {
      setLast(answer.value);
    }
  };

  const make = async (format: FfiPlanShareFormat) => {
    setBusy(true);
    setFailed(false);
    try {
      const file = fitness.sharePlanFile(first, last, format, notes, received, input.today);
      const calendar = format === FfiPlanShareFormat.Calendar;
      setLeft(calendar ? file.notInCalendar : 0);
      await shareFile({
        content: file.content,
        name: `veloq-plan-${first}-${last}`,
        kind: calendar ? 'ics' : 'csv',
        anchor: anchor as ShareAnchor,
      });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetScrollView testID="plan-share-sheet">
      <SheetHeader title={t('plan.share.title')} onCancel={() => goBack()} />
      <View style={styles.body} ref={anchor}>
        <Stack gap="md">
          <Button
            testID="plan-share-first"
            label={t('plan.share.from', { day: formatShortDateWithWeekday(first) })}
            variant="ghost"
            onPress={() => void pick('first')}
          />
          <Button
            testID="plan-share-last"
            label={t('plan.share.to', { day: formatShortDateWithWeekday(last) })}
            variant="ghost"
            onPress={() => void pick('last')}
          />
          <SwitchRow
            testID="plan-share-notes"
            title={t('plan.share.notes')}
            value={notes}
            onValueChange={setNotes}
          />
          <SwitchRow
            testID="plan-share-received"
            title={t('plan.share.received')}
            value={received}
            onValueChange={setReceived}
          />
          <Button
            testID="plan-share-calendar"
            label={t('plan.share.calendarFile')}
            disabled={busy}
            onPress={() => void make(FfiPlanShareFormat.Calendar)}
          />
          <Button
            testID="plan-share-spreadsheet"
            label={t('plan.share.spreadsheet')}
            variant="secondary"
            disabled={busy}
            onPress={() => void make(FfiPlanShareFormat.Spreadsheet)}
          />
          {left > 0 ? (
            <Txt role="caption" tone="secondary" testID="plan-share-left">
              {t('plan.share.notInCalendar', { count: left })}
            </Txt>
          ) : null}
          {failed ? (
            <Txt role="caption" tone="secondary" testID="plan-share-failed">
              {t('plan.share.failed')}
            </Txt>
          ) : null}
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});
