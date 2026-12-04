import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useMetricSystem, useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { useTranslation } from 'react-i18next';
import { useMapPreferences } from '../stores/MapPreferencesContext';
import { clearTerrainPreviews, SMART_3D_MIN_RELIEF_M } from '@/features/maps';
import { formatElevation } from '@/shared/format/format';
import { MapStylePreviewPicker } from './MapStylePreviewPicker';
import { colors, darkColors, spacing, typography } from '@/theme';
import { RowDivider } from '@/shared/ui/RowGroup';
import { NavRow, ToggleButtonRow } from '@/shared/ui';
import { HeatmapRow } from './HeatmapRow';
import { HeatmapHiddenList } from './HeatmapHiddenList';
import { countMapOverrides, TERRAIN_LABELS } from '../lib/mapOverrides';
import { settingsStyles } from './settingsStyles';
import type { MapStyleType } from '@/features/maps';
import type { Terrain3DMode } from '@/types';

const TERRAIN_MODES: Terrain3DMode[] = ['off', 'smart', 'always'];

export function MapsSection() {
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { t } = useTranslation();
  const { preferences: mapPreferences, setDefaultStyle, setTerrain3DMode } = useMapPreferences();

  const handleDefaultMapStyleChange = async (value: string) => {
    await setDefaultStyle(value as MapStyleType);
    await clearTerrainPreviews();
  };

  const chooseTerrain3DMode = async (mode: Terrain3DMode) => {
    await setTerrain3DMode(null, mode);
    await clearTerrainPreviews();
  };

  const overrideCount = countMapOverrides(mapPreferences);

  // The screen's large title already says Maps, so the one card carries no label.
  return (
    <View
      style={[
        settingsStyles.sectionCard,
        isDark && settingsStyles.sectionCardDark,
        styles.untitledCard,
      ]}
    >
      <View style={styles.headerRow}>
        <Text style={[styles.mapStyleLabel, isDark && settingsStyles.textLight]}>
          {t('settings.terrain3D')}
        </Text>
        <ToggleButtonRow
          testID="terrain-3d-mode"
          value={mapPreferences.terrain3DMode}
          onValueChange={chooseTerrain3DMode}
          options={TERRAIN_MODES.map((mode) => ({
            value: mode,
            label: t(TERRAIN_LABELS[mode] as 'settings.terrain3DOff'),
            testID: `terrain-3d-${mode}`,
          }))}
        />
      </View>
      <Text
        style={[
          styles.terrainHint,
          { color: isDark ? darkColors.textSecondary : colors.textSecondary },
        ]}
      >
        {t('settings.terrain3DSmartHint', {
          height: formatElevation(SMART_3D_MIN_RELIEF_M, isMetric),
        })}
      </Text>
      <Text style={[styles.mapStyleLabel, styles.styleLabel, isDark && settingsStyles.textLight]}>
        {t('settings.defaultStyle')}
      </Text>
      <MapStylePreviewPicker
        value={mapPreferences.defaultStyle}
        onValueChange={handleDefaultMapStyleChange}
      />

      {/* The heatmap is something the map draws, so it lives here. */}
      <HeatmapRow />
      <HeatmapHiddenList />

      <RowDivider />
      <NavRow
        icon="tune-variant"
        title={t('settings.customiseByActivity')}
        subtitle={
          overrideCount > 0
            ? t('settings.overridesSet', { count: overrideCount })
            : t('settings.overridesNone')
        }
        onPress={() => navigateTo('/map-overrides')}
        testID="map-overrides-row"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // The gap a section label would have left above the card.
  untitledCard: {
    marginTop: spacing.lg,
  },
  headerRow: {
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  mapStyleLabel: {
    ...typography.bodySmallBold,
    color: colors.textPrimary,
  },
  styleLabel: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
  },
  terrainHint: {
    ...typography.caption,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
});
