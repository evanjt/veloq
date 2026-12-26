import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { type SharedValue } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { Icon } from '@/shared/ui/Icon';
import { IconButton } from '@/shared/ui/IconButton';
import { stackStyle } from '@/shared/ui/Stack';
import { useDragLift } from '@/shared/ui/useDragLift';
import { colors, darkColors, iconSize, layout } from '@/theme';

interface ArrangeRowProps {
  entryKey: string;
  /** What the entry is called, for the handle's spoken label. */
  name: string;
  /** Whether a day sits above and below, for the move buttons and the handle's actions. */
  hasUp: boolean;
  hasDown: boolean;
  /** Past the dense text cap the drag goes and the buttons stay. */
  showHandle: boolean;
  onMove: (by: -1 | 1) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragMove: (absoluteY: number) => void;
  onDrop: (translationY: number) => void;
  /** How far the list has scrolled under the drag, so the lifted row stays under the finger. */
  scrollShift: SharedValue<number>;
  /** The row's own content: its day, sport and name. */
  children: ReactNode;
}

/**
 * An entry of the arranged week: a drag handle, the row, and buttons that move it a day up or
 * down, so no move needs a drag. The handle carries the same two moves as accessibility actions.
 */
export function ArrangeRow({
  entryKey,
  name,
  hasUp,
  hasDown,
  showHandle,
  onMove,
  onDragStart,
  onDragEnd,
  onDragMove,
  onDrop,
  scrollShift,
  children,
}: ArrangeRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const { drag, lift } = useDragLift({
    testID: `plan-arrange-${entryKey}-drag`,
    onDragStart,
    onDragEnd,
    onDragMove,
    onDrop,
    scrollShift,
  });
  const actions = [
    ...(hasUp ? [{ name: 'moveUp', label: t('plan.arrange.moveUp') }] : []),
    ...(hasDown ? [{ name: 'moveDown', label: t('plan.arrange.moveDown') }] : []),
  ];

  return (
    <Animated.View testID={`plan-arrange-${entryKey}`} style={[ROW, lift]}>
      {showHandle ? (
        <GestureDetector gesture={drag}>
          <View
            testID={`plan-arrange-${entryKey}-handle`}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={`${name}. ${t('plan.arrange.handle')}`}
            accessibilityActions={actions}
            onAccessibilityAction={(event) => {
              const action = event.nativeEvent.actionName;
              if (action === 'moveUp') onMove(-1);
              else if (action === 'moveDown') onMove(1);
            }}
            style={styles.handle}
          >
            <Icon name="drag" size={iconSize.md} color={palette.textSecondary} />
          </View>
        </GestureDetector>
      ) : null}
      <View style={styles.content}>{children}</View>
      <IconButton
        testID={`plan-arrange-${entryKey}-up`}
        accessibilityLabel={`${t('plan.arrange.moveUp')}, ${name}`}
        disabled={!hasUp}
        onPress={() => onMove(-1)}
      >
        <IconButton.Glyph name="chevron-up" size={iconSize.md} />
      </IconButton>
      <IconButton
        testID={`plan-arrange-${entryKey}-down`}
        accessibilityLabel={`${t('plan.arrange.moveDown')}, ${name}`}
        disabled={!hasDown}
        onPress={() => onMove(1)}
      >
        <IconButton.Glyph name="chevron-down" size={iconSize.md} />
      </IconButton>
    </Animated.View>
  );
}

const ROW = stackStyle({ row: true, gap: 'xs' });

const styles = StyleSheet.create({
  handle: {
    minWidth: layout.minTapTarget,
    minHeight: layout.minTapTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { flex: 1 },
});
