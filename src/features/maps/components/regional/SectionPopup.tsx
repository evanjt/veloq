import React, { memo, useRef } from 'react';
import type { TextInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMetricSystem } from '@/shared/app';
import { formatDistance, formatEpochDayUtc } from '@/shared/format/format';
import { SportIcons } from '@/shared/activity/SportIcons';
import type { FrequentSection } from '@/types';
import { useFocusOnAppear } from '@/shared/ui/useFocusOnAppear';
import { MapPopup } from './MapPopup';
import { pageEfforts, type MapPagePreview } from '../../lib/pageEfforts';

import { iconSize } from '@/theme';

/** What the section page leads with beyond the summary: its best and latest attempt. */
export type MapSectionPreview = MapPagePreview;

const NO_PREVIEW: MapSectionPreview = { best: null, latest: null };

interface SectionPopupProps {
  section: FrequentSection;
  /** The section page's head, read by the caller from the page's own reads */
  preview?: MapSectionPreview | undefined;
  bottom: number;
  /** Tallest the card may grow before its body scrolls */
  maxHeight?: number | undefined;
  onClose: () => void;
  onViewDetails?: () => void;
}

export const SectionPopup = memo(function SectionPopup({
  section,
  preview = NO_PREVIEW,
  bottom,
  maxHeight,
  onClose,
  onViewDetails,
}: SectionPopupProps) {
  const { t } = useTranslation();
  const titleRef = useRef<TextInstance>(null);
  useFocusOnAppear(titleRef, section.id);
  const isMetric = useMetricSystem();

  // Names are stored in Rust (user-set or auto-generated on creation/migration)
  const displayName = section.name ?? section.id;
  const routeCount = section.routeIds?.length ?? 0;

  const subtitle = [
    formatDistance(section.distanceMeters, isMetric),
    t('sections.traversalsCount', { count: section.visitCount }),
    section.lastDate != null ? formatEpochDayUtc(section.lastDate) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');

  const efforts = pageEfforts('section-popup', preview, t);

  return (
    <MapPopup
      testID="section-popup"
      titleTestID="section-popup-title"
      closeTestID="section-popup-close"
      style={{ bottom, maxHeight }}
      titleRef={titleRef}
      title={displayName}
      subtitle={subtitle}
      stats={[
        // Every sport that has taken the ground, in one colour: none is the section's.
        {
          key: 'sports',
          renderIcon: (color) => (
            <SportIcons sportTypes={section.sportTypes} size={iconSize.md} color={color} />
          ),
        },
        // Named only when the section belongs to a route: a count of none says nothing.
        ...(routeCount > 0
          ? [
              {
                key: 'routes',
                icon: 'map-marker-path' as const,
                value: t('sections.routesCountLabel', { count: routeCount }),
              },
            ]
          : []),
      ]}
      efforts={efforts}
      viewDetails={
        onViewDetails ? { testID: 'section-popup-view-details', onPress: onViewDetails } : undefined
      }
      closeLabel={t('maps.closeSectionPopup')}
      onClose={onClose}
    />
  );
});
