import React, { useMemo } from 'react';
import { useLocalSearchParams } from 'expo-router';

import { DetailCardStack } from '@/features/routes';
import { MapSheetHostSheet } from '@/shared/app/MapSheetHost';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** The section's sheet, holding the section's card and any card a row in it opens over it. */
function SectionSheetScreen() {
  const { activityId, origin, baselineFrom, recentFrom } = useLocalSearchParams<{
    activityId?: string;
    origin?: string;
    baselineFrom?: string;
    recentFrom?: string;
  }>();
  const rootParams = useMemo(
    () => ({ activityId, origin, baselineFrom, recentFrom }),
    [activityId, origin, baselineFrom, recentFrom]
  );
  return (
    <MapSheetHostSheet>
      <DetailCardStack rootParams={rootParams} />
    </MapSheetHostSheet>
  );
}

export default withScreenBoundary(SectionSheetScreen, 'Section Detail');
