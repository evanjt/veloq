import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Icon, type IconName } from '@/shared/ui/Icon';
import { PressTarget } from '@/shared/ui/PressTarget';
import { Txt } from '@/shared/ui/Txt';
import { useLargeText } from '@/shared/ui/useLargeText';
import { useTheme } from '@/shared/app';
import { iconSize, layout, spacing, stroke } from '@/theme';

export interface StartTile {
  /** The start's id from the engine's table, which is also the test id's suffix. */
  id: string;
  /** The control's test id, which the end-to-end flows name. */
  testID: string;
  label: string;
  icon: IconName;
  /** What the start brings and when it alerts, read aloud with the tile. */
  hint: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
}

interface StartTilesProps {
  tiles: readonly StartTile[];
}

function Tile({ tile }: { tile: StartTile }) {
  const { colors: themeColors } = useTheme();
  return (
    // press-area: a tile holds an icon above its label, which a Button cannot draw
    <PressTarget
      testID={tile.testID}
      accessibilityRole="button"
      accessibilityLabel={tile.label}
      accessibilityHint={tile.hint}
      accessibilityState={{ disabled: !!tile.disabled, busy: !!tile.loading }}
      disabled={tile.disabled}
      onPress={tile.onPress}
      style={[
        styles.tile,
        { backgroundColor: themeColors.surface, borderColor: themeColors.border },
      ]}
    >
      <Icon name={tile.icon} size={iconSize.md} color={themeColors.text} />
      <Txt role="bodySmall" style={styles.label}>
        {tile.label}
      </Txt>
    </PressTarget>
  );
}

/**
 * One tile for each start the engine lists, around one drawing of a phone. At
 * large text the drawing sits above a single column, so no label is squeezed.
 */
export function StartTiles({ tiles }: StartTilesProps) {
  const { t } = useTranslation();
  const largeText = useLargeText();
  const { colors: themeColors } = useTheme();

  const phone = (
    <View
      testID="login-start-phone"
      accessible
      accessibilityRole="image"
      accessibilityLabel={t('login.phoneIllustration')}
      style={[styles.phone, { borderColor: themeColors.border }]}
    >
      <View style={[styles.phoneScreen, { backgroundColor: themeColors.surface }]} />
    </View>
  );

  const watch = tiles.some((tile) => tile.id === 'watch');
  const cable = watch ? (
    <View
      testID="login-start-watch-cable"
      accessible
      accessibilityRole="image"
      accessibilityLabel={t('login.watchIllustration')}
      style={styles.cable}
    >
      <View style={[styles.cableLine, { backgroundColor: themeColors.border }]} />
      <Icon name="watch-variant" size={iconSize.md} color={themeColors.text} />
    </View>
  ) : null;

  if (largeText) {
    return (
      <View style={styles.stack} testID="login-start-tiles">
        {phone}
        {cable}
        {tiles.map((tile) => (
          <Tile key={tile.id} tile={tile} />
        ))}
      </View>
    );
  }

  const left = tiles.filter((_, i) => i % 2 === 0);
  const right = tiles.filter((_, i) => i % 2 === 1);
  return (
    <View style={styles.around} testID="login-start-tiles">
      <View style={styles.column}>
        {left.map((tile) => (
          <Tile key={tile.id} tile={tile} />
        ))}
      </View>
      <View style={styles.phoneColumn}>
        {phone}
        {cable}
      </View>
      <View style={styles.column}>
        {right.map((tile) => (
          <Tile key={tile.id} tile={tile} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  around: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  stack: {
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  column: {
    flex: 3,
    gap: spacing.sm,
  },
  phoneColumn: {
    flex: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  phone: {
    width: '100%',
    aspectRatio: 0.5,
    borderWidth: stroke.three,
    borderRadius: layout.borderRadiusLg,
    padding: spacing.xs,
    alignSelf: 'center',
  },
  phoneScreen: {
    flex: 1,
    borderRadius: layout.borderRadiusMd,
  },
  cable: {
    alignItems: 'center',
  },
  cableLine: {
    width: spacing.xs,
    height: spacing.md,
  },
  label: {
    textAlign: 'center',
  },
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    padding: spacing.sm,
    borderWidth: stroke.hairline,
    borderRadius: layout.borderRadiusMd,
  },
});
