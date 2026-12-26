/**
 * Priority selection for the recording screen's single transient status
 * slot. At most one message shows at a time. A lap press comes first, because
 * it answers the athlete's own press and lasts seconds, and every standing
 * warning returns once it has gone. Then a refused foreground service beats
 * a failing crash backup, which beats a degraded GPS signal, which beats a
 * sensor issue, which beats a km-split toast. The service comes first because
 * it costs the whole ride the moment the screen goes. A failing backup costs it
 * only on a crash, but everything since the last good write, where a weak
 * signal costs accuracy.
 */

/** A completed split: the line on screen, and the same in words for a screen reader. */
export interface SplitBanner {
  text: string;
  spoken: string;
}

/** A button a status line carries, such as Stop or Open settings. */
export interface StatusAction {
  label: string;
  onPress: () => void;
  destructive?: boolean;
  testID?: string;
}

export interface StatusSlotInput {
  backgroundTrackingWarning: string | null;
  /** The crash backup has stopped landing, so a kill would lose the ride since. */
  backupWarning?: string | null | undefined;
  gpsWarning: string | null;
  /** The GPS warning is a refused permission, which only the settings page can clear. */
  gpsWarningOpensSettings?: boolean | undefined;
  /** The line under the GPS warning, saying what the athlete can do about it. */
  gpsWarningDetail?: string | null | undefined;
  /** The GPS warning's buttons, drawn under its text. */
  gpsWarningActions?: readonly StatusAction[] | undefined;
  sensorIssue: string | null;
  splitBanner: SplitBanner | null;
  /** The lap just pressed, its number and time, for a few seconds. */
  lapBanner?: string | null | undefined;
}

type StatusMessageKind = 'background' | 'backup' | 'gps' | 'sensor' | 'split' | 'lap';

interface StatusMessage {
  kind: StatusMessageKind;
  text: string;
  opensSettings?: true;
  detail?: string;
  actions?: readonly StatusAction[];
  /** What a screen reader says, which is `text` unless the screen abbreviates. */
  spoken: string;
}

export function selectStatusMessage({
  backgroundTrackingWarning,
  backupWarning,
  gpsWarning,
  gpsWarningOpensSettings,
  gpsWarningDetail,
  gpsWarningActions,
  sensorIssue,
  splitBanner,
  lapBanner,
}: StatusSlotInput): StatusMessage | null {
  if (lapBanner) return { kind: 'lap', text: lapBanner, spoken: lapBanner };
  if (backgroundTrackingWarning)
    return {
      kind: 'background',
      text: backgroundTrackingWarning,
      spoken: backgroundTrackingWarning,
    };
  if (backupWarning) return { kind: 'backup', text: backupWarning, spoken: backupWarning };
  if (gpsWarning) {
    const message: StatusMessage = { kind: 'gps', text: gpsWarning, spoken: gpsWarning };
    if (gpsWarningOpensSettings) message.opensSettings = true;
    if (gpsWarningDetail) {
      message.detail = gpsWarningDetail;
      message.spoken = `${gpsWarning}. ${gpsWarningDetail}`;
    }
    if (gpsWarningActions && gpsWarningActions.length > 0) message.actions = gpsWarningActions;
    return message;
  }
  if (sensorIssue) return { kind: 'sensor', text: sensorIssue, spoken: sensorIssue };
  if (splitBanner?.text)
    return { kind: 'split', text: splitBanner.text, spoken: splitBanner.spoken };
  return null;
}
