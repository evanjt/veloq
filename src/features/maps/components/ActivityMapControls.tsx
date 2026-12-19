import { Animated } from 'react-native';
import { useTranslation } from 'react-i18next';

import { getStyleIcon, type MapStyleType } from './mapStyles';
import { MapControlButton } from './MapControlButton';
import {
  activityMapControlCount,
  mapControlSet,
  useMapControlColumn,
} from '../lib/mapControlColumnLayout';
import { styles } from './ActivityMapView.styles';
import { detailMapLayerRows } from './DetailMapLayers';
import { useMapSheetHost } from '@/shared/app/MapSheetHost';
import { useMapChromeFade } from '@/shared/app/mapSheetMode';
import { type MapPalette } from '@/theme';
import { DivergingKeyScale } from './DivergingKeyScale';
import { MapLayersButton, useLayersMenu, type MapLayerRow } from './MapLayersMenu';

const NO_ROWS: MapLayerRow[] = [];

interface ActivityMapControlsProps {
  /** The style a tap of the style toggle draws, which its glyph names. */
  nextStyle: MapStyleType;
  onToggleStyle: () => void;
  hasGradientData: boolean;
  /** The rows of the layers menu for the heatmap, sections and routes, none when there are none to offer. */
  contextRows?: MapLayerRow[];
  gradientActive: boolean;
  onToggleGradient: () => void;
  is3DMode: boolean;
  /** Terrain is loading: the 3D control is busy and ignores presses until it ends. */
  is3DLoading: boolean;
  hasRoute: boolean;
  onToggle3D: () => void;
  bearingAnim: Animated.Value;
  onResetOrientation: () => void;
  /** Whether the camera is off north-up flat, so the compass is drawn. */
  compassShown: boolean;
  enableFullscreen: boolean;
  onOpenFullscreen: () => void;
  /** Height of the map the column sits in; bounds it so no button leaves the map. */
  mapHeight: number;
  isDark: boolean;
  /** The base map the line is drawn over, whose ramp the gradient key repeats. */
  basePalette: MapPalette;
}

export function ActivityMapControls({
  nextStyle,
  onToggleStyle,
  hasGradientData,
  contextRows = NO_ROWS,
  gradientActive,
  onToggleGradient,
  is3DMode,
  is3DLoading,
  hasRoute,
  onToggle3D,
  bearingAnim,
  onResetOrientation,
  compassShown,
  enableFullscreen,
  onOpenFullscreen,
  mapHeight,
  isDark,
  basePalette,
}: ActivityMapControlsProps) {
  const { t } = useTranslation();
  const { top, maxHeight, width } = useMapControlColumn(
    mapHeight,
    activityMapControlCount({ shown: true, enableFullscreen, compassShown })
  );

  const layers = useLayersMenu(true);
  const gradientRows: MapLayerRow[] = hasGradientData
    ? [
        {
          testID: 'activity-map-layer-gradient',
          icon: 'slope-uphill',
          label: t('maps.colorByGradient'),
          checked: gradientActive,
          onPress: () => {
            layers.close();
            onToggleGradient();
          },
          layerKey: gradientActive ? (
            <DivergingKeyScale kind="grade" palette={basePalette} isDark={isDark} />
          ) : undefined,
        },
      ]
    : [];
  const rows = detailMapLayerRows({
    testIDPrefix: 'activity-map',
    styleIcon: getStyleIcon(nextStyle),
    styleLabel: t('maps.toggleStyle'),
    onToggleStyle: () => {
      layers.close();
      onToggleStyle();
    },
    threeD: hasRoute
      ? {
          label: t(is3DMode ? 'maps.disable3D' : 'maps.enable3D'),
          active: is3DMode,
          busy: is3DLoading,
          onToggle: () => {
            layers.close();
            // Terrain is loading, so a press would only queue a second change.
            if (!is3DLoading) onToggle3D();
          },
        }
      : undefined,
    context: [...gradientRows, ...contextRows],
  });
  const buttons = mapControlSet('activity', { compassShown, fullscreen: enableFullscreen });
  // With the card at Full the map is not first, so its buttons go.
  const fade = useMapChromeFade(useMapSheetHost()?.key);

  return (
    <>
      <Animated.View
        testID="activity-map-controls"
        pointerEvents={fade.pointerEvents}
        accessibilityElementsHidden={fade.accessibilityElementsHidden}
        importantForAccessibility={fade.importantForAccessibility}
        style={[styles.controlsContainer, { top, maxHeight, width, opacity: fade.opacity }]}
      >
        {buttons.map((button) => {
          switch (button) {
            case 'layers':
              return (
                <MapLayersButton
                  key={button}
                  testID="activity-map-layers"
                  open={layers.open}
                  onPress={layers.toggle}
                  menu={{
                    testID: 'activity-map-layers-menu',
                    rows,
                    isDark,
                    onClose: layers.close,
                  }}
                />
              );
            case 'fullscreen':
              return (
                <MapControlButton
                  key={button}
                  testID="activity-map-fullscreen"
                  accessibilityLabel={t('maps.openFullscreen')}
                  onPress={onOpenFullscreen}
                >
                  <MapControlButton.Glyph name="fullscreen" />
                </MapControlButton>
              );
            case 'compass':
              return (
                <MapControlButton
                  key={button}
                  testID="activity-map-compass"
                  accessibilityLabel={t('maps.resetOrientation')}
                  onPress={onResetOrientation}
                >
                  <MapControlButton.Compass rotation={bearingAnim} />
                </MapControlButton>
              );
            default:
              return null;
          }
        })}
      </Animated.View>
    </>
  );
}
