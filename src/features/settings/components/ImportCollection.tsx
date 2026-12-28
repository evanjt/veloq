/**
 * The collection import screen: choose files, an archive or a folder, read what the
 * pick holds in a preview (the engine's summary of what importing it would do, Import and Discard), then
 * follow the job by a bar over its entries with the entry in hand and, at the end, read the
 * engine's result of the run: the rides added with a link to them, what each count opens, and the
 * failures by reason. A confirmed run in the history opens the same result. A cancel keeps what is
 * stored. Between the pick and the preview, a bar follows the copy of
 * the pick onto the phone by its bytes and then the scan by its entries read, with a Cancel that
 * deletes the copy. The screen is in one of five states at a time, and every
 * state but the first pins its primary action in a bar under the scrolling body.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import * as Clipboard from 'expo-clipboard';
import {
  FfiImportClass,
  FfiImportHalt_Tags,
  FfiImportPhase,
  FfiImportRunState,
  FfiWriterHolder,
  type FfiImportHistoryRun,
  type FfiImportPeriod,
  type FfiImportProgress,
  type FfiImportReason,
  type FfiImportResult,
} from 'veloqrs';

import {
  formatDistance,
  formatDuration,
  formatFileSize,
  formatFullDate,
} from '@/shared/format/format';
import { formatDecimal } from '@/shared/format/number';
import { useMetricSystem } from '@/shared/app';
import { navigateTab, navigateTo } from '@/shared/app/navigation';
import { readImportResult } from '@/shared/native/collectionImport';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { routeFromData } from '@/shared/app/entryRoutes';
import {
  Button,
  CollapsibleSection,
  NavRow,
  PressTarget,
  ProgressRow,
  Row,
  ScreenScrollView,
} from '@/shared/ui';
import { colors, darkColors, layout, sequentialRamp, spacing, typography } from '@/theme';
import { settingsStyles } from './settingsStyles';
import type { EntryFilter } from './ImportEntries';
import { importReasonText, importReasonToken } from '../lib/importReasons';

import {
  useImportCollection,
  type ImportPreview,
  type ScanRead,
} from '../hooks/useImportCollection';
import type { StageProgress } from '@/shared/native/importService';

interface ImportCollectionProps {
  isDark: boolean;
  /** The run an opened file left for the preview, when the screen is opened on one. */
  runId?: number | undefined;
  /** Open the file picker once on arrival, for a start that chose files already. */
  pickOnOpen?: boolean | undefined;
}

/** The line a stopped import reads as, by the kind of halt; the engine's own detail is for a report. */
const HALT_TEXT = {
  [FfiImportHalt_Tags.Unreadable]: 'importCollection.haltUnreadable',
  [FfiImportHalt_Tags.Changed]: 'importCollection.haltChanged',
  [FfiImportHalt_Tags.EndedTwice]: 'importCollection.haltEndedTwice',
  [FfiImportHalt_Tags.EndedUnexpectedly]: 'importCollection.haltEndedUnexpectedly',
  [FfiImportHalt_Tags.NoScan]: 'importCollection.haltNoScan',
  [FfiImportHalt_Tags.Unstorable]: 'importCollection.unstorable',
  [FfiImportHalt_Tags.Storage]: 'importCollection.haltStorage',
} as const satisfies Record<Exclude<FfiImportHalt_Tags, FfiImportHalt_Tags.Cancelled>, ParseKeys>;

type ImportState = 'pick' | 'preparing' | 'preview' | 'running' | 'result';

/** The one state the screen is in, from what the hook holds. */
function importState(input: {
  preview: ImportPreview | undefined;
  scanning: boolean;
  running: boolean;
  progress: FfiImportProgress | undefined;
}): ImportState {
  if (input.preview) return 'preview';
  if (input.scanning) return 'preparing';
  if (input.running) return 'running';
  if (input.progress && input.progress.phase !== FfiImportPhase.Idle) return 'result';
  return 'pick';
}

function titleKey(progress: FfiImportProgress) {
  switch (progress.phase) {
    case FfiImportPhase.Running:
      return 'importCollection.runningTitle' as const;
    case FfiImportPhase.Cancelled:
      return 'importCollection.cancelledTitle' as const;
    default:
      return 'importCollection.doneTitle' as const;
  }
}

function shortDate(unix: number): string {
  return formatFullDate(new Date(unix * 1000)); // true-instant: a scanned file's start is stored as UTC
}

export function ImportCollection({ isDark, runId, pickOnOpen }: ImportCollectionProps) {
  const { t } = useTranslation();
  const {
    progress,
    running,
    scanning,
    copy,
    scanRead,
    refused,
    refusedBy,
    lowSpace,
    noFiles,
    folderUnreadable,
    failure,
    recordPlaced,
    preview,
    history,
    pickFiles,
    pickFolder,
    keptFolder,
    keptFolderGone,
    importAgain,
    confirm,
    dismiss,
    dropRun,
    cancel,
    cancelPrepare,
    finish,
  } = useImportCollection(runId);
  const [viewedRun, setViewedRun] = useState<number | undefined>();
  const [guideOpen, setGuideOpen] = useState<string | null>(null);
  const pickedOnOpen = useRef(false);
  useEffect(() => {
    if (!pickOnOpen || pickedOnOpen.current) return;
    pickedOnOpen.current = true;
    void pickFiles();
  }, [pickOnOpen, pickFiles]);
  const live = importState({ preview, scanning, running, progress });
  const refusedText = t(
    refusedBy === FfiWriterHolder.RecordRestore
      ? 'importCollection.refusedByRestore'
      : 'importCollection.refused'
  );
  const state: ImportState = live === 'pick' && viewedRun !== undefined ? 'result' : live;
  const picking = state === 'pick';
  const text = isDark ? styles.textLight : undefined;
  const secondary = isDark ? styles.textSecondaryDark : styles.textSecondary;

  const resultRun = live === 'pick' ? viewedRun : history[0]?.runId;
  const readEngine = useEngineRead(['activities'], [state, resultRun]);
  const result = useMemo(
    () =>
      state === 'result' && resultRun !== undefined
        ? readEngine(() => readImportResult(resultRun))
        : undefined,
    [readEngine, state, resultRun]
  );
  const halt = result?.halt ?? progress?.halt;
  const haltText =
    halt && halt.tag !== FfiImportHalt_Tags.Cancelled ? t(HALT_TEXT[halt.tag]) : null;

  // Back to the pick state, where the files are chosen again.
  const closeResult = () => {
    setViewedRun(undefined);
    if (progress) finish();
  };

  // The run the page shows, found by its id: the one pressed in the history, or the newest.
  const shownRun = history.find((run) => run.runId === resultRun);
  const runLabel =
    state === 'preview'
      ? history.find((run) => run.runId === preview?.runId)?.label
      : state === 'running'
        ? shownRun?.label
        : state === 'result' && shownRun
          ? (shownRun.label ?? t('importCollection.historyUnnamed'))
          : undefined;
  const header =
    state === 'preparing'
      ? t(copy ? 'importCollection.copying' : 'importCollection.scanning')
      : state === 'preview'
        ? (runLabel ?? t('importCollection.previewTitle'))
        : (runLabel ?? (progress ? t(titleKey(progress)) : ''));

  return (
    <View testID="import-collection" style={styles.screen}>
      {picking ? null : (
        <Text testID="import-collection-header" style={[styles.header, text]} numberOfLines={2}>
          {header}
        </Text>
      )}
      <ScreenScrollView
        testID="import-collection-body"
        style={styles.body}
        contentContainerStyle={settingsStyles.scrollContent}
      >
        {picking ? (
          <>
            <Text style={[styles.intro, secondary]}>{t('importCollection.intro')}</Text>
            <View style={styles.buttons}>
              <Button
                testID="import-collection-files"
                label={t('importCollection.chooseFiles')}
                onPress={pickFiles}
              />
              <Button
                testID="import-collection-folder"
                label={t('importCollection.chooseFolder')}
                onPress={pickFolder}
                variant="secondary"
              />
              <Button
                testID="import-collection-link-browser"
                label={t('filesSource.linkBrowserButton')}
                onPress={() => navigateTo('/linked-devices')}
                variant="secondary"
                icon="laptop"
              />
              {keptFolder ? (
                <Button
                  testID="import-collection-again"
                  label={t('importCollection.importAgain', { name: keptFolder.name })}
                  onPress={importAgain}
                />
              ) : null}
            </View>
            <View testID="import-collection-guide" style={styles.guide}>
              <Text style={[styles.guideHeading, text]}>{t('importCollection.guideTitle')}</Text>
              <Text style={[styles.line, secondary]}>{t('importCollection.guideIntro')}</Text>
              {GUIDE_ROWS.map(({ kind, title, steps }) => (
                <CollapsibleSection
                  key={kind}
                  testID={`import-collection-guide-${kind}`}
                  title={t(title)}
                  expanded={guideOpen === kind}
                  onToggle={(open) => setGuideOpen(open ? kind : null)}
                >
                  <Text style={[styles.line, secondary]}>{t(steps)}</Text>
                  <Text style={[styles.line, secondary]}>{t('importCollection.guideZip')}</Text>
                </CollapsibleSection>
              ))}
            </View>
            {keptFolder && keptFolderGone ? (
              <Text testID="import-collection-folder-gone" style={[styles.line, secondary]}>
                {t('importCollection.folderGone', { name: keptFolder.name })}
              </Text>
            ) : null}
            {lowSpace ? (
              <Text testID="import-collection-low-space" style={[styles.line, secondary]}>
                {t('importCollection.lowSpace')}
              </Text>
            ) : null}
            {noFiles ? (
              <Text testID="import-collection-no-files" style={[styles.line, secondary]}>
                {t('importCollection.noFiles')}
              </Text>
            ) : null}
            {folderUnreadable ? (
              <Text testID="import-collection-folder-unreadable" style={[styles.line, secondary]}>
                {t('importCollection.folderGone', { name: folderUnreadable })}
              </Text>
            ) : null}
            {refused ? (
              <Text testID="import-collection-refused" style={[styles.line, secondary]}>
                {refusedText}
              </Text>
            ) : null}
            {failure ? (
              <Text testID="import-collection-failure" style={[styles.line, secondary]}>
                {failure.kind === 'key' ? t(failure.key) : failure.message}
              </Text>
            ) : null}
            <HistoryList
              runs={history}
              secondary={secondary}
              text={text}
              drop={dropRun}
              open={setViewedRun}
            />
          </>
        ) : null}
        {state === 'preparing' ? (
          <PreparingPanel copy={copy} scan={scanRead} secondary={secondary} />
        ) : null}
        {state === 'preview' && preview ? (
          <PreviewPanel preview={preview} secondary={secondary} text={text} isDark={isDark} />
        ) : null}
        {state === 'preview' && refused ? (
          <Text testID="import-collection-refused" style={[styles.line, secondary]}>
            {refusedText}
          </Text>
        ) : null}
        {state !== 'pick' && failure ? (
          <Text testID="import-collection-failure" style={[styles.line, secondary]}>
            {failure.kind === 'key' ? t(failure.key) : failure.message}
          </Text>
        ) : null}
        {progress && state === 'running' ? (
          <RunningPanel progress={progress} secondary={secondary} />
        ) : null}
        {state === 'result' ? (
          <ResultPanel
            runId={resultRun}
            result={result}
            progress={progress}
            recordPlaced={recordPlaced}
            haltText={haltText}
            secondary={secondary}
            text={text}
          />
        ) : null}
      </ScreenScrollView>
      {state === 'preview' && preview ? (
        <ActionBar>
          <Button
            testID="import-collection-confirm"
            label={t('importCollection.importAction')}
            onPress={confirm}
            disabled={preview.totals.new + preview.totals.enhances + preview.wellnessDays === 0}
          />
          <Button
            testID="import-collection-discard"
            label={t('importCollection.discard')}
            onPress={dismiss}
            variant="secondary"
          />
        </ActionBar>
      ) : null}
      {state === 'preparing' ? (
        <ActionBar>
          <Button
            testID="import-collection-prepare-cancel"
            label={t('common.cancel')}
            onPress={cancelPrepare}
            variant="secondary"
          />
        </ActionBar>
      ) : null}
      {state === 'running' ? (
        <ActionBar>
          <Button
            testID="import-collection-cancel"
            label={t('importCollection.cancel')}
            onPress={cancel}
            variant="secondary"
          />
        </ActionBar>
      ) : null}
      {state === 'result' ? (
        <ActionBar>
          <Button testID="import-collection-done" label={t('common.done')} onPress={closeResult} />
          {result && wellnessMissed(result) ? (
            <Button
              testID="import-collection-wellness-again"
              label={t('importCollection.wellnessAgain')}
              onPress={closeResult}
              variant="secondary"
            />
          ) : null}
        </ActionBar>
      ) : null}
    </View>
  );
}

/**
 * Whether the run's export files held wellness days it did not store, or were not read to their
 * end. The day write is an upsert, so importing the files again stores what was missed.
 */
function wellnessMissed(result: FfiImportResult): boolean {
  return result.wellnessFound > result.wellnessDays || result.wellnessUnread;
}

/** The primary and secondary action of a state, pinned under the scrolling body. */
function ActionBar({ children }: { children: React.ReactNode }) {
  return (
    <View testID="import-collection-actions" style={styles.actions}>
      {children}
    </View>
  );
}

interface PreparingPanelProps {
  copy: StageProgress | undefined;
  scan: ScanRead | undefined;
  secondary: object;
}

/**
 * The copy's bar by bytes, with the files copied of those found for more than one, while the pick
 * is copied; then the scan's bar by entries read of the total, or the count alone while the
 * collection has not said its total.
 */
function PreparingPanel({ copy, scan, secondary }: PreparingPanelProps) {
  const { t } = useTranslation();
  if (copy) {
    return (
      <View style={styles.preparing}>
        <ProgressRow
          label={t('importCollection.copying')}
          done={copy.bytes}
          total={copy.totalBytes}
          indeterminate={copy.totalBytes <= 0}
          counts={
            copy.totalBytes > 0
              ? t('importCollection.copiedOfSize', {
                  copied: formatFileSize(copy.bytes),
                  size: formatFileSize(copy.totalBytes),
                })
              : formatFileSize(copy.bytes)
          }
          labelTestID="import-collection-copying"
          barTestID="import-collection-copy-bar"
          countsTestID="import-collection-copy-counts"
        >
          {copy.totalFiles > 1 ? (
            <Text testID="import-collection-copy-files" style={[styles.detail, secondary]}>
              {t('importCollection.filesOfTotal', {
                files: copy.files,
                total: copy.totalFiles,
              })}
            </Text>
          ) : null}
        </ProgressRow>
      </View>
    );
  }
  const total = scan?.total ?? 0;
  return (
    <View style={styles.preparing}>
      <ProgressRow
        label={t('importCollection.scanning')}
        done={scan?.seen ?? 0}
        total={total}
        indeterminate={total <= 0}
        counts={
          scan === undefined
            ? undefined
            : total > 0
              ? t('importCollection.scanningOf', { seen: scan.seen, total })
              : t('importCollection.scanningSeen', { seen: scan.seen })
        }
        labelTestID="import-collection-scanning"
        barTestID="import-collection-scan-bar"
        countsTestID="import-collection-scan-counts"
      />
    </View>
  );
}

interface HistoryListProps {
  runs: FfiImportHistoryRun[];
  secondary: object;
  text: object | undefined;
  drop: (runId: number) => void;
  open: (runId: number) => void;
}

/** Past runs, newest first: when, what was stored or, for a scan never confirmed, that nothing was. */
function HistoryList({ runs, secondary, text, drop, open }: HistoryListProps) {
  const { t } = useTranslation();
  if (runs.length === 0) return null;
  return (
    <View testID="import-collection-history">
      <Text style={[styles.title, text]}>{t('importCollection.historyTitle')}</Text>
      {runs.map((run) => {
        const seen = Object.values(run.outcomes).reduce((sum, n) => sum + n, 0);
        const discard =
          !run.confirmed && run.state === FfiImportRunState.Previewed ? (
            <Button
              testID={`import-collection-history-drop-${run.runId}`}
              label={t('importCollection.discard')}
              onPress={() => drop(run.runId)}
              variant="ghost"
            />
          ) : undefined;
        const summary = (
          <>
            <Row action={discard}>
              <Text style={[styles.label, text]}>
                {run.label ?? t('importCollection.historyUnnamed')}
              </Text>
              <Text style={[styles.value, secondary]}>{shortDate(run.startedAt)}</Text>
            </Row>
            <Text style={[styles.line, secondary]}>
              {run.confirmed
                ? t('importCollection.storedOfSeen', {
                    stored: run.outcomes.stored + run.outcomes.ambiguous,
                    seen,
                  })
                : t('importCollection.historyNotImported')}
            </Text>
          </>
        );
        // Only a confirmed run is a press target. Discard is never inside one, so a screen reader
        // reaches it as a control of its own.
        return run.confirmed ? (
          <PressTarget
            key={run.runId}
            testID={`import-collection-history-${run.runId}`}
            accessibilityRole="button"
            onPress={() => open(run.runId)}
          >
            {summary}
          </PressTarget>
        ) : (
          <View key={run.runId} testID={`import-collection-history-${run.runId}`}>
            {summary}
          </View>
        );
      })}
    </View>
  );
}

interface PreviewPanelProps {
  preview: ImportPreview;
  secondary: object;
  text: object | undefined;
  isDark: boolean;
}

function openEntries(
  runId: number,
  filter: EntryFilter,
  extra: {
    year?: number | undefined;
    reason?: FfiImportReason | undefined;
    kind?: FfiImportClass;
  } = {}
) {
  const params: Record<string, string> = { runId: String(runId), filter };
  if (extra.year !== undefined) params.year = String(extra.year);
  if (extra.reason !== undefined) params.reason = importReasonToken(extra.reason);
  if (extra.kind !== undefined) params.kind = String(extra.kind);
  navigateTo(routeFromData({ pathname: '/import-entries', params }));
}

interface RunningPanelProps {
  progress: FfiImportProgress;
  secondary: object;
}

/** A running job: a bar over the entries seen of the total, the stored count and the entry in hand. */
function RunningPanel({ progress, secondary }: RunningPanelProps) {
  const { t } = useTranslation();
  const total = progress.total ?? 0;
  const counts =
    progress.total !== undefined
      ? t('importCollection.storedOfTotal', { stored: progress.stored, total: progress.total })
      : t('importCollection.storedOfSeen', { stored: progress.stored, seen: progress.seen });
  return (
    <View testID="import-collection-progress" style={styles.preparing}>
      <ProgressRow
        label={t('importCollection.runningTitle')}
        done={progress.seen}
        total={total}
        indeterminate={total <= 0}
        counts={counts}
        barTestID="import-collection-run-bar"
        countsTestID="import-collection-summary"
      >
        {progress.current ? (
          <Text testID="import-collection-current" style={[styles.detail, secondary]}>
            {t('importCollection.current')}: {progress.current}
          </Text>
        ) : null}
      </ProgressRow>
    </View>
  );
}

interface ResultPanelProps {
  runId: number | undefined;
  result: FfiImportResult | undefined;
  progress: FfiImportProgress | undefined;
  recordPlaced: number | undefined;
  haltText: string | null;
  secondary: object;
  text: object | undefined;
}

/**
 * What an import did, from the engine's result of the run: a halt first when it stopped, the rides
 * added with their span, distance and time, a row to the feed narrowed to them, the sports, a row
 * for each other count that opens what it counts, and the failures by reason with a Copy. A run
 * with no result read shows the job's stored-of-seen line alone.
 */
function ResultPanel({
  runId,
  result,
  progress,
  recordPlaced,
  haltText,
  secondary,
  text,
}: ResultPanelProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const stopped =
    progress?.phase === FfiImportPhase.Cancelled
      ? t('importCollection.cancelledTitle')
      : progress?.phase === FfiImportPhase.Stopped || result?.state === FfiImportRunState.Stopped
        ? t('importCollection.stoppedTitle')
        : null;
  const haltLine = (
    <>
      {stopped ? (
        <Text testID="import-collection-stopped" style={[styles.line, secondary]}>
          {stopped}
        </Text>
      ) : null}
      {haltText ? (
        <Text testID="import-collection-halt" style={[styles.line, secondary]}>
          {haltText}
        </Text>
      ) : null}
    </>
  );
  const placed =
    recordPlaced !== undefined ? (
      <Row testID="import-collection-record">
        <Text style={[styles.label, secondary]}>{t('importCollection.recordPlaced')}</Text>
        <Text style={[styles.value, text]}>{recordPlaced}</Text>
      </Row>
    ) : null;

  if (!result || runId === undefined) {
    return (
      <View testID="import-collection-progress">
        {haltLine}
        {progress ? (
          <Row testID="import-collection-summary">
            <Text style={[styles.label, text]}>
              {t('importCollection.storedOfSeen', {
                stored: progress.stored,
                seen: progress.seen,
              })}
            </Text>
          </Row>
        ) : null}
        {placed}
      </View>
    );
  }

  const open = (filter: EntryFilter, extra: Parameters<typeof openEntries>[2] = {}) =>
    openEntries(runId, filter, extra);
  const counts: { name: string; filter: EntryFilter; label: string; value: number }[] = [
    {
      name: 'possibleDuplicates',
      filter: 'possibleDuplicates',
      label: t('importCollection.possibleDuplicates'),
      value: result.possibleDuplicates,
    },
    {
      name: 'linked',
      filter: 'enhances',
      label: t('importCollection.classEnhances'),
      value: result.linked,
    },
    {
      name: 'held',
      filter: 'held',
      label: t('importCollection.alreadyStored'),
      value: result.held,
    },
  ];
  const copyFailures = () =>
    void Clipboard.setStringAsync(
      result.failures
        .map((group) => `${importReasonText(t, group.reason)}: ${group.count}`)
        .join('\n')
    );

  return (
    <View testID="import-collection-result" style={styles.resultBody}>
      {haltLine}
      {result.stored > 0 ? (
        <View testID="import-collection-result-headline" style={styles.headline}>
          <Text style={[styles.headlineCount, text]}>{formatDecimal(result.stored, 0)}</Text>
          <Text style={[styles.line, secondary]}>{t('importCollection.resultAdded')}</Text>
          {result.firstStart !== undefined && result.lastStart !== undefined ? (
            <Text testID="import-collection-result-range" style={[styles.line, secondary]}>
              {t('importCollection.range', {
                first: shortDate(result.firstStart),
                last: shortDate(result.lastStart),
              })}
            </Text>
          ) : null}
          {result.distance > 0 || result.elapsed > 0 ? (
            <Text testID="import-collection-result-totals" style={[styles.line, secondary]}>
              {t('importCollection.headlineTotals', {
                distance: formatDistance(result.distance, isMetric),
                time: formatDuration(result.elapsed),
              })}
            </Text>
          ) : null}
        </View>
      ) : result.wellnessDays === 0 ? (
        <Text testID="import-collection-summary" style={[styles.line, secondary]}>
          {t('importCollection.resultNothingAdded')}
        </Text>
      ) : null}
      {result.wellnessDays > 0 ? (
        <Text testID="import-collection-result-wellness" style={[styles.line, secondary]}>
          {t('importCollection.resultWellnessDays', { count: result.wellnessDays })}
        </Text>
      ) : null}
      {wellnessMissed(result) ? (
        <Text testID="import-collection-result-wellness-missed" style={[styles.line, text]}>
          {result.wellnessFound > result.wellnessDays
            ? t('importCollection.resultWellnessNotStored', {
                count: result.wellnessFound - result.wellnessDays,
              })
            : t('importCollection.resultWellnessUnread')}
        </Text>
      ) : null}
      {result.stored > 0 ? (
        <NavRow
          testID="import-collection-result-feed"
          title={t('importCollection.resultFeed')}
          subtitle={String(result.stored)}
          onPress={() => navigateTab({ pathname: '/', params: { importRun: String(runId) } })}
        />
      ) : null}
      {result.sports.length > 0 ? (
        <View testID="import-collection-result-sports" style={styles.chips}>
          {result.sports.map((sport) => (
            <View key={sport.sport} style={styles.chip}>
              <Text style={[styles.chipText, secondary]}>
                {t(`activityTypes.${sport.sport}` as never, sport.sport) as string}{' '}
                {formatDecimal(sport.count, 0)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {counts.map(({ name, filter, label, value }) =>
        value > 0 ? (
          <NavRow
            key={name}
            testID={`import-collection-result-${name}`}
            title={label}
            subtitle={String(value)}
            onPress={() => open(filter)}
          />
        ) : null
      )}
      {result.notActivity > 0 ? (
        <NavRow
          testID="import-collection-result-notActivity"
          title={t('importCollection.classNotActivity')}
          subtitle={String(result.notActivity)}
          onPress={() => open('refused', { kind: FfiImportClass.NotActivity })}
        />
      ) : null}
      {result.copies > 0 ? (
        <Row testID="import-collection-result-copies">
          <Text style={[styles.label, secondary]}>{t('importCollection.copies')}</Text>
          <Text style={[styles.value, text]}>{formatDecimal(result.copies, 0)}</Text>
        </Row>
      ) : null}
      {result.skipped > 0 ? (
        <NavRow
          testID="import-collection-result-skipped"
          title={t('importCollection.classUnsupported')}
          subtitle={String(result.skipped)}
          onPress={() => open('refused', { kind: FfiImportClass.Unsupported })}
        />
      ) : null}
      {placed}
      {result.failures.length > 0 ? (
        <View testID="import-collection-failures-by-reason">
          <Text style={[styles.title, text]}>
            {t('importCollection.failedHeading', { failed: result.failed })}
          </Text>
          {result.failures.map((group, index) => (
            <NavRow
              key={`${group.reason}-${index}`}
              testID={`import-collection-failure-${index}`}
              title={importReasonText(t, group.reason)}
              subtitle={String(group.count)}
              onPress={() =>
                open('refused', { reason: group.reason, kind: FfiImportClass.Unreadable })
              }
            />
          ))}
          <Button
            testID="import-collection-failures-copy"
            label={t('importCollection.copyFailures')}
            onPress={copyFailures}
            variant="ghost"
          />
        </View>
      ) : null}
    </View>
  );
}

function periodTotal(counts: FfiImportPeriod): number {
  return counts.new + counts.enhances + counts.held;
}

function PreviewPanel({ preview, secondary, text, isDark }: PreviewPanelProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const ramp = isDark ? sequentialRamp.dark : sequentialRamp.light;
  const fills = { new: ramp[4], enhances: ramp[2], held: ramp[1] };
  const { totals } = preview;
  const rows: { filter: EntryFilter; label: string; count: number }[] = [
    { filter: 'new', label: t('importCollection.classNew'), count: totals.new },
    {
      filter: 'possibleDuplicates',
      label: t('importCollection.possibleDuplicates'),
      count: preview.possibleDuplicates,
    },
    { filter: 'enhances', label: t('importCollection.classEnhances'), count: totals.enhances },
    { filter: 'held', label: t('importCollection.alreadyStored'), count: totals.held },
  ];
  // Newest year first, and a period with no dated start last.
  const bars = [
    ...[...preview.years]
      .sort((a, b) => b.year - a.year)
      .map((y) => ({
        key: String(y.year),
        year: y.year as number | undefined,
        title: String(y.year),
        counts: y.counts,
      })),
    ...(periodTotal(preview.undated) > 0
      ? [
          {
            key: 'undated',
            year: undefined as number | undefined,
            title: t('importCollection.undated'),
            counts: preview.undated,
          },
        ]
      : []),
  ];
  const widest = Math.max(1, ...bars.map((bar) => periodTotal(bar.counts)));

  return (
    <View testID="import-collection-preview">
      {totals.new > 0 ? (
        <View testID="import-collection-headline" style={styles.headline}>
          <Text style={[styles.headlineCount, text]}>{formatDecimal(totals.new, 0)}</Text>
          <Text style={[styles.line, secondary]}>{t('importCollection.headlineNew')}</Text>
          {preview.firstStart !== undefined && preview.lastStart !== undefined ? (
            <Text testID="import-collection-range" style={[styles.line, secondary]}>
              {t('importCollection.range', {
                first: shortDate(preview.firstStart),
                last: shortDate(preview.lastStart),
              })}
            </Text>
          ) : null}
          {preview.distance > 0 || preview.elapsed > 0 ? (
            <Text testID="import-collection-totals" style={[styles.line, secondary]}>
              {t('importCollection.headlineTotals', {
                distance: formatDistance(preview.distance, isMetric),
                time: formatDuration(preview.elapsed),
              })}
            </Text>
          ) : null}
        </View>
      ) : null}
      {preview.wellnessDays > 0 ? (
        <Text testID="import-collection-wellness" style={[styles.line, secondary]}>
          {t('importCollection.wellnessDays', { count: preview.wellnessDays })}
        </Text>
      ) : null}
      {bars.map((bar) => {
        const total = periodTotal(bar.counts);
        const press = () => openEntries(preview.runId, 'new', { year: bar.year });
        return (
          <PressTarget
            key={bar.key}
            testID={
              bar.year === undefined
                ? 'import-collection-undated'
                : `import-collection-year-${bar.year}`
            }
            accessibilityRole="button"
            accessibilityLabel={t('importCollection.yearCounts', {
              year: bar.title,
              new: bar.counts.new,
              enhances: bar.counts.enhances,
              held: bar.counts.held,
            })}
            onPress={press}
            style={styles.barRow}
          >
            <Text style={[styles.barYear, secondary]}>{bar.title}</Text>
            <View style={styles.barTrack}>
              <View style={[styles.barStack, { width: `${(total / widest) * 100}%` }]}>
                {(['new', 'enhances', 'held'] as const).map((kind) =>
                  bar.counts[kind] > 0 ? (
                    <View
                      key={kind}
                      style={{ flex: bar.counts[kind], backgroundColor: fills[kind] }}
                    />
                  ) : null
                )}
              </View>
            </View>
            <Text style={[styles.value, text]}>{formatDecimal(total, 0)}</Text>
          </PressTarget>
        );
      })}
      {rows.map(({ filter, label, count }) =>
        count === 0 ? null : (
          <NavRow
            key={filter}
            testID={`import-collection-class-${filter}`}
            title={label}
            subtitle={String(count)}
            onPress={() => openEntries(preview.runId, filter)}
          />
        )
      )}
      {totals.copies > 0 ? (
        <Row testID="import-collection-class-copies">
          <Text style={[styles.label, secondary]}>{t('importCollection.copies')}</Text>
          <Text style={[styles.value, text]}>{formatDecimal(totals.copies, 0)}</Text>
        </Row>
      ) : null}
      {preview.refusals.length > 0 ? (
        <View testID="import-collection-refusals">
          <Text style={[styles.title, text]}>{t('importCollection.refusedTitle')}</Text>
          {preview.refusals.map((refusal, index) => (
            <NavRow
              key={`${refusal.kind}-${refusal.reason}`}
              testID={`import-collection-refusal-${index}`}
              title={importReasonText(t, refusal.reason)}
              subtitle={String(refusal.count)}
              onPress={() =>
                openEntries(preview.runId, 'refused', {
                  reason: refusal.reason,
                  kind: refusal.kind,
                })
              }
            />
          ))}
        </View>
      ) : null}
      {preview.sports.length > 0 ? (
        <View testID="import-collection-sports" style={styles.chips}>
          {preview.sports.map((sport) => (
            <View key={sport.sport} style={styles.chip}>
              <Text style={[styles.chipText, secondary]}>
                {t(`activityTypes.${sport.sport}` as never, sport.sport) as string}{' '}
                {formatDecimal(sport.count, 0)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Rows carry the service's name because the athlete looks for their own, while the importer still reads by shape. */
const GUIDE_ROWS: readonly { kind: string; title: ParseKeys; steps: ParseKeys }[] = [
  {
    kind: 'activities',
    title: 'importCollection.guideActivitiesTitle',
    steps: 'importCollection.guideActivitiesSteps',
  },
  {
    kind: 'device',
    title: 'importCollection.guideDeviceTitle',
    steps: 'importCollection.guideDeviceSteps',
  },
];

const styles = StyleSheet.create({
  guide: { paddingTop: spacing.md },
  guideHeading: { ...typography.bodyBold, paddingHorizontal: spacing.md },
  screen: { flex: 1 },
  body: { flex: 1 },
  header: { ...typography.bodyBold, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  actions: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  intro: { ...typography.body, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  buttons: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  title: { ...typography.bodyBold, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  label: { ...typography.bodySmall, flex: 1 },
  value: { ...typography.bodySmallBold },
  line: { ...typography.bodySmall, paddingHorizontal: spacing.md, paddingTop: spacing.xs },
  headline: { paddingBottom: spacing.sm },
  headlineCount: {
    ...typography.screenTitle,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    minHeight: layout.minTapTarget,
  },
  barYear: { ...typography.bodySmall, width: spacing.xxl + spacing.md },
  barTrack: { flex: 1, flexDirection: 'row' },
  barStack: {
    flexDirection: 'row',
    height: spacing.md,
    borderRadius: layout.borderRadiusXs,
    overflow: 'hidden',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  chip: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  chipText: { ...typography.bodySmall },
  preparing: { paddingHorizontal: spacing.md, paddingTop: spacing.md },
  resultBody: { paddingBottom: spacing.md },
  detail: { ...typography.bodySmall },
  textLight: { color: colors.textOnFill },
  textSecondary: { color: colors.textSecondary },
  textSecondaryDark: { color: darkColors.textSecondary },
});
