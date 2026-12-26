import { Platform } from 'react-native';
import {
  engine,
  FfiAvailability,
  FfiDataKind,
  FfiNotifyTiming,
  FfiSourceKind,
  FfiStart,
  type FfiStartSet,
} from 'veloqrs';

import { healthConnectInstalled } from '@/features/health';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';

/** The data kinds the first screen names, in the order they are listed. */
const NAMED_KINDS = [
  [FfiDataKind.Activities, 'login.compareKindActivities'],
  [FfiDataKind.Wellness, 'login.compareKindWellness'],
  [FfiDataKind.Fitness, 'login.compareKindFitness'],
  [FfiDataKind.Calendar, 'login.compareKindCalendar'],
  [FfiDataKind.SelfReport, 'login.compareKindSelfReport'],
  [FfiDataKind.ActivityExtras, 'login.compareKindActivityExtras'],
] as const;

const NOTIFY_KEY = {
  [FfiNotifyTiming.Push]: 'login.compareNotifyPush',
  [FfiNotifyTiming.OnOpen]: 'login.compareNotifyOnOpen',
  [FfiNotifyTiming.None]: 'login.compareNotifyNone',
} as const;

const TITLE_KEY = {
  [FfiStart.Record]: 'login.compareRecordTitle',
  [FfiStart.Intervals]: 'login.compareIntervalsTitle',
  [FfiStart.Garmin]: 'login.compareGarminTitle',
  [FfiStart.Files]: 'login.compareLocalTitle',
  [FfiStart.PlatformStore]: 'login.compareStoreTitle',
} as const;

const ROW_ID = {
  [FfiStart.Record]: 'record',
  [FfiStart.Intervals]: 'intervals',
  [FfiStart.Garmin]: 'garmin',
  [FfiStart.Files]: 'local',
  [FfiStart.PlatformStore]: 'store',
} as const;

/** One two-line row of the comparison: what a start brings, and when it alerts. */
interface StartRow {
  start: FfiStart;
  /** The suffix of the row's test id. */
  id: 'record' | 'intervals' | 'garmin' | 'local' | 'store';
  titleKey: (typeof TITLE_KEY)[keyof typeof TITLE_KEY];
  /** The health store a store start takes, for the row that names one. */
  store?: FfiSourceKind;
  /** The key of the health store's name, for the row that names one. */
  storeKey?: (typeof SOURCE_NAME_KEY)[FfiSourceKind.HealthConnect | FfiSourceKind.AppleHealth];
  kindKeys: (typeof NAMED_KINDS)[number][1][];
  /** The line on what the start receives back, for a start that takes the phone's recordings. */
  writeKey?: 'login.compareWriteBack';
  notifyKey: (typeof NOTIFY_KEY)[keyof typeof NOTIFY_KEY];
}

/** The health store this phone has, if any, before an Android phone has said it has Health Connect. */
export function platformStore(): FfiSourceKind | undefined {
  if (Platform.OS === 'ios') return FfiSourceKind.AppleHealth;
  return undefined;
}

/**
 * The health store this phone has installed. An Android phone may lack Health
 * Connect, and the start is listed only once it has said it has it.
 */
export async function installedStore(): Promise<FfiSourceKind | undefined> {
  if (Platform.OS !== 'android') return platformStore();
  return (await healthConnectInstalled()) ? FfiSourceKind.HealthConnect : undefined;
}

/** The rows the engine's comparison puts on screen. The combined start is a button, not a row. */
export function startRows(starts: readonly FfiStartSet[], store = platformStore()): StartRow[] {
  return starts.flatMap(({ start, set }) => {
    const titleKey = (TITLE_KEY as Partial<Record<FfiStart, StartRow['titleKey']>>)[start];
    if (!titleKey) return [];
    const supplied = new Set(
      set.rows.filter((r) => r.availability === FfiAvailability.Supplied).map((r) => r.kind)
    );
    return [
      {
        start,
        id: ROW_ID[start as keyof typeof ROW_ID],
        titleKey,
        ...(start === FfiStart.PlatformStore
          ? {
              store:
                store === FfiSourceKind.AppleHealth
                  ? FfiSourceKind.AppleHealth
                  : FfiSourceKind.HealthConnect,
              storeKey:
                store === FfiSourceKind.AppleHealth
                  ? SOURCE_NAME_KEY[FfiSourceKind.AppleHealth]
                  : SOURCE_NAME_KEY[FfiSourceKind.HealthConnect],
            }
          : {}),
        kindKeys: NAMED_KINDS.filter(([kind]) => supplied.has(kind)).map(([, key]) => key),
        ...(supplied.has(FfiDataKind.WriteBack) ? { writeKey: 'login.compareWriteBack' } : {}),
        notifyKey: NOTIFY_KEY[set.notify],
      },
    ];
  });
}

/** What each start brings, read from the engine for a phone holding `store`. */
export function readStartRows(store: FfiSourceKind | undefined): StartRow[] {
  return startRows(engine.compareStarts(store), store);
}
