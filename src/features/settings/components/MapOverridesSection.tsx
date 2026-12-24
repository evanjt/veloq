import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  SPORT_FAMILY_LABELS,
  SPORT_FAMILY_MEMBERS,
  type SportFamily,
} from '@/shared/activity/sportCategories';
import { useMapPreferences } from '../stores/MapPreferencesContext';
import { RowGroup } from '@/shared/ui/RowGroup';
import { Row, Txt } from '@/shared/ui';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { navigateTo } from '@/shared/app/navigation';
import { groupStyleState, groupTerrainState } from '../lib/mapStyleGroupState';
import { TERRAIN_LABELS } from '../lib/mapOverrides';
import type { ActivityType, Terrain3DMode } from '@/types';
import { toActivityType } from '@/types';
import { SettingsCard } from './SettingsCard';

export const MAP_ACTIVITY_GROUPS: {
  key: string;
  labelKey: string;
  types: ActivityType[];
}[] = (Object.keys(SPORT_FAMILY_MEMBERS) as SportFamily[]).map((key) => ({
  key,
  labelKey: SPORT_FAMILY_LABELS[key],
  types: SPORT_FAMILY_MEMBERS[key].map(toActivityType),
}));

export const MAP_STYLES_WITH_DEFAULT = ['default', 'light', 'dark', 'satellite', 'smart'] as const;
export type StyleOption = (typeof MAP_STYLES_WITH_DEFAULT)[number];
export const TERRAIN_MODES: Terrain3DMode[] = ['off', 'smart', 'always'];

/**
 * Each style's label key, as the Explore map's sheet shows it. A sport's `default` is labelled
 * `settings.sameAsDefaultStyle` on its own rows: it follows the default style, not the Explore map.
 */
export const STYLE_LABELS: Record<StyleOption, string> = {
  default: 'settings.default',
  light: 'settings.light',
  dark: 'settings.dark',
  satellite: 'settings.satellite',
  smart: 'settings.smartSatellite',
};

/** The Explore Map's style, then one row per sport that opens its own choose sheet. */
export function MapOverridesSection() {
  const { t } = useTranslation();
  const { preferences: mapPreferences } = useMapPreferences();

  const exploreStyleLabel = t(
    STYLE_LABELS[mapPreferences.globalMapStyle ?? 'default'] as 'settings.default'
  );
  const exploreName = t('settings.exploreMapStyle');

  return (
    <SettingsCard>
      <RowGroup inset="none">
        <Row
          testID="map-override-row-explore"
          icon="map-outline"
          behaviour="navigate"
          value={exploreStyleLabel}
          valueTestID="map-override-value-explore"
          accessibilityLabel={composeAccessibilityLabel(exploreName, exploreStyleLabel)}
          onPress={() => navigateTo({ pathname: '/sheets/explore-map-style' })}
        >
          <Txt>{exploreName}</Txt>
        </Row>

        {MAP_ACTIVITY_GROUPS.map(({ key, labelKey, types }) => {
          const style = groupStyleState(types, mapPreferences.activityTypeStyles);
          const terrain = groupTerrainState(
            types,
            mapPreferences.terrain3DModeByType,
            mapPreferences.terrain3DMode
          );
          const sportName = t(labelKey as 'sportFamilies.ride');
          const summary = t('settings.mapOverrideSummary', {
            style: style.mixed
              ? t('settings.mixed')
              : style.value === 'default'
                ? t('settings.sameAsDefaultStyle')
                : t(STYLE_LABELS[style.value] as 'settings.light'),
            mode: terrain.mixed
              ? t('settings.mixed')
              : t(TERRAIN_LABELS[terrain.value] as 'settings.terrain3DOff'),
          });

          return (
            <Row
              key={key}
              testID={`map-override-row-${key}`}
              behaviour="navigate"
              accessibilityLabel={composeAccessibilityLabel(sportName, summary)}
              onPress={() =>
                navigateTo({ pathname: '/sheets/map-override', params: { family: key } })
              }
            >
              <View style={styles.sportText}>
                <Txt>{sportName}</Txt>
                <Txt role="bodySmall" tone="secondary">
                  {summary}
                </Txt>
              </View>
            </Row>
          );
        })}
      </RowGroup>
    </SettingsCard>
  );
}

const styles = StyleSheet.create({
  sportText: {
    flex: 1,
  },
});
