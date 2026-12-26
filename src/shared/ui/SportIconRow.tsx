import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { sportFamilyIcon, sportMarkColour } from '@/shared/activity/sportCategories';
import { sportIcon } from '@/shared/activity/sportIcon';
import { darkColors, colors, layout, spacing, stroke, iconSize } from '@/theme';

import { selectedChipPaint } from './Button';
import { DENSE_TEXT_SCALE } from './DenseText';
import * as haptics from './haptics';
import { Icon } from './Icon';
import { PressTarget } from './PressTarget';
import { FitText } from './FitText';
import { Stack } from './Stack';
import { textStyle } from './Txt';

interface SportIconCell {
  /** The sport family whose glyph and colour the cell draws, and the key it hands back. */
  family: string;
  /** The sport type, when a family holds more than one the row offers: drawn and handed back. */
  sport?: string;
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
  /** Draws the chosen cell's name once, on the same line after the cells. */
  named?: boolean;
}

/**
 * One glyph per sport family in equal cells across the row, in the family's colour, the chosen
 * cells filled with the selected-chip fill and its ink. The row neither scrolls nor wraps, and
 * each cell is one press area.
 */
export function SportIconRow({ cells, selected, onToggle, named }: SportIconRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const paint = selectedChipPaint(isDark);
  const chosenCell = named ? cells.find((cell) => selected.has(cellKey(cell))) : undefined;
  return (
    <Stack row align="stretch" gap="xs">
      {cells.map((cell) => {
        const { family, sport, label, count, testID } = cell;
        const key = cellKey(cell);
        const chosen = selected.has(key);
        const name = t(label, family);
        const ink = chosen ? paint.ink : sportMarkColour(key, isDark);
        return (
          <PressTarget
            key={key}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={count === undefined ? name : `${name}, ${count}`}
            accessibilityState={{ selected: chosen }}
            fade={false}
            hitSlop={{ left: HALF_GAP, right: HALF_GAP }}
            onPress={() => {
              if (!chosen) haptics.selection();
              onToggle(key);
            }}
            style={[
              styles.cell,
              {
                backgroundColor: chosen ? paint.fill : palette.fillNeutral,
                borderColor: chosen ? paint.outline : 'transparent',
              },
            ]}
          >
            <Icon
              name={sport ? sportIcon(sport).glyph : sportFamilyIcon(family)}
              size={iconSize.md}
              color={ink}
            />
            {count !== undefined ? (
              <FitText
                testID={testID ? `${testID}-count` : undefined}
                maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                style={[
                  textStyle('caption', 'secondary', isDark),
                  chosen ? { color: paint.ink } : undefined,
                ]}
              >
                {count}
              </FitText>
            ) : null}
          </PressTarget>
        );
      })}
      {chosenCell ? (
        <FitText
          testID="sport-icon-row-name"
          maxFontSizeMultiplier={DENSE_TEXT_SCALE}
          style={[textStyle('label', 'primary', isDark), styles.name]}
        >
          {t(chosenCell.label, chosenCell.family)}
        </FitText>
      ) : null}
    </Stack>
  );
}

// The sport type a cell stands for when it names one, else its family.
function cellKey({ family, sport }: SportIconCell): string {
  return sport ?? family;
}

// Half the gap between cells belongs to each neighbour's press area.
const HALF_GAP = spacing.xs / 2;

const styles = StyleSheet.create({
  name: { flexShrink: 1, alignSelf: 'center', paddingStart: spacing.xs },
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
