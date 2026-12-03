/**
 * The scroll view of a screen under a native stack header, and of every form.
 *
 * A collapsing large title on iOS only works when the screen's scroll view lets the system inset
 * its content, otherwise the content sits under the title at rest. This sets that once for the
 * routes that take a large title in `screenHeaders`. Android has no such inset, so it gets none.
 *
 * It owns the end of its content too: whatever bottom padding the caller gives, it adds the tab
 * bar on a tab screen and, on Android, the navigation bar, so the last row scrolls clear of both.
 *
 * It also owns how a form meets the keyboard, so the field being edited and the action under it
 * stay above it. iOS never resizes for the keyboard, so the scroll view insets itself for it.
 * Android draws edge to edge, so nothing resizes there either, and the scroll view is padded by
 * the part of it the keyboard covers. A tap on a button with the keyboard up reaches the button
 * rather than only dismissing the keyboard, and a drag puts the keyboard away.
 * A prop the caller passes wins over the default.
 *
 * Its content is one readable column, `readableColumn`, centred in a window wider than that.
 *
 * It draws the page surface of the active theme, and a scroll view already grows to fill its
 * parent, so a screen whose root it is restates neither. A caller's style wins.
 */

import React, { forwardRef } from 'react';
import {
  Platform,
  ScrollView,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
  type ScrollViewInstance,
} from 'react-native';
import { layout, surface } from '@/theme';
import { flattenStyle } from './flattenStyle';
import { KeyboardClearance, padsForKeyboard } from './KeyboardClearance';
import { useScrollEndInset } from './tabBarClearance';
import { useTheme } from '@/shared/app';

type ScreenScrollDefaults = Pick<
  ScrollViewProps,
  | 'contentInsetAdjustmentBehavior'
  | 'automaticallyAdjustKeyboardInsets'
  | 'keyboardShouldPersistTaps'
  | 'keyboardDismissMode'
>;

/**
 * The keyboard defaults alone, for a form's scroll view that is not a screen's, such as the body
 * of a native sheet, whose frame clears the keyboard on Android.
 */
export const formKeyboardProps: ScreenScrollDefaults = padsForKeyboard
  ? { keyboardShouldPersistTaps: 'handled', keyboardDismissMode: 'on-drag' }
  : {
      automaticallyAdjustKeyboardInsets: true,
      keyboardShouldPersistTaps: 'handled',
      keyboardDismissMode: 'interactive',
    };

/**
 * The same defaults for a screen whose body is a `FlatList`, a `SectionList` or another library's
 * `ScrollView`: spread it onto that view, and wrap it in `KeyboardClearance` when it holds a field.
 * `lint:large-title-scroll` looks for this name on one of them in a large-title route.
 */
export const screenListInsets: ScreenScrollDefaults =
  Platform.OS === 'ios'
    ? { contentInsetAdjustmentBehavior: 'automatic', ...formKeyboardProps }
    : formKeyboardProps;

/**
 * A screen's content column: the full width on a phone, and `layout.maxContentWidth` centred in
 * a wider window. Put it first on the content container of a screen's vertical list, so the
 * screen's own padding applies inside the column.
 */
export const readableColumn: ViewStyle = {
  width: '100%',
  maxWidth: layout.maxContentWidth,
  alignSelf: 'center',
};

/** A content style with its bottom padding grown by `extra`, read through the shorthands. */
export function withEndPadding(style: StyleProp<ViewStyle>, extra: number): StyleProp<ViewStyle> {
  if (extra === 0) return style;
  const flat = flattenStyle(style);
  const own = flat.paddingBottom ?? flat.paddingVertical ?? flat.padding ?? 0;
  return [style, { paddingBottom: (typeof own === 'number' ? own : 0) + extra }];
}

export const ScreenScrollView = forwardRef<ScrollViewInstance, ScrollViewProps>(
  function ScreenScrollView({ contentContainerStyle, style, ...props }, ref) {
    const { isDark } = useTheme();
    const endInset = useScrollEndInset();
    const column = props.horizontal
      ? contentContainerStyle
      : [readableColumn, contentContainerStyle];
    return (
      <KeyboardClearance>
        <ScrollView
          ref={ref}
          focusable={false}
          {...screenListInsets}
          {...props}
          style={[surface('page', isDark), style]}
          contentContainerStyle={withEndPadding(column, endInset)}
        />
      </KeyboardClearance>
    );
  }
);
