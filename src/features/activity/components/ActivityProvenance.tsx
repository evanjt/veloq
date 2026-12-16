import React from 'react';
import { useTranslation } from 'react-i18next';
import { FfiSourceKind } from 'veloqrs';
import { navigateTo } from '@/shared/app/navigation';
import { useGarminAccountShown } from '@/features/settings/light';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { TextLink } from '@/shared/ui/TextLink';
import { MetaLine } from '@/shared/ui/Txt';
import { spacing } from '@/theme';

/** The wording of each source that has nothing to open. */
const PLAIN_LINES = {
  [FfiSourceKind.Files]: 'activity.provenance.fileOnPhone',
  [FfiSourceKind.Phone]: 'activity.provenance.phone',
  [FfiSourceKind.HealthConnect]: 'activity.provenance.healthConnect',
  [FfiSourceKind.AppleHealth]: 'activity.provenance.appleHealth',
} as const;

/**
 * A ride's source as the Sources screen names it, for a feed card. Null where
 * the ride screen shows no line: intervals.icu's own copy, and a Garmin ride in
 * a demo without the Garmin switch.
 */
export function useCardSourceName(source: FfiSourceKind | null | undefined): string | null {
  const { t } = useTranslation();
  const garminOn = useGarminAccountShown();
  if (source == null || source === FfiSourceKind.Intervals) return null;
  if (source === FfiSourceKind.Garmin && !garminOn) return null;
  return t(SOURCE_NAME_KEY[source]);
}

interface Props {
  /** The source the ride is named by; null until the detail read answers. */
  provenance: FfiSourceKind | null | undefined;
}

/**
 * The line at the foot of a ride's details that says where its data came from.
 * A Garmin file tapped opens the Garmin connector, and every other source has
 * nothing to open. A ride that is intervals.icu's own copy shows nothing, and
 * so does a Garmin ride in a demo without the Garmin switch.
 */
export function ActivityProvenanceLine({ provenance }: Props) {
  const { t } = useTranslation();
  const garminOn = useGarminAccountShown();
  if (provenance == null || provenance === FfiSourceKind.Intervals) return null;
  if (provenance !== FfiSourceKind.Garmin) {
    return (
      <MetaLine testID="activity-provenance" style={{ alignSelf: 'center', marginTop: spacing.sm }}>
        {t(PLAIN_LINES[provenance])}
      </MetaLine>
    );
  }
  if (!garminOn) return null;

  return (
    <TextLink
      testID="activity-provenance"
      label={t('activity.provenance.garminOnPhone')}
      icon="watch"
      size="caption"
      onPress={() => navigateTo('/garmin-connector')}
      style={{ alignSelf: 'center', marginTop: spacing.sm }}
    />
  );
}
