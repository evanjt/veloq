/**
 * The round buttons down the right edge of a detail map: style, layers, 3D, compass and location,
 * then full screen where the map opens it. The section and the route map both draw this column,
 * so the buttons, their order and the layout that sizes the column are written once.
 */
import React from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  LOCATE_GLYPH,
  MAP_CONTROL_GAP,
  MapControlButton,
  MapLayersButton,
  getStyleIcon,
  mapControlColumnLayout,
  type MapStyleType,
} from '@/features/maps';

import { layers as layerZ, layout } from '@/theme';

/** Which optional buttons the column holds. Style, compass and location are always drawn. */
interface DetailMapControlFlags {
  /** The layers button, drawn when the map has a layer to toggle. */
  layers: boolean;
  /** The 3D toggle, drawn when the map has a line to tilt over. */
  threeD: boolean;
  /** The full-screen button, drawn when the map opens full screen from here. */
  fullscreen: boolean;
}

/**
 * The column's size for these flags in a map `mapHeight` tall, starting `top` below its top edge.
 * The caller fits the map clear of `footprint` and passes the rest to `DetailMapControlColumn`.
 */
export function detailMapControlLayout(
  flags: DetailMapControlFlags,
  mapHeight: number,
  top: number
) {
  const count = 3 + Number(flags.layers) + Number(flags.threeD) + Number(flags.fullscreen);
  return mapControlColumnLayout(count, mapHeight, top);
}

interface DetailMapControlColumnProps extends DetailMapControlFlags {
  /** Prefix of the test IDs the buttons carry, such as `section-map` or `route-map`. */
  testIDPrefix: string;
  /** Distance from the top of the map to the column. */
  top: number;
  maxHeight: number;
  width: number;
  /** The style a tap on the style button draws, which its glyph names. */
  nextStyle: MapStyleType;
  onToggleStyle: () => void;
  /** Whether the layers menu is open, and the button that opens and closes it. */
  layersOpen?: boolean | undefined;
  onToggleLayers?: (() => void) | undefined;
  is3D?: boolean | undefined;
  onToggle3D?: (() => void) | undefined;
  /** The rotation the compass shows, which the map keeps in step with its bearing. */
  bearing: Animated.Value;
  onResetOrientation: () => void;
  locationLoading: boolean;
  locationActive: boolean;
  onGetLocation: () => void;
  onOpenFullscreen?: (() => void) | undefined;
}

export function DetailMapControlColumn({
  testIDPrefix,
  top,
  maxHeight,
  width,
  layers,
  threeD,
  fullscreen,
  nextStyle,
  onToggleStyle,
  layersOpen = false,
  onToggleLayers,
  is3D = false,
  onToggle3D,
  bearing,
  onResetOrientation,
  locationLoading,
  locationActive,
  onGetLocation,
  onOpenFullscreen,
}: DetailMapControlColumnProps) {
  const { t } = useTranslation();
  return (
    <View testID={`${testIDPrefix}-controls`} style={[styles.column, { top, maxHeight, width }]}>
      <MapControlButton
        testID={`${testIDPrefix}-style-toggle`}
        accessibilityLabel={t('maps.toggleStyle')}
        onPress={onToggleStyle}
      >
        <MapControlButton.Glyph name={getStyleIcon(nextStyle)} />
      </MapControlButton>

      {layers && onToggleLayers ? (
        <MapLayersButton
          testID={`${testIDPrefix}-layers`}
          open={layersOpen}
          onPress={onToggleLayers}
        />
      ) : null}

      {threeD && onToggle3D ? (
        <MapControlButton
          testID={`${testIDPrefix}-3d-toggle`}
          accessibilityLabel={t(is3D ? 'maps.disable3D' : 'maps.enable3D')}
          selected={is3D}
          onPress={onToggle3D}
        >
          <MapControlButton.Glyph name="terrain" />
        </MapControlButton>
      ) : null}

      <MapControlButton
        testID={`${testIDPrefix}-compass`}
        accessibilityLabel={t('maps.resetOrientation')}
        onPress={onResetOrientation}
      >
        <MapControlButton.Compass rotation={bearing} />
      </MapControlButton>

      <MapControlButton
        accessibilityLabel={t('maps.goToLocation')}
        accessibilityState={{ busy: locationLoading }}
        selected={locationActive}
        onPress={onGetLocation}
        disabled={locationLoading}
      >
        {locationLoading ? (
          <MapControlButton.Spinner />
        ) : (
          <MapControlButton.Glyph name={LOCATE_GLYPH} />
        )}
      </MapControlButton>

      {fullscreen && onOpenFullscreen ? (
        <MapControlButton
          testID={`${testIDPrefix}-fullscreen`}
          accessibilityLabel={t('maps.openFullscreen')}
          onPress={onOpenFullscreen}
        >
          <MapControlButton.Glyph name="fullscreen" />
        </MapControlButton>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  column: {
    // The caller sets `top`, which clears the status bar and the header, and `maxHeight`, which
    // keeps the column inside the map and wraps the rest into columns to its left.
    position: 'absolute',
    right: layout.cardMargin,
    gap: MAP_CONTROL_GAP,
    // Further columns go to the left, so the first stays on the map's edge.
    flexWrap: 'wrap-reverse',
    justifyContent: 'flex-start',
    zIndex: layerZ.mapOverlay,
  },
});
