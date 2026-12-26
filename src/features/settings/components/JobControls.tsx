import React from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  FfiControlReason_Tags,
  FfiJobControl,
  type FfiControlReason,
  type FfiJobControlState,
  type FfiJobRow,
} from 'veloqrs';

import { InlineNotice, Row, RowGroup, SectionTitle } from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';
import { formatClockOrDate } from '@/shared/format/format';
import { SettingsCard, SettingsNotice } from './SettingsCard';
import { settingsStyles } from './settingsStyles';

/** The order the buttons are drawn in, whatever order the engine lists them. */
const CONTROL_ORDER = [
  FfiJobControl.Pause,
  FfiJobControl.Resume,
  FfiJobControl.RunNow,
  FfiJobControl.CancelRun,
  FfiJobControl.CatchUpFaster,
  FfiJobControl.SlowerPace,
  FfiJobControl.RetryFailed,
  FfiJobControl.DownloadMoreToday,
  FfiJobControl.OpenSource,
] as const;

const CONTROL_NAMES: Record<FfiJobControl, string> = {
  [FfiJobControl.Pause]: 'pause',
  [FfiJobControl.Resume]: 'resume',
  [FfiJobControl.RunNow]: 'runNow',
  [FfiJobControl.CancelRun]: 'cancelRun',
  [FfiJobControl.CatchUpFaster]: 'catchUpFaster',
  [FfiJobControl.SlowerPace]: 'slowerPace',
  [FfiJobControl.RetryFailed]: 'retryFailed',
  [FfiJobControl.DownloadMoreToday]: 'downloadMoreToday',
  [FfiJobControl.OpenSource]: 'openSource',
};

function controlLabel(t: TFunction, control: FfiJobControl): string {
  switch (control) {
    case FfiJobControl.Pause:
      return t('backgroundJobs.controls.pause');
    case FfiJobControl.Resume:
      return t('backgroundJobs.controls.resume');
    case FfiJobControl.RunNow:
      return t('backgroundJobs.controls.runNow');
    case FfiJobControl.CancelRun:
      return t('backgroundJobs.controls.cancelRun');
    case FfiJobControl.CatchUpFaster:
      return t('backgroundJobs.controls.catchUpFaster');
    case FfiJobControl.SlowerPace:
      return t('backgroundJobs.controls.slowerPace');
    case FfiJobControl.DownloadMoreToday:
      return t('backgroundJobs.controls.downloadMoreToday');
    case FfiJobControl.OpenSource:
      return t('backgroundJobs.controls.openSource');
    default:
      return t('backgroundJobs.controls.retryFailed');
  }
}

/** The line under Download more today: how many more requests it uses, as the engine counted. */
export function downloadMoreLine(t: TFunction, count: number): string {
  return t('backgroundJobs.controls.effect.downloadMoreToday', { count });
}

/** One line saying what the control does to this job, where the job differs from the rest. */
function effectLine(
  t: TFunction,
  job: string,
  state: FfiJobControlState,
  perDay: number | undefined
): string {
  const control = state.control;
  switch (control) {
    case FfiJobControl.Pause:
      return job === 'elevationBackfill'
        ? t('backgroundJobs.controls.effect.pauseElevation')
        : t('backgroundJobs.controls.effect.pause');
    case FfiJobControl.Resume:
      return t('backgroundJobs.controls.effect.resume');
    case FfiJobControl.RunNow:
      return t('backgroundJobs.controls.effect.runNow');
    case FfiJobControl.CancelRun:
      if (job === 'cutover') return t('backgroundJobs.controls.effect.cancelCutover');
      if (job === 'collectionImport') return t('backgroundJobs.controls.effect.cancelImport');
      if (job === 'detection') return t('backgroundJobs.controls.effect.cancelDetection');
      if (job === 'backup') return t('backgroundJobs.controls.effect.cancelBackup');
      return t('backgroundJobs.controls.effect.cancel');
    case FfiJobControl.CatchUpFaster:
      return perDay === undefined
        ? t('backgroundJobs.controls.effect.catchUp')
        : t('backgroundJobs.controls.effect.catchUpPace', { count: perDay });
    case FfiJobControl.SlowerPace:
      return t('backgroundJobs.controls.effect.slowerPace');
    case FfiJobControl.DownloadMoreToday:
      return downloadMoreLine(t, state.count ?? 0);
    case FfiJobControl.OpenSource:
      return t('backgroundJobs.controls.effect.openSource');
    default:
      return t('backgroundJobs.controls.effect.retryFailed');
  }
}

/** Why a control cannot be taken, or was refused, in the athlete's words. */
export function controlReasonLine(t: TFunction, reason: FfiControlReason | undefined): string {
  switch (reason?.tag) {
    case FfiControlReason_Tags.HeldUntil:
      return t('backgroundJobs.controls.reason.heldUntil', {
        time: formatClockOrDate(reason.inner.untilMs),
      });
    case FfiControlReason_Tags.NothingOwed:
      return t('backgroundJobs.controls.reason.nothingOwed');
    case FfiControlReason_Tags.AlreadyRunning:
      return t('backgroundJobs.controls.reason.alreadyRunning');
    case FfiControlReason_Tags.Offline:
      return t('backgroundJobs.controls.reason.offline');
    case FfiControlReason_Tags.NotStoppable:
      return t('backgroundJobs.controls.reason.notStoppable');
    case FfiControlReason_Tags.WaitsBehind:
      return t('backgroundJobs.controls.reason.waitsBehind');
    case FfiControlReason_Tags.RouteMatchingOff:
      return t('backgroundJobs.controls.reason.routeMatchingOff');
    case FfiControlReason_Tags.SignedOut:
      return t('backgroundJobs.controls.reason.signedOut');
    default:
      return t('backgroundJobs.controls.reason.notOffered');
  }
}

/** The sentence saying why a job offers no pause or cancel. */
function notStoppableLine(t: TFunction, job: string): string {
  switch (job) {
    case 'passRecount':
      return t('backgroundJobs.controls.notStoppable.passRecount');
    case 'libraryCopy':
      return t('backgroundJobs.controls.notStoppable.libraryCopy');
    default:
      return t('backgroundJobs.controls.notStoppable.default');
  }
}

interface JobControlsProps {
  row: FfiJobRow;
  /** The day's request share this job draws on, for the pace "Catch up faster" names. */
  perDay?: number | undefined;
  /** A refused command's reason, drawn in the notice; `null` when there is none. */
  refused: FfiControlReason | null;
  onControl: (control: FfiJobControl) => void;
  onDismissRefusal: () => void;
}

/** What the engine lists for one job, drawn as it lists it and nothing more. */
export function JobControls({
  row,
  perDay,
  refused,
  onControl,
  onDismissRefusal,
}: JobControlsProps) {
  const { t } = useTranslation();
  const listed = CONTROL_ORDER.flatMap((control) => {
    const state = row.controls.find((candidate) => candidate.control === control);
    return state ? [state] : [];
  });
  if (listed.length === 0 && !row.notStoppable && refused === null) return null;

  return (
    <View testID="background-job-controls">
      <SectionTitle level="group">{t('backgroundJobs.controls.title')}</SectionTitle>
      {refused !== null ? (
        <SettingsNotice>
          <InlineNotice
            testID="background-job-notice"
            tone="warning"
            icon="alert-outline"
            title={t('backgroundJobs.controls.refused')}
            detail={controlReasonLine(t, refused)}
            onDismiss={onDismissRefusal}
          />
        </SettingsNotice>
      ) : null}
      {listed.length > 0 ? (
        <SettingsCard>
          <RowGroup>
            {listed.map((state) => {
              const name = CONTROL_NAMES[state.control];
              const id = `background-job-control-${name}`;
              const label = controlLabel(t, state.control);
              // A disabled control says why it cannot be taken, never what it would do.
              const line = state.enabled
                ? effectLine(t, row.job, state, perDay)
                : controlReasonLine(t, state.reason);
              return (
                <Row
                  key={name}
                  testID={id}
                  behaviour="act"
                  disabled={!state.enabled}
                  accessibilityLabel={label}
                  accessibilityValue={line}
                  onPress={() => onControl(state.control)}
                >
                  <View style={settingsStyles.actionRowFill}>
                    <Txt>{label}</Txt>
                    <Txt
                      role="caption"
                      tone="secondary"
                      testID={`${id}-${state.enabled ? 'effect' : 'reason'}`}
                    >
                      {line}
                    </Txt>
                  </View>
                </Row>
              );
            })}
          </RowGroup>
        </SettingsCard>
      ) : null}
      {row.notStoppable ? (
        <SettingsNotice>
          <Txt role="caption" tone="secondary" testID="background-job-not-stoppable">
            {notStoppableLine(t, row.job)}
          </Txt>
        </SettingsNotice>
      ) : null}
    </View>
  );
}
