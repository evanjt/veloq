/**
 * The one control for a choice of one period. Every screen that picks a window
 * draws it here, so a period reads the same on each: a segmented track, one
 * segment per period.
 *
 * The options carry a label key rather than a label. A calendar week is not a
 * trailing span, so each screen names its own periods and this picker only
 * translates them.
 */

import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SegmentedSwitch } from './SegmentedSwitch';

export interface PeriodPickerOption<T extends string> {
  id: T;
  labelKey: string;
}

export interface PeriodPickerProps<T extends string> {
  value: T;
  options: readonly PeriodPickerOption<T>[];
  onChange: (value: T) => void;
  /** The track's id; each segment is `${testID}-${id}`. */
  testID: string;
  /** The periods drawn in the gold shine, selected or not. */
  highlighted?: ReadonlySet<T>;
  style?: StyleProp<ViewStyle>;
}

export function PeriodPicker<T extends string>({
  value,
  options,
  onChange,
  testID,
  highlighted,
  style,
}: PeriodPickerProps<T>) {
  const { t } = useTranslation();
  return (
    <SegmentedSwitch<T>
      value={value}
      options={options.map((option) => ({
        value: option.id,
        label: t(option.labelKey as never),
        ...(highlighted?.has(option.id) === true && { highlight: true }),
      }))}
      onChange={onChange}
      testID={testID}
      {...(style !== undefined && { style })}
    />
  );
}
