import type { RoutePath } from '@/shared/app/navigation';
import type { ParseKeys } from 'i18next';
import type { FfiExperimentalExamples } from 'veloqrs';

export type ExperimentalFeatureKey =
  | 'sectionCorrelations'
  | 'garminUpdate'
  | 'garminBackgroundCheck'
  | 'climbingBests'
  | 'gradeAdjusted'
  | 'usbWatch';

interface ExperimentalFeature {
  key: ExperimentalFeatureKey;
  titleKey: ParseKeys;
  blurbKey: ParseKeys;
  /** The feature's name carries a Beta badge wherever it is drawn. */
  beta?: boolean;
  /** Where the link on the experimental page goes, when it is the same for every library. */
  route?: RoutePath;
  /** The engine's example for features that show on a section in the athlete's own library. */
  example?: keyof FfiExperimentalExamples;
}

/** Where the link goes: the feature's fixed page, or its example section. Null when there is none. */
export function featureRoute(
  feature: ExperimentalFeature,
  examples: FfiExperimentalExamples | undefined
): RoutePath | null {
  if (feature.route) return feature.route;
  const sectionId = feature.example ? examples?.[feature.example] : undefined;
  return sectionId ? `/section/${sectionId}` : null;
}

/** Every experimental feature, in the order the experimental page lists them. */
export const EXPERIMENTAL_FEATURES: readonly ExperimentalFeature[] = [
  {
    key: 'sectionCorrelations',
    titleKey: 'experimental.sectionCorrelations.title',
    blurbKey: 'experimental.sectionCorrelations.blurb',
    example: 'sectionCorrelationSectionId',
  },
  {
    key: 'garminUpdate',
    titleKey: 'experimental.garminUpdate.title',
    blurbKey: 'experimental.garminUpdate.blurb',
    route: '/garmin-connector',
  },
  {
    key: 'garminBackgroundCheck',
    titleKey: 'experimental.garminBackgroundCheck.title',
    blurbKey: 'experimental.garminBackgroundCheck.blurb',
    route: '/garmin-connector',
  },
  {
    key: 'climbingBests',
    titleKey: 'experimental.climbingBests.title',
    blurbKey: 'experimental.climbingBests.blurb',
    route: '/best-efforts',
  },
  {
    key: 'gradeAdjusted',
    titleKey: 'experimental.gradeAdjusted.title',
    blurbKey: 'experimental.gradeAdjusted.blurb',
    beta: true,
    example: 'gradeAdjustedSectionId',
  },
  {
    key: 'usbWatch',
    titleKey: 'experimental.usbWatch.title',
    blurbKey: 'experimental.usbWatch.blurb',
  },
];
