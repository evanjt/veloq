import React from 'react';
import { View } from 'react-native';
import { Txt } from '@/shared/ui';
import { useTheme, type Theme } from '@/shared/app';
import { colors, colorWithOpacity, opacity, typography } from '@/theme';
import type { Annotation, AnnotationKind } from './annotations';

/** One tint per kind, so a band reads as padding, gap, radius or text before its label does. */
function kindColour(kind: AnnotationKind, theme: Theme): string {
  switch (kind) {
    case 'padding':
      return theme.colors.primary;
    case 'gap':
      return theme.colors.success;
    case 'radius':
      return colors.chartPurple;
    default:
      return colors.chartCyan;
  }
}

/**
 * Draws each annotation as a tinted band over the view it was read from, with its label
 * inside. It is absolutely positioned over the stage and takes no touches.
 */
export function AnnotationOverlay({ annotations }: { annotations: readonly Annotation[] }) {
  const theme = useTheme();
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
    >
      {annotations.map((a, i) => (
        <View
          key={`${a.kind}-${i}`}
          style={{
            position: 'absolute',
            left: a.rect.x,
            top: a.rect.y,
            width: a.rect.width,
            height: a.rect.height,
            backgroundColor: colorWithOpacity(
              a.offLadder ? theme.colors.warning : kindColour(a.kind, theme),
              opacity.tint4
            ),
            overflow: 'hidden',
          }}
        >
          <Txt
            style={{
              fontSize: typography.micro.fontSize,
              lineHeight: typography.micro.lineHeight,
            }}
            numberOfLines={1}
          >
            {a.label}
          </Txt>
        </View>
      ))}
    </View>
  );
}
