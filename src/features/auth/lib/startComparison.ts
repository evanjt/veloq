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

import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';

/** The data kinds the first screen names, in the order they are listed. */
const NAMED_KINDS = [
  [FfiDataKind.Activities, 'login.compareKindActivities'],
  [FfiDataKind.Wellness, 'login.compareKindWellness'],
  [FfiDataKind.Calendar, 'login.compareKindCalendar'],
  [FfiDataKind.SelfReport, 'login.compareKindSelfReport'],
  [FfiDataKind.ActivityExtras, 'login.compareKindActivityExtras'],
  [FfiDataKind.WriteBack, 'login.compareKindWriteBack'],
] as const;

const NOTIFY_KEY = {
  [FfiNotifyTiming.Push]: 'login.compareNotifyPush',
  [FfiNotifyTiming.OnOpen]: 'login.compareNotifyOnOpen',
  [FfiNotifyTiming.None]: 'login.compareNotifyNone',
} as const;

const TITLE_KEY = {
  [FfiStart.Intervals]: 'login.compareIntervalsTitle',
  [FfiStart.Garmin]: 'login.compareGarminTitle',
  [FfiStart.Files]: 'login.compareLocalTitle',
  [FfiStart.PlatformStore]: 'login.compareStoreTitle',
} as const;

const ROW_ID = {
  [FfiStart.Intervals]: 'intervals',
  [FfiStart.Garmin]: 'garmin',
  [FfiStart.Files]: 'local',
  [FfiStart.PlatformStore]: 'store',
} as const;

/** One two-line row of the comparison: what a start brings, and when it alerts. */
export interface StartRow {
  start: FfiStart;
  /** The suffix of the row's test id. */
  id: 'intervals' | 'garmin' | 'local' | 'store';
  titleKey: (typeof TITLE_KEY)[keyof typeof TITLE_KEY];
  /** The key of the health store's name, for the row that names one. */
  storeKey?: (typeof SOURCE_NAME_KEY)[FfiSourceKind.HealthConnect | FfiSourceKind.AppleHealth];
  kindKeys: (typeof NAMED_KINDS)[number][1][];
  notifyKey: (typeof NOTIFY_KEY)[keyof typeof NOTIFY_KEY];
}

/** The health store this phone has, if any. */
export function platformStore(): FfiSourceKind | undefined {
  if (Platform.OS === 'android') return FfiSourceKind.HealthConnect;
  if (Platform.OS === 'ios') return FfiSourceKind.AppleHealth;
  return undefined;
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
              storeKey:
                store === FfiSourceKind.AppleHealth
                  ? SOURCE_NAME_KEY[FfiSourceKind.AppleHealth]
                  : SOURCE_NAME_KEY[FfiSourceKind.HealthConnect],
            }
          : {}),
        kindKeys: NAMED_KINDS.filter(([kind]) => supplied.has(kind)).map(([, key]) => key),
        notifyKey: NOTIFY_KEY[set.notify],
      },
    ];
  });
}

/** What each start brings, read from the engine for this phone. */
export function readStartRows(): StartRow[] {
  return startRows(engine.compareStarts(platformStore()));
}
