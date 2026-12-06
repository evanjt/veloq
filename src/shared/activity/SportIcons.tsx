/**
 * The icon of every sport that has taken a piece of ground, side by side.
 *
 * A section or route has no sport of its own, so a surface that marks one by
 * sport draws the whole set in one colour rather than picking a member.
 */

import React, { memo } from 'react';
import { SportIcon } from './SportIcon';
import { Stack } from '@/shared/ui/Stack';

interface SportIconsProps {
  sportTypes: readonly string[];
  size: number;
  color: string;
}

export const SportIcons = memo(function SportIcons({ sportTypes, size, color }: SportIconsProps) {
  if (sportTypes.length === 0) return null;
  return (
    <Stack row gap="xxs">
      {sportTypes.map((sport) => (
        <SportIcon key={sport} type={sport} size={size} color={color} />
      ))}
    </Stack>
  );
});
