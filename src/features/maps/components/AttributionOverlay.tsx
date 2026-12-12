/**
 * AttributionOverlay - Map attribution text overlay
 *
 * Displays map source attribution (e.g. "© OpenStreetMap") at the bottom of a map.
 * Manages its own internal state so the parent can update attribution via a ref
 * without causing a re-render of the map container.
 *
 * Used by ActivityMapView; extracted for reuse and readability.
 */

import React, {
  memo,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type TextLayoutEvent } from 'react-native';
import { useTheme } from '@/shared/app';
import { useMapSheetCreditStore } from '@/shared/app/mapSheetCredit';
import {
  colors,
  colorWithOpacity,
  darkColors,
  layers,
  layout,
  opacity,
  spacing,
  typography,
} from '@/theme';
import { Txt } from '@/shared/ui/Txt';

const BAR_PADDING_VERTICAL = spacing.xxs;
const BAR_LINE_HEIGHT = typography.caption.lineHeight;

/**
 * Vertical space a one-line bar claims above the map's bottom edge. Map
 * attribution is a licence condition, so anything drawn over the same edge
 * has to pad itself clear of this rather than cover it. It is only the value
 * to start from: at a large font scale the credit grows a line, so a caller
 * that has to clear the bar takes the measured height from
 * `onClearanceChange` instead of assuming a line count.
 */
export const ATTRIBUTION_CLEARANCE = BAR_PADDING_VERTICAL * 2 + BAR_LINE_HEIGHT;

type AttributionBarSpan = 'hug' | 'span';

/**
 * Whether the bar hugs the map's bottom-right corner or spans the map's width. A credit hugs
 * when its single line, with the horizontal padding on both sides, fits the map. A credit that
 * wraps has no single-line width and is passed as `Infinity`, so it spans.
 */
export function attributionBarSpan(
  textWidth: number,
  mapWidth: number,
  padding: number
): AttributionBarSpan {
  return textWidth + padding * 2 <= mapWidth ? 'hug' : 'span';
}

export interface AttributionOverlayRef {
  setAttribution: (text: string) => void;
}

interface AttributionOverlayProps {
  initialAttribution: string;
  /** Measured bar height, reported whenever the wrap changes. */
  onClearanceChange?: ((clearance: number) => void) | undefined;
  /** Height over the map's foot that something else covers, which the bar sits on. */
  bottomInset?: number | undefined;
  /**
   * Corner radius of the rounded top edge the bar sits on, a sheet's. The bar stands in from
   * each side by it, so the edge's corners stay rounded under the credit.
   */
  edgeRadius?: number | undefined;
  /**
   * The key of the map sheet host this map belongs to. While a sheet covers the map's foot
   * (`bottomInset` above zero) the credit is published for the sheet to draw as its own first
   * line and this draws no bar; with nothing covering the map the bar is drawn as usual.
   */
  sheetKey?: string | undefined;
}

export const AttributionOverlay = memo(
  forwardRef<AttributionOverlayRef, AttributionOverlayProps>(
    ({ initialAttribution, onClearanceChange, bottomInset = 0, edgeRadius = 0, sheetKey }, ref) => {
      // The bar is chrome, so it follows the app theme rather than the base drawn under it.
      const { isDark } = useTheme();
      const [attribution, setAttribution] = useState(initialAttribution);
      const [textWidth, setTextWidth] = useState<number | undefined>(undefined);
      const [mapWidth, setMapWidth] = useState<number | undefined>(undefined);
      const reportedRef = useRef<number | null>(null);

      useImperativeHandle(ref, () => ({
        setAttribution,
      }));

      const handleLayout = useCallback(
        (event: LayoutChangeEvent) => {
          const clearance = event.nativeEvent.layout.height;
          if (reportedRef.current === clearance) return;
          reportedRef.current = clearance;
          onClearanceChange?.(clearance);
        },
        [onClearanceChange]
      );

      const handleMapLayout = useCallback((event: LayoutChangeEvent) => {
        setMapWidth(event.nativeEvent.layout.width);
      }, []);

      // One line reports its own width; a wrapped credit is wider than the map, so it spans.
      const handleTextLayout = useCallback((event: TextLayoutEvent) => {
        const [only] = event.nativeEvent.lines;
        setTextWidth(event.nativeEvent.lines.length === 1 && only ? only.width : Infinity);
      }, []);

      // A sheet's edge keeps its insets, so the credit spans between them whatever the line.
      const spans =
        edgeRadius > 0 ||
        textWidth === undefined ||
        mapWidth === undefined ||
        attributionBarSpan(textWidth, mapWidth, spacing.sm) === 'span';

      const inSheet = !!sheetKey && bottomInset > 0;
      useEffect(() => {
        if (!inSheet || !sheetKey) return undefined;
        useMapSheetCreditStore.getState().set(sheetKey, attribution);
        return undefined;
      }, [inSheet, sheetKey, attribution]);
      useEffect(() => {
        if (!inSheet || !sheetKey) return undefined;
        return () => useMapSheetCreditStore.getState().clear(sheetKey);
      }, [inSheet, sheetKey]);

      if (inSheet) return null;

      // A caller that waits on the map for its credit draws no blank bar meanwhile.
      if (!attribution) return null;

      return (
        <>
          {/* Zero-height and full width, so its layout is the map's width for the span decision. */}
          <View
            testID="map-attribution-width"
            style={attributionStyles.widthSensor}
            pointerEvents="none"
            onLayout={handleMapLayout}
          />
          <View
            testID="map-attribution"
            style={[
              attributionStyles.attribution,
              spans ? attributionStyles.attributionSpan : attributionStyles.attributionHug,
              bottomInset > 0 && { bottom: bottomInset },
              edgeRadius > 0 && { left: edgeRadius, right: edgeRadius },
            ]}
            pointerEvents="none"
          >
            <View
              testID="map-attribution-bar"
              style={[
                attributionStyles.attributionBar,
                edgeRadius > 0 && attributionStyles.attributionBarOnEdge,
                {
                  backgroundColor: colorWithOpacity(
                    (isDark ? darkColors : colors).surfaceRaised,
                    opacity.pressed
                  ),
                },
              ]}
              onLayout={handleLayout}
            >
              <Txt
                dense
                role="micro"
                tone="secondary"
                testID="map-attribution-text"
                style={attributionStyles.attributionText}
                onTextLayout={handleTextLayout}
              >
                {attribution}
              </Txt>
            </View>
          </View>
        </>
      );
    }
  )
);

AttributionOverlay.displayName = 'AttributionOverlay';

const attributionStyles = StyleSheet.create({
  widthSensor: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 0,
  },
  attribution: {
    position: 'absolute',
    bottom: 0,
    zIndex: layers.mapOverlay,
  },
  // A credit whose line does not fit the map spans it, so the long satellite
  // credit fits one line at phone width. It is a licence condition, so past one
  // line it wraps, never truncates.
  attributionSpan: {
    left: 0,
    right: 0,
  },
  // A credit that fits one line sits in the bottom-right corner, sized to its text
  // and never wider than the map.
  attributionHug: {
    right: 0,
    maxWidth: '100%',
  },
  attributionBar: {
    paddingHorizontal: spacing.sm,
    paddingVertical: BAR_PADDING_VERTICAL,
  },
  // Inset from a rounded edge the bar is a tab rising from it, rounded where it stands free.
  attributionBarOnEdge: {
    borderTopLeftRadius: layout.borderRadiusSm,
    borderTopRightRadius: layout.borderRadiusSm,
  },
  attributionText: {
    textAlign: 'right',
  },
});
