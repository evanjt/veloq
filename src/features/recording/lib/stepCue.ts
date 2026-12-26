import { Platform } from 'react-native';
import { settings } from 'veloqrs';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { i18n } from '@/i18n';
import { readNotificationPermission } from '@/shared/app/permissions/notifications';
import { REST_ALERT_ID } from '@/shared/app/restAlert';
import { debug } from '@/shared/debug/debug';
import { medium } from '@/shared/ui/haptics';
import type { FollowState } from './planFollow';
import { notificationRestAlertPort } from './liveActivity/restAlert';

const log = debug.create('StepCue');

const PLAN_STEP_VIBRATE_KEY = '__plan_step_vibrate';

/** Whether a followed step's change vibrates. Absent, or unreadable, is off. */
export function readStepVibrate(): boolean {
  try {
    return settings.getSetting(PLAN_STEP_VIBRATE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeStepVibrate(on: boolean): boolean {
  return runSettingCommand(() => settings.setSetting(PLAN_STEP_VIBRATE_KEY, on ? '1' : '0'));
}

/**
 * The moving-clock times, in milliseconds, at which the steps a follow update crossed ended: one
 * for each step left behind, and the last step's own end when the plan finished. A timed step
 * left behind inside a longer update ends at its prescribed length, so a gap in fixes closes
 * each lap at its own time. Nothing for a different plan, a plan already finished, or a step
 * moved back.
 */
export function stepBoundaries(previous: FollowState, next: FollowState): number[] {
  if (previous.lines !== next.lines || previous.finishedAt != null) return [];
  const out: number[] = [];
  let at = previous.lineStartedAt;
  for (let i = previous.index; i < next.index; i += 1) {
    const line = previous.lines[i];
    const secs = line?.distanceMetres == null ? line?.durationSeconds : null;
    const end = i === next.index - 1 || secs == null ? next.lineStartedAt : at + secs * 1000;
    out.push(Math.min(end, next.lineStartedAt));
    at = end;
  }
  if (next.finishedAt != null) out.push(next.finishedAt);
  return out;
}

/**
 * The iPhone's share of one step vibration: the shared haptic in front, and behind a locked
 * screen the rest alert's notification under its own id, only where notifications are allowed.
 * Android vibrates through the ride notification instead.
 */
export async function vibrateIosForStep(appActive: boolean): Promise<void> {
  if (Platform.OS !== 'ios') return;
  if (appActive) {
    medium();
    return;
  }
  try {
    if ((await readNotificationPermission()) !== 'granted') return;
    const title = (i18n.t as unknown as (key: string, fallback: string) => string)(
      'recording.stepChanged',
      'Next step'
    );
    await notificationRestAlertPort.present(`${REST_ALERT_ID}-step`, title);
  } catch (e) {
    log.warn('could not vibrate for the step', e);
  }
}
