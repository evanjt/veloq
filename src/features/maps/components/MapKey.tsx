/**
 * The key to what a map's colours mean. `MapKey` is the card that sits over the
 * map; its rows also sit inside a menu that is already a card. A key whose rows
 * switch a layer passes `interactive`, so its rows take touches and the map
 * beside them does not.
 *
 * - `MapKeySwatch`: one colour, or a run of colours, beside what it stands for,
 *   or alone where the row it sits in already names the layer, optionally
 *   with the glyph the map draws along that line, dashed as the map dashes
 *   it, or on the edge the map draws under it.
 * - `MapKeyRamp`: a continuous scale, labelled with what it measures, with its two ends named or its values
 *   ticked where they fall along it.
 */

import React from 'react';
import { View, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from 'react-native-paper';

import { Icon, type IconName } from '@/shared/ui/Icon';
import { OVERLAY_EDGE_MARGIN } from '@/features/maps/lib/mapLineWidths';
import { colors, darkColors, iconSize, raised, spacing, typography, layout } from '@/theme';

/** A row's swatch, the 16 by 4 bar the guide draws for a line. */
const SWATCH_WIDTH = 16;
const SWATCH_HEIGHT = 4;
/** Width of a ramp, fixed so a tick lands at its share of the scale. */
const RAMP_WIDTH = 160;
/** Room a tick's label is centred in. */
const TICK_WIDTH = 40;

/** The colours cycled until their dashes and gaps cover a menu's width; the swatch clips the rest. */
function repeatToWidth(runs: readonly string[], dash: readonly [number, number]): string[] {
  const period = (dash[0] + dash[1]) * SWATCH_HEIGHT;
  const count = Math.ceil(layout.mapLayersMenuWidth / period) + 1;
  return Array.from({ length: count }, (_, i) => runs[i % runs.length] ?? '');
}

export function MapKey({
  isDark,
  style,
  testID,
  interactive = false,
  children,
}: {
  isDark: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string | undefined;
  /** Lets touches reach the rows, for a key whose rows switch a layer. */
  interactive?: boolean;
  children: React.ReactNode;
}) {
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: (isDark ? darkColors : colors).surfaceRaised },
        raised('mapOverlay', isDark),
        style,
      ]}
      testID={testID}
      pointerEvents={interactive ? 'box-none' : 'none'}
    >
      {children}
    </View>
  );
}

export function MapKeySwatch({
  swatch,
  shape = 'line',
  glyph,
  dash,
  edge,
  label,
  stretch = false,
  isDark,
  testID,
}: {
  /** One colour, or several drawn side by side as one swatch. */
  swatch: string | readonly string[];
  /** A line for a drawn line, a dot for a point. */
  shape?: 'line' | 'dot';
  /** A symbol the map draws along the line, drawn over a single-colour line swatch. */
  glyph?: { name: IconName; color: string } | undefined;
  /**
   * A line drawn dashed, as `[dash, gap]` in multiples of its width, the form
   * a map's dash array takes. Each colour is one dash.
   */
  dash?: readonly [number, number] | undefined;
  /** The edge a map draws under the line, showing either side of it and through its gaps. */
  edge?: string | undefined;
  /** What the swatch stands for; left out where the row it sits in already names it. */
  label?: string | undefined;
  /**
   * Fill the width of the column it sits in rather than the fixed swatch
   * width, so a line key spans the menu as a ramp does. A dashed line repeats
   * its pattern across the width, so a dash and its gap keep the map's ratio.
   */
  stretch?: boolean;
  isDark?: boolean;
  testID?: string | undefined;
}) {
  const runs = typeof swatch === 'string' ? [swatch] : swatch;
  return (
    <View style={[styles.row, stretch && styles.rowStretch]} testID={testID}>
      {dash || edge ? (
        <View
          testID="map-key-swatch"
          style={[
            styles.edged,
            stretch && styles.fill,
            stretch && styles.clipped,
            edge !== undefined && { backgroundColor: edge },
          ]}
        >
          {dash ? (
            (stretch ? repeatToWidth(runs, dash) : runs).map((colour, i) => (
              <React.Fragment key={i}>
                {i > 0 ? (
                  <View
                    testID="map-key-dash-gap"
                    style={{ width: dash[1] * SWATCH_HEIGHT, height: SWATCH_HEIGHT }}
                  />
                ) : null}
                <View
                  testID="map-key-dash"
                  style={{
                    width: dash[0] * SWATCH_HEIGHT,
                    height: SWATCH_HEIGHT,
                    backgroundColor: colour,
                  }}
                />
              </React.Fragment>
            ))
          ) : (
            <View
              style={[styles.line, styles.runs, stretch && styles.fill, stretch && styles.fillLine]}
            >
              {runs.map((colour, i) => (
                <View
                  key={i}
                  testID="map-key-run"
                  style={[styles.step, { backgroundColor: colour }]}
                />
              ))}
            </View>
          )}
        </View>
      ) : runs.length === 1 && glyph ? (
        <View testID="map-key-swatch" style={styles.glyphSwatch}>
          <View style={[styles.line, { backgroundColor: runs[0] }]} />
          <Icon
            name={glyph.name}
            size={iconSize.xs}
            color={glyph.color}
            style={styles.glyph}
            testID="map-key-swatch-glyph"
          />
        </View>
      ) : runs.length === 1 ? (
        <View
          testID="map-key-swatch"
          style={[
            shape === 'dot' ? styles.dot : styles.line,
            stretch && shape !== 'dot' && styles.fill,
            stretch && shape !== 'dot' && styles.fillLine,
            { backgroundColor: runs[0] },
          ]}
        />
      ) : (
        <View
          testID="map-key-swatch"
          style={[styles.line, styles.runs, stretch && styles.fill, stretch && styles.fillLine]}
        >
          {runs.map((colour, i) => (
            <View key={i} testID="map-key-run" style={[styles.step, { backgroundColor: colour }]} />
          ))}
        </View>
      )}
      {label !== undefined ? (
        <Text style={[styles.text, isDark && styles.textDark]}>{label}</Text>
      ) : null}
    </View>
  );
}

export function MapKeyRamp({
  ramp,
  label,
  ends,
  ticks,
  stretch = false,
  isDark,
  testID,
}: {
  /** The scale's colours, evenly spaced from one end to the other. */
  ramp: readonly string[];
  /** What the scale measures, set above the bar. */
  label?: string;
  /** What the two ends stand for. */
  ends?: readonly [string, string];
  isDark: boolean;
  testID?: string | undefined;
} & (
  | {
      /** Values named where they fall along the scale, `at` from 0 to 1. */
      ticks?: readonly { at: number; label: string }[];
      stretch?: false;
    }
  | {
      ticks?: undefined;
      /**
       * Fill the width of the column it sits in rather than the fixed ramp
       * width. A ticked ramp keeps the fixed width, which places its ticks.
       */
      stretch: true;
    }
)) {
  const textStyle = [styles.text, isDark && styles.textDark];
  return (
    <View style={[styles.ramp, stretch && styles.rampStretch]} testID={testID}>
      {label !== undefined ? <Text style={textStyle}>{label}</Text> : null}
      <View style={styles.rampBar}>
        {ramp.map((colour, i) => (
          <View
            key={i}
            testID="map-key-ramp-step"
            style={[styles.step, { backgroundColor: colour }]}
          />
        ))}
      </View>
      {ticks ? (
        <View style={styles.ticks}>
          {ticks.map(({ at, label }) => (
            <View
              key={at}
              style={[
                styles.tick,
                {
                  left: Math.min(
                    RAMP_WIDTH - TICK_WIDTH,
                    Math.max(0, at * RAMP_WIDTH - TICK_WIDTH / 2)
                  ),
                },
              ]}
            >
              <Text style={[textStyle, styles.tickText]}>{label}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {ends ? (
        <View style={styles.ends}>
          <Text style={[textStyle, styles.endText]}>{ends[0]}</Text>
          <Text style={[textStyle, styles.endText, styles.endTextLast]}>{ends[1]}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    left: spacing.sm,
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xsPlus,
    borderRadius: layout.borderRadiusMd,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xsPlus,
  },
  rowStretch: {
    alignSelf: 'stretch',
  },
  fill: {
    flex: 1,
  },
  clipped: {
    overflow: 'hidden',
  },
  fillLine: {
    width: undefined,
  },
  line: {
    width: SWATCH_WIDTH,
    height: SWATCH_HEIGHT,
    borderRadius: layout.borderRadiusFull,
  },
  edged: {
    flexDirection: 'row',
    padding: OVERLAY_EDGE_MARGIN / 2,
    borderRadius: layout.borderRadiusFull,
  },
  glyphSwatch: {
    width: SWATCH_WIDTH,
    height: iconSize.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyph: {
    position: 'absolute',
  },
  runs: {
    width: 28,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: layout.borderRadiusFull,
  },
  ramp: {
    width: RAMP_WIDTH,
    gap: spacing.xxs,
  },
  rampStretch: {
    width: undefined,
    alignSelf: 'stretch',
  },
  rampBar: {
    height: 6,
    flexDirection: 'row',
    borderRadius: layout.borderRadiusFull,
    overflow: 'hidden',
  },
  step: {
    flex: 1,
  },
  ticks: {
    height: typography.caption.lineHeight,
  },
  tick: {
    position: 'absolute',
    width: TICK_WIDTH,
  },
  tickText: {
    textAlign: 'center',
  },
  ends: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  endText: {
    flexShrink: 1,
  },
  endTextLast: {
    textAlign: 'right',
  },
  text: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  textDark: {
    color: darkColors.textSecondary,
  },
});
