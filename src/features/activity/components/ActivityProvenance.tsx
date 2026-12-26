import { useTranslation } from 'react-i18next';
import { FfiSourceKind } from 'veloqrs';
import { useGarminAccountShown } from '@/features/settings/light';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';

/**
 * A ride's source as the Sources screen names it, for a feed card. Null for intervals.icu's own
 * copy, and for a Garmin ride in a demo without the Garmin switch.
 */
export function useCardSourceName(source: FfiSourceKind | null | undefined): string | null {
  const { t } = useTranslation();
  const garminOn = useGarminAccountShown();
  if (source == null || source === FfiSourceKind.Intervals) return null;
  if (source === FfiSourceKind.Garmin && !garminOn) return null;
  return t(SOURCE_NAME_KEY[source]);
}
