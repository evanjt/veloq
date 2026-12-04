import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import {
  SPORT_FAMILY_LABELS,
  SPORT_FAMILY_MEMBERS,
  type SportFamily,
} from '@/shared/activity/sportCategories';
import { useMapPreferences } from '../stores/MapPreferencesContext';
import { clearTerrainPreviews, type MapStyleType } from '@/features/maps';
import { colors, darkColors, iconSize, spacing, typography, themePalette } from '@/theme';
import { RowDivider } from '@/shared/ui/RowGroup';
import { SelectButton } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { groupStyleState, groupTerrainState } from '../lib/mapStyleGroupState';
import { TERRAIN_LABELS } from '../lib/mapOverrides';
import { settingsStyles } from './settingsStyles';
import type { ActivityType, Terrain3DMode } from '@/types';
import { toActivityType } from '@/types';

export const MAP_ACTIVITY_GROUPS: {
  key: string;
  labelKey: string;
  types: ActivityType[];
}[] = (Object.keys(SPORT_FAMILY_MEMBERS) as SportFamily[]).map((key) => ({
  key,
  labelKey: SPORT_FAMILY_LABELS[key],
  types: SPORT_FAMILY_MEMBERS[key].map(toActivityType),
}));

const MAP_STYLES_WITH_DEFAULT = ['default', 'light', 'dark', 'satellite'] as const;
type MapStyleChoice = (typeof MAP_STYLES_WITH_DEFAULT)[number];
const TERRAIN_MODES: Terrain3DMode[] = ['off', 'smart', 'always'];

const STYLE_LABELS: Record<MapStyleChoice, string> = {
  default: 'settings.default',
  light: 'settings.light',
  dark: 'settings.dark',
  satellite: 'settings.satellite',
};

/** The Explore Map and per-sport style and 3D choices, on their own screen. */
export function MapOverridesSection() {
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const { t } = useTranslation();
  const {
    preferences: mapPreferences,
    setGlobalMapStyle,
    setActivityGroupStyle,
    setTerrain3DModeGroup,
  } = useMapPreferences();

  const chooseGlobalMapStyle = async (choice: MapStyleChoice) => {
    await setGlobalMapStyle(choice === 'default' ? null : (choice as MapStyleType));
    await clearTerrainPreviews();
  };

  const chooseActivityGroupStyle = async (types: ActivityType[], choice: MapStyleChoice) => {
    await setActivityGroupStyle(types, choice === 'default' ? null : (choice as MapStyleType));
    await clearTerrainPreviews();
  };

  const chooseGroupTerrain = async (types: ActivityType[], mode: Terrain3DMode) => {
    await setTerrain3DModeGroup(types, mode);
    await clearTerrainPreviews();
  };

  const styleOptions = MAP_STYLES_WITH_DEFAULT.map((value) => ({
    value,
    label: t(STYLE_LABELS[value] as 'settings.default'),
  }));

  const terrainOptions = TERRAIN_MODES.map((value) => ({
    value,
    label: t(TERRAIN_LABELS[value] as 'settings.terrain3DOff'),
  }));

  return (
    <View
      style={[
        settingsStyles.sectionCard,
        isDark && settingsStyles.sectionCardDark,
        styles.untitledCard,
      ]}
    >
      <View style={styles.overridesContainer}>
        <View style={styles.overrideRow}>
          <Icon name="map-outline" size={iconSize.md} color={palette.actionPrimary} />
          <Text style={[styles.overrideLabel, isDark && settingsStyles.textLight]}>
            {t('settings.exploreMapStyle')}
          </Text>
          <SelectButton
            testID="map-style-pill-explore"
            accessibilityLabel={t('settings.exploreMapStyle')}
            value={mapPreferences.globalMapStyle ?? 'default'}
            options={styleOptions}
            onChange={chooseGlobalMapStyle}
          />
        </View>

        <RowDivider inset="none" space="xs" />

        {MAP_ACTIVITY_GROUPS.map(({ key, labelKey, types }) => {
          const style = groupStyleState(types, mapPreferences.activityTypeStyles);
          const terrain = groupTerrainState(
            types,
            mapPreferences.terrain3DModeByType,
            mapPreferences.terrain3DMode
          );
          const sportName = t(labelKey as 'sportFamilies.ride');

          return (
            <View key={key} style={styles.overrideRow}>
              <Text style={[styles.overrideLabel, isDark && settingsStyles.textLight]}>
                {sportName}
              </Text>
              <SelectButton
                testID={`map-style-pill-${key}`}
                accessibilityLabel={sportName}
                value={style.mixed ? null : style.value}
                unmatchedLabel={t('settings.mixed')}
                options={styleOptions}
                onChange={(choice) => chooseActivityGroupStyle(types, choice)}
              />
              <SelectButton
                testID={`map-terrain-pill-${key}`}
                accessibilityLabel={t('settings.terrain3D')}
                value={terrain.mixed ? null : terrain.value}
                unmatchedLabel={t('settings.mixed')}
                options={terrainOptions}
                onChange={(choice) => chooseGroupTerrain(types, choice)}
              />
            </View>
          );
        })}

        <Text
          style={[
            styles.hintText,
            { color: isDark ? darkColors.textSecondary : colors.textSecondary },
          ]}
        >
          {t('settings.defaultMapHint')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  untitledCard: {
    marginTop: spacing.lg,
  },
  overridesContainer: {
    padding: spacing.md,
  },
  overrideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  overrideLabel: {
    ...typography.bodySmallBold,
    color: colors.textPrimary,
    flex: 1,
    flexShrink: 1,
  },
  hintText: {
    ...typography.caption,
    marginTop: spacing.md,
  },
});
