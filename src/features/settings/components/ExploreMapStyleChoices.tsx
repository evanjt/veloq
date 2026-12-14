import React from 'react';
import { useTranslation } from 'react-i18next';

import { Row, SheetHeader, SheetScrollView, Txt } from '@/shared/ui';
import { goBack } from '@/shared/app/navigation';
import { clearTerrainPreviews, type MapStyleChoice } from '@/features/maps';

import { useMapPreferences } from '../stores/MapPreferencesContext';
import { MAP_STYLES_WITH_DEFAULT, STYLE_LABELS, type StyleOption } from './MapOverridesSection';

/** The Explore Map's style, chosen on its own sheet. Default there clears the saved choice, so the map follows the default style. */
export function ExploreMapStyleChoices() {
  const { t } = useTranslation();
  const { preferences, setGlobalMapStyle } = useMapPreferences();
  const chosen = preferences.globalMapStyle ?? 'default';

  const chooseGlobalMapStyle = async (choice: StyleOption) => {
    await setGlobalMapStyle(choice === 'default' ? null : (choice as MapStyleChoice));
    await clearTerrainPreviews();
  };

  return (
    <SheetScrollView testID="explore-map-style-sheet">
      <SheetHeader
        title={t('settings.exploreMapStyle')}
        onCancel={() => goBack()}
        cancelTestID="explore-map-style-cancel"
      />
      {MAP_STYLES_WITH_DEFAULT.map((option) => (
        <Row
          key={option}
          testID={`explore-map-style-${option}`}
          behaviour="select"
          selected={chosen === option}
          accessibilityLabel={t(STYLE_LABELS[option] as 'settings.default')}
          onPress={() => void chooseGlobalMapStyle(option)}
        >
          <Txt>{t(STYLE_LABELS[option] as 'settings.default')}</Txt>
        </Row>
      ))}
    </SheetScrollView>
  );
}
