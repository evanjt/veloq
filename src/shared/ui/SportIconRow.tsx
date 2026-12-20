import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { sportFamilyIcon, sportMarkColour } from '@/shared/activity/sportCategories';
import { darkColors, colors, layout, spacing, stroke, iconSize } from '@/theme';

import { selectedChipPaint } from './Button';
import { DENSE_TEXT_SCALE } from './DenseText';
import * as haptics from './haptics';
import { Icon } from './Icon';
import { PressTarget } from './PressTarget';
import { Txt } from './Txt';

export interface SportIconCell {
  /** The sport family whose glyph and colour the cell draws, and the key it hands back. */
  family: string;
  /** The family's name, as a translation key. */
  label: string;
  /** How many items the family holds, drawn as a caption under the glyph. */
  count?: number;
  testID?: string;
}

interface SportIconRowProps {
  cells: readonly SportIconCell[];
  selected: ReadonlySet<string>;
  onToggle: (family: string) => void;
}

/**
 * One glyph per sport family in equal cells across the row, in the family's colour, the chosen
 * cells filled with the selected-chip fill and its ink. The row neither scrolls nor wraps, and
 * each cell is one press area.
 */
export function SportIconRow({ cells, selected, onToggle }: SportIconRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const paint = selectedChipPaint(isDark);
  return (
    <View style={styles.row}>
      {cells.map(({ family, label, count, testID }) => {
        const chosen = selected.has(family);
        const name = t(label, family);
        const ink = chosen ? paint.ink : sportMarkColour(family, isDark);
        return (
          <PressTarget
            key={family}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={count === undefined ? name : `${name}, ${count}`}
            accessibilityState={{ selected: chosen }}
            fade={false}
            onPress={() => {
              if (!chosen) haptics.selection();
              onToggle(family);
            }}
            style={[
              styles.cell,
              {
                backgroundColor: chosen ? paint.fill : palette.fillNeutral,
                borderColor: chosen ? paint.outline : 'transparent',
              },
            ]}
          >
            <Icon name={sportFamilyIcon(family)} size={iconSize.md} color={ink} />
            {count !== undefined ? (
              <Txt
                testID={testID ? `${testID}-count` : undefined}
                role="caption"
                tone="secondary"
                maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                numberOfLines={1}
                style={chosen ? { color: paint.ink } : undefined}
              >
                {count}
              </Txt>
            ) : null}
          </PressTarget>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.xs },
  cell: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minHeight: layout.minTapTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: layout.borderRadiusMd,
    borderWidth: stroke.one,
    paddingVertical: spacing.xs,
  },
});
