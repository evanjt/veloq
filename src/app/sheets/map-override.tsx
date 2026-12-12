import React from 'react';
import { useLocalSearchParams } from 'expo-router';

import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { MapOverrideChoices } from '@/features/settings';

/** One sport's map style and 3D terrain, a sheet route the Map overrides row of that sport opens. */
function MapOverrideSheetContent() {
  const { family } = useLocalSearchParams<{ family?: string }>();
  return <MapOverrideChoices family={family ?? ''} />;
}

export default withScreenBoundary(MapOverrideSheetContent, 'Map override');
