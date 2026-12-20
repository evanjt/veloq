import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useMetricSystem, useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { useTranslation } from 'react-i18next';
import { useMapPreferences } from '../stores/MapPreferencesContext';
import {
  clearTerrainPreviews,
  SMART_3D_MIN_RELIEF_M,
  SMART_3D_RELIEF_PARTS,
} from '@/features/maps';
import { formatElevation } from '@/shared/format/format';
import { MapStylePreviewPicker } from './MapStylePreviewPicker';
import { colors, darkColors, spacing, typography } from '@/theme';
import { RowDivider } from '@/shared/ui/RowGroup';
import { NavRow, ToggleButtonRow, Txt } from '@/shared/ui';
import { HeatmapRow } from './HeatmapRow';
import { HeatmapHiddenList } from './HeatmapHiddenList';
import { anyChoiceIsSmart, countMapOverrides, TERRAIN_LABELS } from '../lib/mapOverrides';
import type { MapStyleChoice, SmartFallback } from '@/features/maps';
import type { Terrain3DMode } from '@/types';
import { SettingsCard } from './SettingsCard';

const TERRAIN_MODES: Terrain3DMode[] = ['off', 'smart', 'always'];
const SMART_FALLBACKS: SmartFallback[] = ['theme', 'light', 'dark'];
const FALLBACK_LABELS = {
  theme: 'settings.smartFallbackTheme',
  light: 'settings.light',
  dark: 'settings.dark',
} as const;

export function MapsSection() {
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { t } = useTranslation();
  const {
    preferences: mapPreferences,
    setDefaultStyle,
    setSmartFallback,
    setTerrain3DMode,
  } = useMapPreferences();

  const handleDefaultMapStyleChange = async (value: string) => {
    await setDefaultStyle(value as MapStyleChoice);
    await clearTerrainPreviews();
  };

  const chooseTerrain3DMode = async (mode: Terrain3DMode) => {
    await setTerrain3DMode(null, mode);
    await clearTerrainPreviews();
  };

  const chooseSmartFallback = async (fallback: SmartFallback) => {
    await setSmartFallback(fallback);
    await clearTerrainPreviews();
  };

  // The basemap that smart actually draws: the theme's own when the fallback follows it.
  const drawnFallback =
    mapPreferences.smartFallback === 'theme'
      ? isDark
        ? 'dark'
        : 'light'
      : mapPreferences.smartFallback;

  const overrideCount = countMapOverrides(mapPreferences);

  // The screen's large title already says Maps, so the one card carries no label.
  return (
    <SettingsCard>
      <View style={styles.headerRow}>
        <Txt role="bodySmallBold">{t('settings.terrain3D')}</Txt>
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
          parts: SMART_3D_RELIEF_PARTS,
        })}
      </Text>
      <Txt role="bodySmallBold" style={styles.styleLabel}>
        {t('settings.defaultStyle')}
      </Txt>
      <MapStylePreviewPicker
        value={mapPreferences.defaultStyle}
        onValueChange={handleDefaultMapStyleChange}
      />
      {anyChoiceIsSmart(mapPreferences) && (
        <View style={styles.headerRow}>
          <Txt role="bodySmallBold">{t('settings.smartFallback')}</Txt>
          <ToggleButtonRow
            testID="smart-fallback"
            value={mapPreferences.smartFallback}
            onValueChange={chooseSmartFallback}
            options={SMART_FALLBACKS.map((fallback) => ({
              value: fallback,
              label: t(FALLBACK_LABELS[fallback]),
              testID: `smart-fallback-${fallback}`,
            }))}
          />
          <Text
            style={[
              styles.terrainHint,
              { color: isDark ? darkColors.textSecondary : colors.textSecondary },
            ]}
          >
            {t('settings.smartSatelliteHint', { fallback: t(FALLBACK_LABELS[drawnFallback]) })}
          </Text>
        </View>
      )}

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
    </SettingsCard>
  );
}

const styles = StyleSheet.create({
  // The gap a section label would have left above the card.
  headerRow: {
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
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
