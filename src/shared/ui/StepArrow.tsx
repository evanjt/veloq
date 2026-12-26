/**
 * A step back or forward through a run of pages, such as the weeks of a plan.
 *
 * The arrow points the way the step goes, so it is drawn here once and not beside each pager, where
 * it would read as a row's disclosure chevron and drift from the others in size.
 */

import React from 'react';

import { iconSize } from '@/theme';

import { IconButton } from './IconButton';

interface StepArrowProps {
  direction: 'previous' | 'next';
  /** What a screen reader announces, such as "Next week". */
  accessibilityLabel: string;
  onPress: () => void;
  testID?: string;
}

export function StepArrow({ direction, accessibilityLabel, onPress, testID }: StepArrowProps) {
  return (
    <IconButton testID={testID} accessibilityLabel={accessibilityLabel} onPress={onPress}>
      <IconButton.Glyph
        name={direction === 'next' ? 'chevron-right' : 'chevron-left'}
        size={iconSize.md}
      />
    </IconButton>
  );
}
