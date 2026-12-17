import React from 'react';

import { MapScreen } from '@/features/maps/screens/MapScreen';
import { useRouteSettings } from '@/features/routes';
import { useRoutePreview, useSectionPreview } from '@/features/routes/light';

export default function MapRoute() {
  const sectionsEnabled = useRouteSettings((s) => s.settings.enabled);
  return (
    <MapScreen
      useRoutePreview={useRoutePreview}
      useSectionPreview={useSectionPreview}
      sectionsEnabled={sectionsEnabled}
    />
  );
}
