import React from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiJobControl, settings, type FfiCatchUp } from 'veloqrs';
import { navigateTo } from '@/shared/app/navigation';
import { jobPath, jobTitle } from '../BackgroundJobsActivityBar';
import { controlReasonLine, downloadMoreLine } from '../JobControls';
import { useJobsList } from '@/features/settings/hooks/useBackgroundJobs';
import { formatFileSize } from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
import { Button, Row, SectionTitle, Txt } from '@/shared/ui';
import { RowGroup } from '@/shared/ui/RowGroup';
import { SettingsCard } from '../SettingsCard';
import { settingsStyles } from '../settingsStyles';
import { backupStyles as styles } from './backupStyles';

/** The jobs that fetch or rebuild what the library still owes, each with its own page. */
const CATCH_UP_JOBS = ['rederive', 'originalFiles'] as const;

/**
 * The downloads the library still owes, shown only while there are some. The engine counts them and
 * sets the pace; this draws the figures it read.
 */
export function CatchUpSection({
  catchUp,
  onFaster,
}: {
  catchUp: FfiCatchUp | null | undefined;
  onFaster: () => void;
}) {
  const { t } = useTranslation();
  const { rows } = useJobsList();
  const more = rows
    .find((row) => row.job === 'originalFiles')
    ?.controls.find((state) => state.control === FfiJobControl.DownloadMoreToday);
  if (!catchUp) return null;

  return (
    <>
      <SectionTitle level="group" style={settingsStyles.groupLabel}>
        {t('backup.catchUpTitle')}
      </SectionTitle>
      <SettingsCard>
        <RowGroup>
          <Row
            action={
              catchUp.canGoFaster ? (
                <Button
                  testID="backup-catch-up-faster"
                  label={t('backup.catchUpFaster')}
                  variant="secondary"
                  size="sm"
                  onPress={onFaster}
                />
              ) : undefined
            }
          >
            <View style={styles.fill}>
              <Txt testID="backup-catch-up-stored" role="body">
                {t('backup.catchUpStored', { percent: formatPercent(catchUp.losslessPercent) })}
              </Txt>
              <Txt testID="backup-catch-up-owed" role="caption" tone="secondary">
                {t('backup.catchUpOwed', {
                  count: catchUp.owed,
                  size: formatFileSize(catchUp.bytes),
                })}
              </Txt>
              <Txt testID="backup-catch-up-purpose" role="caption" tone="secondary">
                {t('backgroundJobs.page.purpose.originalFiles')}
              </Txt>
              {catchUp.perDay !== undefined ? (
                <Txt testID="backup-catch-up-pace" role="caption" tone="secondary">
                  {t('backup.catchUpPace', { count: catchUp.perDay })}
                </Txt>
              ) : null}
              {catchUp.perDay !== undefined ? (
                <Txt testID="backup-catch-up-days" role="caption" tone="secondary">
                  {catchUp.daysLeft === undefined
                    ? t('backup.catchUpToday')
                    : t('backup.catchUpDays', { count: catchUp.daysLeft })}
                </Txt>
              ) : null}
            </View>
          </Row>
          {more ? (
            <Row
              testID="backup-catch-up-download-more"
              behaviour="act"
              disabled={!more.enabled}
              accessibilityLabel={t('backgroundJobs.controls.downloadMoreToday')}
              onPress={() => settings.jobCommand('originalFiles', FfiJobControl.DownloadMoreToday)}
            >
              <View style={styles.fill}>
                <Txt role="body">{t('backgroundJobs.controls.downloadMoreToday')}</Txt>
                <Txt testID="backup-catch-up-download-more-line" role="caption" tone="secondary">
                  {more.enabled
                    ? downloadMoreLine(t, more.count ?? 0)
                    : controlReasonLine(t, more.reason)}
                </Txt>
              </View>
            </Row>
          ) : null}
          {CATCH_UP_JOBS.map((job) => (
            <Row
              key={job}
              testID={`backup-catch-up-job-${job}`}
              behaviour="navigate"
              accessibilityLabel={jobTitle(t, job)}
              onPress={() => navigateTo(jobPath(job))}
            >
              <Txt role="body">{jobTitle(t, job)}</Txt>
            </Row>
          ))}
        </RowGroup>
      </SettingsCard>
    </>
  );
}
