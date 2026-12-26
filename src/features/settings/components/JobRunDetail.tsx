import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack as RouterStack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native-paper';
import { settings } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import {
  EmptyState,
  Row,
  RowGroup,
  ScreenSafeAreaView,
  ScreenScrollView,
  SectionTitle,
} from '@/shared/ui';
import { formatClockOrDate, formatDuration } from '@/shared/format/format';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { runEndLine, runLeftLine } from '../lib/runEnd';
import { runBytesLabel, runPartLabel, runPhaseRows } from '../lib/runPart';
import { navigateTo } from '@/shared/app/navigation';
import { BackgroundJobErrors } from './BackgroundJobPage';
import { comparesPool, jobPath, jobTitle, runGlyph, unitCount } from './BackgroundJobsActivityBar';
import { JobRunGroups } from './JobRunGroups';
import { SettingsCard } from './SettingsCard';

/**
 * One past run of a job, opened from its page: when, how long, what it did, why it ended, and
 * the sections, routes and activities it touched by name, each opening its own page.
 */
export function JobRunDetail({ job, id }: { job: string; id: string }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const runId = Number(id);
  // The run itself never changes, but the errors it left clear as their
  // activities are retried, and a reopened library holds other runs.
  const readEngine = useEngineRead(['activities'], [runId]);
  const detail = useMemo(
    () => readEngine(() => (Number.isFinite(runId) ? settings.getJobRunData(runId) : undefined)),
    [runId, readEngine]
  );
  const title = jobTitle(t, job);

  if (detail === undefined) {
    return (
      <ScreenSafeAreaView testID="job-run-screen">
        <RouterStack.Screen options={{ title }} />
        <EmptyState variant="inline" testID="job-run-gone" title={t('backgroundJobs.run.gone')} />
      </ScreenSafeAreaView>
    );
  }

  const { run, durationMs, failures, itemsRecorded, groups } = detail;
  const glyph = runGlyph(run.outcome);
  const left = runLeftLine(t, run.left);
  const { units } = detail;
  const partLabel = runPartLabel(t, run.part);
  const bytesLabel = runBytesLabel(run.bytes);
  const phaseRows = runPhaseRows(t, run.phases);
  const counts: [key: string, label: string, value: string][] = (
    [
      [
        'handled',
        t(comparesPool(job) ? 'backgroundJobs.run.compared' : 'backgroundJobs.run.handled'),
        units.handled,
        run.handled,
      ],
      ['added', t('backgroundJobs.run.added'), units.added, run.added],
      ['changed', t('backgroundJobs.run.changed'), units.changed, run.changed],
      ['retired', t('backgroundJobs.run.retired'), units.retired, run.retired],
      ['failed', t('backgroundJobs.run.failed'), units.failed, run.failed],
    ] as const
  ).flatMap(([key, label, unit, count]) =>
    unit === undefined ? [] : [[key, label, unitCount(t, unit, count)] as [string, string, string]]
  );

  return (
    <ScreenSafeAreaView testID="job-run-screen">
      <RouterStack.Screen options={{ title }} />
      <ScreenScrollView
        contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: spacing.xl }}
      >
        <View>
          <SectionTitle level="group">{t('backgroundJobs.run.why')}</SectionTitle>
          <SettingsCard padding="md">
            <Text style={styles.value} testID="job-run-end">
              {runEndLine(t, run.endedBecause)}
            </Text>
            {left !== null ? (
              <Text style={[styles.detail, secondary]} testID="job-run-left">
                {left}
              </Text>
            ) : null}
          </SettingsCard>
        </View>
        <View>
          <SectionTitle level="group">{t('backgroundJobs.run.when')}</SectionTitle>
          <SettingsCard>
            <RowGroup inset="edge">
              {run.startedAt !== undefined ? (
                <Row testID="job-run-started" value={formatClockOrDate(run.startedAt)}>
                  <Text style={styles.value}>{t('backgroundJobs.run.started')}</Text>
                </Row>
              ) : null}
              <Row
                testID="job-run-finished"
                icon={glyph.icon}
                iconTone={glyph.iconTone}
                value={formatClockOrDate(run.finishedAt)}
              >
                <Text style={styles.value}>{t('backgroundJobs.run.finished')}</Text>
              </Row>
              {durationMs !== undefined ? (
                <Row
                  testID="job-run-duration"
                  value={
                    durationMs < 1000
                      ? t('backgroundJobs.page.runUnderSecond')
                      : formatDuration(durationMs / 1000)
                  }
                >
                  <Text style={styles.value}>{t('backgroundJobs.run.duration')}</Text>
                </Row>
              ) : null}
            </RowGroup>
          </SettingsCard>
        </View>
        {partLabel !== null || bytesLabel !== null ? (
          <View>
            <SectionTitle level="group">{t('backgroundJobs.run.size')}</SectionTitle>
            <SettingsCard>
              <RowGroup inset="edge">
                {partLabel !== null ? (
                  <Row testID="job-run-part" value={partLabel}>
                    <Text style={styles.value}>{t('backgroundJobs.run.partLabel')}</Text>
                  </Row>
                ) : null}
                {bytesLabel !== null ? (
                  <Row testID="job-run-bytes" value={bytesLabel}>
                    <Text style={styles.value}>{t('backgroundJobs.run.bytes')}</Text>
                  </Row>
                ) : null}
              </RowGroup>
            </SettingsCard>
          </View>
        ) : null}
        {phaseRows.length > 0 ? (
          <View>
            <SectionTitle level="group">{t('backgroundJobs.run.phases')}</SectionTitle>
            <SettingsCard>
              <RowGroup inset="edge">
                {phaseRows.map(({ phase, label, millis }) => (
                  <Row
                    key={phase}
                    testID={`job-run-phase-${phase}`}
                    value={
                      millis < 1000
                        ? t('backgroundJobs.page.runUnderSecond')
                        : formatDuration(millis / 1000)
                    }
                  >
                    <Text style={styles.value}>{label}</Text>
                  </Row>
                ))}
              </RowGroup>
            </SettingsCard>
          </View>
        ) : null}
        <View>
          <SectionTitle level="group">{t('backgroundJobs.run.counts')}</SectionTitle>
          {run.countsOwed ? (
            <SettingsCard padding="md">
              <Text style={styles.value} testID="job-run-counts-owed">
                {t('backgroundJobs.run.countsOwed')}
              </Text>
            </SettingsCard>
          ) : (
            <SettingsCard>
              <RowGroup inset="edge">
                {counts.map(([key, label, value]) => (
                  <Row key={key} testID={`job-run-${key}`} value={value}>
                    <Text style={styles.value}>{label}</Text>
                  </Row>
                ))}
              </RowGroup>
            </SettingsCard>
          )}
        </View>
        {itemsRecorded ? (
          <JobRunGroups runId={runId} groups={groups} />
        ) : (
          <Text style={[styles.note, secondary]} testID="job-run-not-listed">
            {t('backgroundJobs.run.notListed')}
          </Text>
        )}
        {/* A run that named what it touched lists its failures above, each opening its own page. */}
        {!itemsRecorded && failures.length > 0 ? (
          <BackgroundJobErrors job={job} failures={failures} />
        ) : null}
        <SettingsCard>
          <RowGroup inset="edge">
            <Row
              testID="job-run-open-job"
              behaviour="navigate"
              accessibilityLabel={t('backgroundJobs.run.openJob')}
              onPress={() => navigateTo(jobPath(job))}
            >
              <Text style={styles.value}>{t('backgroundJobs.run.openJob')}</Text>
            </Row>
          </RowGroup>
        </SettingsCard>
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  value: { ...typography.body },
  detail: { ...typography.caption },
  note: { ...typography.caption, marginHorizontal: layout.screenPadding, marginTop: spacing.md },
});
