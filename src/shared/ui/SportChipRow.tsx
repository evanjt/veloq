import React, { useState } from 'react';
import {
  I18nManager,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import {
  colors,
  colorWithOpacity,
  controlHeight,
  darkColors,
  spacing,
  slopToMinTapTarget,
} from '@/theme';
import { useTheme } from '@/shared/app';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { ToggleButton } from './Button';
import { chipRowFades } from './chipRowFade';

export interface SportChip {
  key: string;
  label: string;
  count?: number;
  testID?: string;
  /** The family or sport whose dot it draws, when `key` names neither. */
  category?: string;
}

interface SportChipRowBaseProps {
  chips: readonly SportChip[];
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** The colour behind the row, which the edge fades blend into. Defaults to the page surface. */
  ground?: string;
}

/** Any number of chips selected, each tap toggling one. */
interface MultiSelectProps extends SportChipRowBaseProps {
  selected: ReadonlySet<string>;
  onToggle: (key: string) => void;
}

/** At most one chip selected, each tap handing its key to the caller. */
interface SingleSelectProps extends SportChipRowBaseProps {
  value: string | undefined;
  onSelect: (key: string) => void;
}

type SportChipRowProps = MultiSelectProps | SingleSelectProps;

export function SportChipRow(props: SportChipRowProps) {
  const { chips, children, style, ground } = props;
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isSelected = (key: string) =>
    'value' in props ? props.value === key : props.selected.has(key);
  const onPress = (key: string) => ('value' in props ? props.onSelect(key) : props.onToggle(key));
  const [measure, setMeasure] = useState({ contentWidth: 0, viewportWidth: 0, offset: 0 });
  const fades = chipRowFades(measure);
  const fadeGround = ground ?? (isDark ? darkColors.surfacePage : colors.surfacePage);
  const isRTL = I18nManager.isRTL;
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    setMeasure({
      contentWidth: contentSize.width,
      viewportWidth: layoutMeasurement.width,
      offset: contentOffset.x,
    });
  };
  return (
    <View style={[styles.scroller, style]}>
      <ScrollView
        horizontal
        focusable={false}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={onScroll}
        onLayout={(event) =>
          setMeasure((m) => ({ ...m, viewportWidth: event.nativeEvent.layout.width }))
        }
        onContentSizeChange={(width) => setMeasure((m) => ({ ...m, contentWidth: width }))}
        contentContainerStyle={styles.row}
      >
        {chips.map((chip) => (
          // The chip keeps the selector fill and its label names the sport. The dot
          // repeats the label in the family colour, so it is not held to a mark's 3:1
          // on the chip ground, and a chip without a label may not carry one.
          <ToggleButton
            key={chip.key}
            {...(chip.testID && { testID: chip.testID })}
            label={t(chip.label, chip.key)}
            selected={isSelected(chip.key)}
            mark={sportMarkColour(chip.category ?? chip.key, isDark)}
            {...(chip.count !== undefined && { count: chip.count })}
            onPress={() => onPress(chip.key)}
          />
        ))}
        {children}
      </ScrollView>
      {fades.start ? (
        <LinearGradient
          testID="chip-row-fade-start"
          colors={[fadeGround, colorWithOpacity(fadeGround, 0)]}
          start={{ x: isRTL ? 1 : 0, y: 0 }}
          end={{ x: isRTL ? 0 : 1, y: 0 }}
          style={[styles.fade, styles.fadeStart]}
          pointerEvents="none"
        />
      ) : null}
      {fades.end ? (
        <LinearGradient
          testID="chip-row-fade-end"
          colors={[colorWithOpacity(fadeGround, 0), fadeGround]}
          start={{ x: isRTL ? 1 : 0, y: 0 }}
          end={{ x: isRTL ? 0 : 1, y: 0 }}
          style={[styles.fade, styles.fadeEnd]}
          pointerEvents="none"
        />
      ) : null}
    </View>
  );
}

// A horizontal scroller clips its children, so the row is as tall as the chips'
// tap targets rather than their drawn height, or the slop above and below would
// fall outside it and take no touch.
const rowInset = Math.max(spacing.xs, slopToMinTapTarget(controlHeight.chip).top);

const styles = StyleSheet.create({
  scroller: { flexGrow: 0 },
  fade: { position: 'absolute', top: 0, bottom: 0, width: spacing.lg },
  fadeStart: { start: 0 },
  fadeEnd: { end: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: rowInset },
});
