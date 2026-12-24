import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { TranslationResource } from '@/i18n/types';
import { FfiSourceKind } from 'veloqrs';
import { navigateTo } from '@/shared/app/navigation';
import { useGarminAccountShown } from '@/features/settings/light';
import { readAppLabel } from '@/shared/app/appLabel';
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

/** How each source reads after "from" in the list of parts. */
type PartKey = keyof TranslationResource['activity']['provenance']['part'];

/** The parts the engine names a source for, each a key under `activity.provenance.part`. */
const PART_KEYS = [
  'body',
  'figures',
  'laps',
  'series',
  'strength',
  'track',
  'zones',
] as const satisfies readonly PartKey[];

/** A part's name, or the engine's word for one this build has no name for. */
function partName(t: TFunction, part: string): string {
  const key = PART_KEYS.find((known) => known === part);
  return key === undefined ? part : t(`activity.provenance.part.${key}`);
}

const FROM_KEY = {
  [FfiSourceKind.Intervals]: 'activity.provenance.from.intervals',
  [FfiSourceKind.Garmin]: 'activity.provenance.from.garmin',
  [FfiSourceKind.Files]: 'activity.provenance.from.files',
  [FfiSourceKind.Phone]: 'activity.provenance.from.phone',
  [FfiSourceKind.HealthConnect]: 'activity.provenance.from.healthConnect',
  [FfiSourceKind.AppleHealth]: 'activity.provenance.from.appleHealth',
} as const satisfies Record<FfiSourceKind, string>;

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

/** One part of a ride and the source that gave it, as the detail read lists them. */
export interface SuppliedPart {
  part: string;
  source: FfiSourceKind;
}

/** One series a second recording filled, as the detail read lists them. */
export interface FilledSeries {
  kind: string;
  source: FfiSourceKind;
}

interface Props {
  /** The source the ride is named by; null until the detail read answers. */
  provenance: FfiSourceKind | null | undefined;
  /** The app that wrote a health ride, as the store named it; null when it named none. */
  provenanceWriter?: string | null | undefined;
  /** Each part a source gave. More than one source among them lists them all. */
  suppliedParts?: readonly SuppliedPart[] | null | undefined;
  /** Each series a second recording filled. Its source is named beside the others'. */
  filledSeries?: readonly FilledSeries[] | null | undefined;
}

/**
 * The line at the foot of a ride's details that says where its data came from.
 * A Garmin file tapped opens the Garmin connector, and every other source has
 * nothing to open. A ride that is intervals.icu's own copy shows nothing, and
 * so does a Garmin ride in a demo without the Garmin switch.
 */
export function ActivityProvenanceLine({
  provenance,
  provenanceWriter,
  suppliedParts,
  filledSeries,
}: Props) {
  const { t } = useTranslation();
  const garminOn = useGarminAccountShown();
  const filledFrom = [...new Set((filledSeries ?? []).map((filled) => filled.source))].map(
    (source) => ({ part: 'series', source })
  );
  const listed = [...(suppliedParts ?? []), ...filledFrom].filter(
    (held, at, all) =>
      (garminOn || held.source !== FfiSourceKind.Garmin) &&
      all.findIndex((other) => other.part === held.part && other.source === held.source) === at
  );
  if (new Set(listed.map((held) => held.source)).size > 1) {
    return (
      <MetaLine testID="activity-provenance" style={{ alignSelf: 'center', marginTop: spacing.sm }}>
        {listed
          .map((held) =>
            t('activity.provenance.partFrom', {
              part: partName(t, held.part),
              source: t(FROM_KEY[held.source]),
            })
          )
          .join(' ')}
      </MetaLine>
    );
  }
  if (provenance == null || provenance === FfiSourceKind.Intervals) return null;
  if (provenance !== FfiSourceKind.Garmin) {
    const app =
      provenance === FfiSourceKind.HealthConnect && provenanceWriter
        ? readAppLabel(provenanceWriter)
        : null;
    if (app) {
      return (
        <MetaLine
          testID="activity-provenance"
          style={{ alignSelf: 'center', marginTop: spacing.sm }}
        >
          {t('activity.provenance.healthConnectWriter', { app })}
        </MetaLine>
      );
    }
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
