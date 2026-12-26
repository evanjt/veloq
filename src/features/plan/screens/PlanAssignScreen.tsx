import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, type FfiOpenPastEntry, type FfiPairCandidate } from 'veloqrs';

import {
  lineName,
  useWeekPlanActions,
  useWeekPlanVersion,
  weekOf,
  weekRange,
} from '@/features/fitness';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { ABSENT } from '@/shared/format/absent';
import { formatDistance, formatDuration, formatShortDate } from '@/shared/format/format';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { engineErrorMessage } from '@/shared/native/engineError';
import { formatLocalDate } from '@/shared/time/localDay';
import { Button, Row, Stack, Txt } from '@/shared/ui';
import { showNotice } from '@/shared/ui/Notice';
import { ScreenSafeAreaView } from '@/shared/ui/ScreenSafeAreaView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, spacing } from '@/theme';

import { setLastChange } from '../lib/lastChange';
import { daySheetEntries } from '../lib/planWeek';
import { assignCommand, namedInRefusal, offered, openKey, suggestedKeys } from '../lib/openEntries';

const WEEKS_PER_PAGE = 4;

/**
 * Assign past sessions and races to their activities in one go. It opens on the last four weeks
 * and loads older ones on request. Every box starts empty: the engine's suggestion is only
 * named, and one tap on Select all takes the suggestions, never the rows to choose.
 */
function PlanAssignScreen() {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const openSheet = useSheetOpener();
  const today = formatLocalDate(new Date());
  const [version, refresh] = useWeekPlanVersion();
  const { undoLast } = useWeekPlanActions({ monday: weekOf(today).monday, today, refresh });
  const [pagesShown, setPagesShown] = useState(1);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setChosen] = useState<ReadonlyMap<string, FfiPairCandidate>>(new Map());

  // `version` re-reads after any plan change, so a row answered elsewhere leaves the page.
  const pages = useMemo(() => {
    void version;
    const read = [];
    let before = today;
    for (let i = 0; i < pagesShown; i += 1) {
      const page = fitness.getOpenPastEntries(before, WEEKS_PER_PAGE, today);
      if (!page) break;
      read.push(page);
      before = page.oldestWeek;
      if (!page.more) break;
    }
    return read;
  }, [today, pagesShown, version]);

  const rows = useMemo(() => pages.flatMap((page) => page.entries), [pages]);
  const last = pages[pages.length - 1];
  const firstHeld = pages[0]?.firstWeek ?? null;
  const live = useMemo(() => new Set(rows.map(openKey)), [rows]);
  const count = [...ticked].filter((key) => live.has(key)).length;
  const suggested = suggestedKeys(rows);
  const allSuggested = suggested.length > 0 && suggested.every((key) => ticked.has(key));

  const toggle = useCallback((key: string) => {
    setTicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  const selectAll = () =>
    setTicked((prev) => {
      const next = new Set(prev);
      suggested.forEach((key) => (allSuggested ? next.delete(key) : next.add(key)));
      return next;
    });

  const choose = useCallback(
    async (row: FfiOpenPastEntry) => {
      const [entry] = daySheetEntries([row.entry]);
      if (!entry) return;
      const answer = await openSheet('sheets/plan-activity', { entry, week: row.week, today });
      if (answer.kind !== 'selected') return;
      setChosen((prev) => new Map(prev).set(openKey(row), answer.value));
    },
    [openSheet, today]
  );

  const nameOf = (row: FfiOpenPastEntry | undefined) =>
    row ? (row.entry.line ? lineName(row.entry.line, t) : row.entry.name) : '';

  const assign = () => {
    const command = assignCommand(
      rows.filter((row) => live.has(openKey(row))),
      ticked,
      chosen,
      today
    );
    if (!command) return;
    try {
      const change = fitness.changeWeekPlanAll([command]);
      const message = t('weekPlan.assignDone', { n: count });
      setLastChange(change, message);
      setTicked(new Set());
      setChosen(new Map());
      refresh();
      showNotice({ message, action: { label: t('common.undo'), onPress: undoLast } });
    } catch (error) {
      // Nothing was written: the page reads again and says which row changed.
      const named = namedInRefusal(engineErrorMessage(error));
      const offeredRow = rows.find((r) => offered(r, chosen)?.id === named?.id);
      const name =
        named?.kind === 'entry'
          ? nameOf(rows.find((r) => r.entry.key === named.id))
          : offeredRow && offered(offeredRow, chosen)?.name;
      refresh();
      showNotice({
        message: name ? t('weekPlan.assignChanged', { name }) : t('weekPlan.notSaved'),
      });
    }
  };

  return (
    <ScreenSafeAreaView testID="plan-assign-screen">
      <ScrollView contentContainerStyle={styles.body} testID="plan-assign-scroll">
        <Stack row gap="sm" justify="between" style={styles.bar}>
          <Button
            testID="plan-assign-select-all"
            label={t(allSuggested ? 'weekPlan.assignSelectNone' : 'weekPlan.assignSelectAll')}
            variant="ghost"
            disabled={suggested.length === 0}
            onPress={selectAll}
          />
          <Button
            testID="plan-assign-button"
            label={t('weekPlan.assignButton', { n: count })}
            disabled={count === 0}
            onPress={assign}
          />
        </Stack>
        {rows.length === 0 ? (
          <Txt role="body" tone="secondary" testID="plan-assign-empty">
            {t('weekPlan.assignEmpty')}
          </Txt>
        ) : null}
        {rows.map((row) => {
          const key = openKey(row);
          const activity = offered(row, chosen);
          const when = row.entry.firstDay
            ? formatShortDate(row.entry.firstDay)
            : weekRange(row.week, t);
          const title = `${nameOf(row)} \u00B7 ${when}`;
          if (!activity) {
            return (
              <Row
                key={key}
                testID={`plan-assign-row-${row.entry.key}`}
                behaviour="act"
                accessibilityLabel={`${title}, ${t('weekPlan.assignChoose')}`}
                value={t('weekPlan.assignChoose')}
                onPress={() => void choose(row)}
              >
                <Stack gap="xs" style={styles.cell}>
                  <Txt role="bodyBold" numberOfLines={1}>
                    {title}
                  </Txt>
                  <Txt role="caption" tone="secondary" numberOfLines={1}>
                    {' '}
                  </Txt>
                </Stack>
              </Row>
            );
          }
          const on = ticked.has(key);
          const figures = [
            activity.startsAt,
            activity.movingTime > 0 ? formatDuration(activity.movingTime) : ABSENT,
            activity.distance > 0 ? formatDistance(activity.distance, isMetric) : ABSENT,
          ].join(' \u00B7 ');
          return (
            <Row
              key={key}
              testID={`plan-assign-row-${row.entry.key}`}
              behaviour="act"
              icon={on ? 'checkbox-marked-outline' : 'checkbox-blank-outline'}
              accessibilityLabel={`${title}, ${activity.name}, ${figures}`}
              accessibilityValue={on ? t('common.on') : t('common.off')}
              onPress={() => toggle(key)}
            >
              <Stack gap="xs" style={styles.cell}>
                <Txt role="bodyBold" numberOfLines={1}>
                  {title}
                </Txt>
                <Txt role="caption" tone="secondary" numberOfLines={1}>
                  {`${activity.name} \u00B7 ${figures}`}
                </Txt>
              </Stack>
            </Row>
          );
        })}
        {last?.more ? (
          <Button
            testID="plan-assign-more"
            label={t('weekPlan.assignLoadMore')}
            variant="ghost"
            onPress={() => setPagesShown((n) => n + 1)}
          />
        ) : null}
        {firstHeld ? (
          <Txt role="caption" tone="secondary" testID="plan-assign-held">
            {t('weekPlan.assignHeld', { day: formatShortDate(firstHeld) })}
          </Txt>
        ) : null}
      </ScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md, gap: spacing.sm },
  bar: { alignItems: 'center' },
  cell: { flex: 1 },
});

export default withScreenBoundary(PlanAssignScreen, 'PlanAssign');
