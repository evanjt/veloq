import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Row, SheetHeader, SheetScrollView, Txt } from '@/shared/ui';
import { goBack } from '@/shared/app/navigation';
import { clearTerrainPreviews, type MapStyleChoice } from '@/features/maps';
import { isSportFamily } from '@/shared/activity/sportCategories';
import { spacing } from '@/theme';
import type { Terrain3DMode } from '@/types';

import { useMapPreferences } from '../stores/MapPreferencesContext';
import { groupStyleState, groupTerrainState } from '../lib/mapStyleGroupState';
import { TERRAIN_LABELS } from '../lib/mapOverrides';
import {
  MAP_ACTIVITY_GROUPS,
  MAP_STYLES_WITH_DEFAULT,
  STYLE_LABELS,
  TERRAIN_MODES,
  type StyleOption,
} from './MapOverridesSection';

/** The map style and 3D terrain of one sport, each applied to every type in it as it is chosen. */
export function MapOverrideChoices({ family }: { family: string }) {
  const { t } = useTranslation();
  const { preferences, setActivityGroupStyle, setTerrain3DModeGroup } = useMapPreferences();
  const group = isSportFamily(family)
    ? MAP_ACTIVITY_GROUPS.find((candidate) => candidate.key === family)
    : undefined;
  if (!group) return null;

  const { types, labelKey } = group;
  const style = groupStyleState(types, preferences.activityTypeStyles);
  const terrain = groupTerrainState(
    types,
    preferences.terrain3DModeByType,
    preferences.terrain3DMode
  );

  const chooseStyle = async (choice: StyleOption) => {
    await setActivityGroupStyle(types, choice === 'default' ? null : (choice as MapStyleChoice));
    await clearTerrainPreviews();
  };
  const chooseTerrain = async (mode: Terrain3DMode) => {
    await setTerrain3DModeGroup(types, mode);
    await clearTerrainPreviews();
  };

  return (
    <SheetScrollView testID="map-override-sheet">
      <SheetHeader
        title={t(labelKey as 'sportFamilies.ride')}
        onCancel={() => goBack()}
        cancelTestID="map-override-cancel"
      />
      <Txt role="bodySmallBold" style={styles.heading}>
        {t('settings.mapStyleHeading')}
      </Txt>
      {MAP_STYLES_WITH_DEFAULT.map((option) => {
        const label =
          option === 'default'
            ? t('settings.sameAsDefaultStyle')
            : t(STYLE_LABELS[option] as 'settings.light');
        return (
          <Row
            key={option}
            testID={`map-override-style-${option}`}
            behaviour="select"
            selected={!style.mixed && style.value === option}
            accessibilityLabel={label}
            onPress={() => void chooseStyle(option)}
          >
            <Txt>{label}</Txt>
          </Row>
        );
      })}
      <Txt role="bodySmallBold" style={styles.heading}>
        {t('settings.terrain3D')}
      </Txt>
      {TERRAIN_MODES.map((mode) => {
        const label = t(TERRAIN_LABELS[mode] as 'settings.terrain3DOff');
        return (
          <Row
            key={mode}
            testID={`map-override-terrain-${mode}`}
            behaviour="select"
            selected={!terrain.mixed && terrain.value === mode}
            accessibilityLabel={label}
            onPress={() => void chooseTerrain(mode)}
          >
            <Txt>{label}</Txt>
          </Row>
        );
      })}
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  heading: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
});
