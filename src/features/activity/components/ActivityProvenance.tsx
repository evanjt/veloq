import React from 'react';
import { useTranslation } from 'react-i18next';
import { FfiActivityProvenance } from 'veloqrs';
import { navigateTo } from '@/shared/app/navigation';
import { useExperimental } from '@/features/settings/light';
import { TextLink } from '@/shared/ui/TextLink';
import { MetaLine } from '@/shared/ui/Txt';
import { spacing } from '@/theme';

interface Props {
  /** Where the ride's data was filled from; null until the detail read answers. */
  provenance: FfiActivityProvenance | null | undefined;
}

/**
 * The line at the foot of a ride's details that says where its data came from.
 * A Garmin file tapped opens the Garmin connector, and an imported file has
 * nothing to open. A ride that is intervals.icu's own copy shows nothing, and
 * so does a Garmin ride while Garmin's experimental switch is off.
 */
export function ActivityProvenanceLine({ provenance }: Props) {
  const { t } = useTranslation();
  const garminOn = useExperimental('garminUpdate');
  if (provenance === FfiActivityProvenance.FileOnPhone) {
    return (
      <MetaLine testID="activity-provenance" style={{ alignSelf: 'center', marginTop: spacing.sm }}>
        {t('activity.provenance.fileOnPhone')}
      </MetaLine>
    );
  }
  if (!garminOn || provenance !== FfiActivityProvenance.GarminOnPhone) return null;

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
