/**
 * The round buttons down the right edge of a detail map: layers, then full screen where the map
 * opens it, then the compass while the camera is rotated or tilted. Style and 3D are rows of the
 * layers menu. The section and the route map both draw this column,
 * so the buttons, their order and the layout that sizes the column are written once.
 */
import React from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  MAP_CONTROL_GAP,
  MapControlButton,
  MapLayersButton,
  mapControlColumnLayout,
  mapControlSet,
} from '@/features/maps';

import { layers as layerZ, layout } from '@/theme';

/** Which optional buttons the column holds. The layers button is always drawn. */
interface DetailMapControlFlags {
  /** The full-screen button, drawn when the map opens full screen from here. */
  fullscreen: boolean;
  /** The compass, drawn only while the camera is off north-up flat. */
  compassShown: boolean;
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
  const count = mapControlSet('detail', {
    bearing: flags.compassShown ? 90 : 0,
    pitch: 0,
    fullscreen: flags.fullscreen,
  }).length;
  return mapControlColumnLayout(count, mapHeight, top);
}

interface DetailMapControlColumnProps extends DetailMapControlFlags {
  /** Prefix of the test IDs the buttons carry, such as `section-map` or `route-map`. */
  testIDPrefix: string;
  /** Distance from the top of the map to the column. */
  top: number;
  maxHeight: number;
  width: number;
  /** Whether the layers menu is open, and the button that opens and closes it. */
  layersOpen?: boolean | undefined;
  onToggleLayers: () => void;
  /** The rotation the compass shows, which the map keeps in step with its bearing. */
  bearing: Animated.Value;
  onResetOrientation: () => void;
  onOpenFullscreen?: (() => void) | undefined;
}

export function DetailMapControlColumn({
  testIDPrefix,
  top,
  maxHeight,
  width,
  fullscreen,
  compassShown,
  layersOpen = false,
  onToggleLayers,
  bearing,
  onResetOrientation,
  onOpenFullscreen,
}: DetailMapControlColumnProps) {
  const { t } = useTranslation();
  const buttons = mapControlSet('detail', {
    compassShown,
    fullscreen: fullscreen && !!onOpenFullscreen,
  });
  return (
    <View testID={`${testIDPrefix}-controls`} style={[styles.column, { top, maxHeight, width }]}>
      {buttons.map((button) => {
        switch (button) {
          case 'layers':
            return (
              <MapLayersButton
                key={button}
                testID={`${testIDPrefix}-layers`}
                open={layersOpen}
                onPress={onToggleLayers}
              />
            );
          case 'fullscreen':
            return (
              <MapControlButton
                key={button}
                testID={`${testIDPrefix}-fullscreen`}
                accessibilityLabel={t('maps.openFullscreen')}
                onPress={onOpenFullscreen ?? noop}
              >
                <MapControlButton.Glyph name="fullscreen" />
              </MapControlButton>
            );
          case 'compass':
            return (
              <MapControlButton
                key={button}
                testID={`${testIDPrefix}-compass`}
                accessibilityLabel={t('maps.resetOrientation')}
                onPress={onResetOrientation}
              >
                <MapControlButton.Compass rotation={bearing} />
              </MapControlButton>
            );
          default:
            return null;
        }
      })}
    </View>
  );
}

const noop = () => undefined;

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
