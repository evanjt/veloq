/**
 * The collection import screen: choose files, an archive or a folder, read what the
 * pick holds in a preview (the totals by class, a page of each class, Import and Discard), then
 * follow the job's total, counts, the entry in hand and, at the end, each file that failed and
 * why. A cancel keeps what is stored. The screen is in one of five states at a time, and every
 * state but the first pins its primary action in a bar under the scrolling body.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import {
  FfiImportClass,
  FfiImportHalt_Tags,
  FfiImportPhase,
  FfiImportRunState,
  type FfiImportHistoryRun,
  type FfiImportProgress,
} from 'veloqrs';

import { formatFullDate } from '@/shared/format/format';
import { navigateTo } from '@/shared/app/navigation';
import { Button, NavRow, Row, ScreenScrollView } from '@/shared/ui';
import { colors, darkColors, spacing, typography } from '@/theme';
import { settingsStyles } from './settingsStyles';

import { useImportCollection, type ImportPreview } from '../hooks/useImportCollection';

interface ImportCollectionProps {
  isDark: boolean;
  /** The run an opened file left for the preview, when the screen is opened on one. */
  runId?: number | undefined;
}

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

const CLASS_LABELS = [
  [FfiImportClass.New, 'importCollection.classNew', 'new'],
  [FfiImportClass.Enhances, 'importCollection.classEnhances', 'enhances'],
  [FfiImportClass.Held, 'importCollection.alreadyStored', 'held'],
  [FfiImportClass.NotActivity, 'importCollection.classNotActivity', 'notActivity'],
  [FfiImportClass.Unsupported, 'importCollection.classUnsupported', 'unsupported'],
  [FfiImportClass.Unreadable, 'importCollection.classUnreadable', 'unreadable'],
] as const;

function shortDate(unix: number): string {
  return formatFullDate(new Date(unix * 1000)); // true-instant: a scanned file's start is stored as UTC
}

export function ImportCollection({ isDark, runId }: ImportCollectionProps) {
  const { t } = useTranslation();
  const {
    progress,
    running,
    scanning,
    refused,
    lowSpace,
    noFiles,
    failure,
    recordPlaced,
    preview,
    history,
    pickFiles,
    pickArchive,
    pickFolder,
    keptFolder,
    keptFolderGone,
    importAgain,
    showClass,
    morePreview,
    confirm,
    dismiss,
    dropRun,
    cancel,
    finish,
  } = useImportCollection(runId);
  const state = importState({ preview, scanning, running, progress });
  const picking = state === 'pick';
  const text = isDark ? styles.textLight : undefined;
  const secondary = isDark ? styles.textSecondaryDark : styles.textSecondary;

  // The failures list carries the failed count in its heading, so the Failed row waits for a
  // running job, which has no list yet.
  const failureListShown = !running && (progress?.failures.length ?? 0) > 0;
  const counts = progress
    ? [
        {
          name: 'alreadyStored',
          label: t('importCollection.alreadyStored'),
          value: progress.alreadyStored - progress.linked,
        },
        {
          name: 'linked',
          label: t('importCollection.classEnhances'),
          value: progress.linked,
        },
        {
          name: 'ambiguous',
          label: t('importCollection.ambiguous'),
          value: progress.ambiguous,
        },
        {
          name: 'notActivity',
          label: t('importCollection.classNotActivity'),
          value: progress.notActivity,
        },
        {
          name: 'skipped',
          label: t('importCollection.classUnsupported'),
          value: progress.skipped,
        },
        {
          name: 'failed',
          label: t('importCollection.failed'),
          value: progress.failed,
          hidden: failureListShown,
        },
        {
          name: 'otherFormat',
          label: t('importCollection.otherFormat'),
          value: progress.otherFormat,
        },
      ].filter((count) => count.value > 0 && !count.hidden)
    : [];
  const halt = progress?.halt;
  const haltText =
    halt?.tag === FfiImportHalt_Tags.Unreadable
      ? t('importCollection.unreadable', { reason: halt.inner.reason })
      : halt?.tag === FfiImportHalt_Tags.Unstorable
        ? t('importCollection.unstorable')
        : null;

  const runLabel =
    state === 'preview'
      ? history.find((run) => run.runId === preview?.runId)?.label
      : state === 'running' || state === 'result'
        ? history[0]?.label
        : undefined;
  const header =
    state === 'preparing'
      ? t('importCollection.scanning')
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
                testID="import-collection-archive"
                label={t('importCollection.chooseArchive')}
                onPress={pickArchive}
                variant="secondary"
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
            {refused ? (
              <Text testID="import-collection-refused" style={[styles.line, secondary]}>
                {t('importCollection.refused')}
              </Text>
            ) : null}
            {failure ? (
              <Text testID="import-collection-failure" style={[styles.line, secondary]}>
                {failure.kind === 'key' ? t(failure.key) : failure.message}
              </Text>
            ) : null}
            <HistoryList runs={history} secondary={secondary} text={text} drop={dropRun} />
          </>
        ) : null}
        {state === 'preparing' ? (
          <Text testID="import-collection-scanning" style={[styles.line, secondary]}>
            {t('importCollection.scanning')}
          </Text>
        ) : null}
        {state === 'preview' && preview ? (
          <PreviewPanel
            preview={preview}
            secondary={secondary}
            text={text}
            showClass={showClass}
            more={morePreview}
          />
        ) : null}
        {state === 'preview' && refused ? (
          <Text testID="import-collection-refused" style={[styles.line, secondary]}>
            {t('importCollection.refused')}
          </Text>
        ) : null}
        {state !== 'pick' && failure ? (
          <Text testID="import-collection-failure" style={[styles.line, secondary]}>
            {failure.kind === 'key' ? t(failure.key) : failure.message}
          </Text>
        ) : null}
        {progress && (state === 'running' || state === 'result') ? (
          <View testID="import-collection-progress">
            <Row>
              <Text style={[styles.title, text]}>{t(titleKey(progress))}</Text>
            </Row>
            <Row testID="import-collection-summary">
              <Text style={[styles.label, text]}>
                {progress.total !== undefined
                  ? t('importCollection.storedOfTotal', {
                      stored: progress.stored,
                      total: progress.total,
                    })
                  : t('importCollection.storedOfSeen', {
                      stored: progress.stored,
                      seen: progress.seen,
                    })}
              </Text>
            </Row>
            {counts.map(({ name, label, value }) => (
              <Row key={name} testID={`import-collection-${name}`}>
                <Text style={[styles.label, secondary]}>{label}</Text>
                <Text style={[styles.value, text]}>{value}</Text>
              </Row>
            ))}
            {recordPlaced !== undefined ? (
              <Row testID="import-collection-record">
                <Text style={[styles.label, secondary]}>{t('importCollection.recordPlaced')}</Text>
                <Text style={[styles.value, text]}>{recordPlaced}</Text>
              </Row>
            ) : null}
            {running && progress.current ? (
              <Text testID="import-collection-current" style={[styles.line, secondary]}>
                {t('importCollection.current')}: {progress.current}
              </Text>
            ) : null}
            {haltText ? (
              <Text testID="import-collection-halt" style={[styles.line, secondary]}>
                {haltText}
              </Text>
            ) : null}
            {failureListShown ? (
              <View testID="import-collection-failures">
                <Text style={[styles.title, text]}>
                  {t('importCollection.failedHeading', { failed: progress.failed })}
                </Text>
                {progress.failures.map((failure, index) => (
                  <Text key={`${failure.name}-${index}`} style={[styles.line, secondary]}>
                    {failure.name}: {failure.reason}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScreenScrollView>
      {state === 'preview' && preview ? (
        <ActionBar>
          <Button
            testID="import-collection-confirm"
            label={t('importCollection.importAction')}
            onPress={confirm}
            disabled={preview.totals.new + preview.totals.enhances === 0}
          />
          <Button
            testID="import-collection-discard"
            label={t('importCollection.discard')}
            onPress={dismiss}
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
          <Button testID="import-collection-done" label={t('common.done')} onPress={finish} />
        </ActionBar>
      ) : null}
    </View>
  );
}

/** The primary and secondary action of a state, pinned under the scrolling body. */
function ActionBar({ children }: { children: React.ReactNode }) {
  return (
    <View testID="import-collection-actions" style={styles.actions}>
      {children}
    </View>
  );
}

interface HistoryListProps {
  runs: FfiImportHistoryRun[];
  secondary: object;
  text: object | undefined;
  drop: (runId: number) => void;
}

/** Past runs, newest first: when, what was stored or, for a scan never confirmed, that nothing was. */
function HistoryList({ runs, secondary, text, drop }: HistoryListProps) {
  const { t } = useTranslation();
  if (runs.length === 0) return null;
  return (
    <View testID="import-collection-history">
      <Text style={[styles.title, text]}>{t('importCollection.historyTitle')}</Text>
      {runs.map((run) => {
        const seen = Object.values(run.outcomes).reduce((sum, n) => sum + n, 0);
        return (
          <View key={run.runId} testID={`import-collection-history-${run.runId}`}>
            <Row>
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
            {!run.confirmed && run.state === FfiImportRunState.Previewed ? (
              <Button
                testID={`import-collection-history-drop-${run.runId}`}
                label={t('importCollection.discard')}
                onPress={() => drop(run.runId)}
                variant="ghost"
              />
            ) : null}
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
  showClass: (kind: FfiImportClass) => void;
  more: () => void;
}

function PreviewPanel({ preview, secondary, text, showClass, more }: PreviewPanelProps) {
  const { t } = useTranslation();
  return (
    <View testID="import-collection-preview">
      <Text style={[styles.title, text]}>{t('importCollection.previewTitle')}</Text>
      {CLASS_LABELS.map(([kind, label, field]) => {
        const count = preview.totals[field];
        if (count === 0) return null;
        return (
          <NavRow
            key={field}
            testID={`import-collection-class-${field}`}
            title={t(label)}
            subtitle={String(count)}
            onPress={() => showClass(kind)}
          />
        );
      })}
      {preview.firstStart !== undefined && preview.lastStart !== undefined ? (
        <Text testID="import-collection-range" style={[styles.line, secondary]}>
          {t('importCollection.range', {
            first: shortDate(preview.firstStart),
            last: shortDate(preview.lastStart),
          })}
        </Text>
      ) : null}
      {preview.sports.length > 0 ? (
        <Text testID="import-collection-sports" style={[styles.line, secondary]}>
          {t('importCollection.sports', {
            sports: preview.sports.map((s) => `${s.sport} ${s.count}`).join(', '),
          })}
        </Text>
      ) : null}
      <View testID="import-collection-entries">
        {preview.entries.map((entry) => (
          <Text key={entry.index} style={[styles.line, secondary]}>
            {entry.name}
            {entry.sport ? `, ${entry.sport}` : ''}
          </Text>
        ))}
      </View>
      {preview.hasMore ? (
        <Button
          testID="import-collection-more"
          label={t('importCollection.showMore')}
          onPress={more}
          variant="ghost"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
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
  textLight: { color: colors.textOnFill },
  textSecondary: { color: colors.textSecondary },
  textSecondaryDark: { color: darkColors.textSecondary },
});
