import React, { useCallback, useMemo, useState } from 'react';
import type { FfiPlannedEvent } from 'veloqrs';
import { useTranslation } from 'react-i18next';

import { Button, type ButtonProps } from '@/shared/ui';
import { selectLabel } from '@/shared/ui/SelectButton';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';
import { debug } from '@/shared/debug/debug';
import {
  answerForEntry,
  sameAnswer,
  standingAnswer,
  startedFrom,
  type PlanAnswer,
} from '../lib/planAnswer';
import { drawsPlanRow, entryForAnswer, isOpenEntry, readWeekEntries } from '../lib/planEntries';
import type { PlanEntryOption } from '../lib/recordingSheetInputs';

const log = debug.create('PlanRow');

/**
 * The review's Plan row: the entry the recording answers, or Choose. It is drawn when the
 * recording came from an entry or this week holds an open one. It never asks and never holds
 * Save: the choice is read when Save runs.
 */
function readEntriesNow(): FfiPlannedEvent[] {
  try {
    return readWeekEntries(formatLocalDate(new Date()));
  } catch (error) {
    log.warn('Week entries not read', error);
    return [];
  }
}

export function PlanEntryRow({
  pairedEventId,
  lineId,
  chosen,
  onChoose,
  disabled = false,
  style,
  testID = 'review-plan-entry',
}: {
  pairedEventId: number | null;
  lineId: string | null | undefined;
  /** The athlete's choice in the review, undefined until they make one. */
  chosen: PlanAnswer | undefined;
  onChoose: (answer: PlanAnswer) => void;
  disabled?: boolean;
  style?: ButtonProps['style'];
  testID?: string;
}) {
  const { t } = useTranslation();
  const openSheet = useSheetOpener();
  const started = useMemo(() => startedFrom(pairedEventId, lineId), [pairedEventId, lineId]);
  const [entries] = useState<FfiPlannedEvent[]>(readEntriesNow);
  const standing = standingAnswer(chosen, started);

  const options = useMemo<PlanEntryOption[]>(() => {
    const shown = entries.filter(
      (entry) =>
        isOpenEntry(entry) ||
        sameAnswer(answerForEntry(entry), started) ||
        sameAnswer(answerForEntry(entry), standing)
    );
    return shown.map((entry) => ({
      answer: answerForEntry(entry),
      name: entry.name,
      detail: `${formatShortDateWithWeekday(entry.day)} · ${t(`activityTypes.${entry.sport}`, entry.sport)}`,
    }));
  }, [entries, started, standing, t]);

  const open = useCallback(async () => {
    const result = await openSheet('sheets/plan-entry', { entries: options, selected: standing });
    if (result.kind === 'selected') onChoose(result.value);
  }, [openSheet, options, standing, onChoose]);

  if (!drawsPlanRow(entries, started)) return null;

  const entry = entryForAnswer(entries, standing);
  const value =
    standing?.kind === 'none'
      ? t('recording.plan.none', 'None')
      : entry
        ? entry.name
        : t('recording.plan.choose', 'Choose');
  const label = t('recording.plan.row', 'Plan');

  return (
    <Button
      testID={testID}
      variant="secondary"
      size="sm"
      opensMenu
      label={`${label}: ${value}`}
      accessibilityLabel={selectLabel(label, value)}
      disabled={disabled}
      onPress={open}
      style={style}
    />
  );
}
