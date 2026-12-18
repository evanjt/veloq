import { FfiSourceKind } from 'veloqrs';

import type { IconName } from '@/shared/ui';

/** The glyph a source kind draws wherever its row is listed: the account list and the add sheet. */
export const SOURCE_KIND_ICON = {
  [FfiSourceKind.Intervals]: 'chart-timeline-variant',
  [FfiSourceKind.Garmin]: 'watch',
  [FfiSourceKind.Files]: 'file-import-outline',
  [FfiSourceKind.Phone]: 'cellphone',
  [FfiSourceKind.HealthConnect]: 'heart-pulse',
  [FfiSourceKind.AppleHealth]: 'heart-pulse',
} as const satisfies Record<FfiSourceKind, IconName>;
