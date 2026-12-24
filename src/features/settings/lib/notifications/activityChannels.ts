import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { openAppSettings } from '@/shared/app/permissions/openAppSettings';
import { debug } from '@/shared/debug/debug';

const log = debug.create('Notification');

interface VeloqPushChannels {
  ensureActivityChannels(names: Record<string, string>): Promise<void>;
  activityChannelBlocked(type: string): Promise<boolean>;
  openActivityChannelSettings(type: string): Promise<void>;
}

const channels = (): VeloqPushChannels | null =>
  Platform.OS === 'android' ? requireOptionalNativeModule<VeloqPushChannels>('VeloqPush') : null;

/**
 * The channel an entry the app posts itself lands on. The engine names the
 * kind of a pushed entry and the native poster picks that kind's channel, but
 * an entry posted from JavaScript carries no kind, so it reads as recorded.
 */
export const RECORDED_CHANNEL_ID = 'veloq-activity-recorded';

/**
 * The channel a kind's entry posts on: the engine's registry kind names it,
 * and a kind this build does not list, or none, reads as recorded.
 */
export function activityChannelId(kind?: string | null): string {
  return kind && kind !== 'recorded' && kind in ACTIVITY_CHANNEL_NAME_KEYS
    ? `veloq-activity-${kind}`
    : RECORDED_CHANNEL_ID;
}

/** Each kind's channel name: the title of its row in the settings, and the recorded entry's title. */
export const ACTIVITY_CHANNEL_NAME_KEYS: Record<string, string> = {
  sectionPr: 'notifications.settings.sectionPr',
  fasterThanUsual: 'notifications.settings.fasterThanUsual',
  fitnessMilestone: 'notifications.settings.fitnessMilestone',
  slowerThanUsual: 'notifications.settings.slowerThanUsual',
  newSection: 'notifications.settings.newSection',
  strengthSession: 'notifications.settings.strengthSession',
  recorded: 'notifications.activityRecorded.title',
};

/**
 * Create the per-kind channels, named by `names`, and delete the single one
 * they replace. Creating a channel again renames it and keeps what the athlete
 * set, so this runs again when the language changes.
 */
export function ensureActivityChannels(names: Record<string, string>): void {
  channels()
    ?.ensureActivityChannels(names)
    .catch((e: unknown) => log.warn('could not create the activity channels', e));
}

/** Whether the system's settings have the kind's channel muted. False where there are no channels. */
export async function isActivityChannelBlocked(type: string): Promise<boolean> {
  try {
    return (await channels()?.activityChannelBlocked(type)) ?? false;
  } catch {
    return false;
  }
}

/**
 * Open the system settings page of the kind's channel, where its mute changes.
 * Where the page cannot be opened, the app's own page opens instead.
 */
export function openActivityChannelSettings(type: string): void {
  const native = channels();
  if (!native) {
    openAppSettings();
    return;
  }
  native.openActivityChannelSettings(type).catch((e: unknown) => {
    log.warn('could not open the channel settings', e);
    openAppSettings();
  });
}
