import { layout, spacing, typography } from '@/theme';

export type TokenKind = 'spacing' | 'radius' | 'type';

export type TokenHit = { onLadder: true; name: string } | { onLadder: false; value: number };

const RADIUS_KEYS = Object.keys(layout).filter(
  (key) => key.startsWith('borderRadius') && key !== 'borderRadiusAppIcon'
) as (keyof typeof layout)[];

/**
 * The token a resolved number came from, read from the live token objects.
 * A `type` lookup matches the font size and, when given, the line height.
 * A value no token holds is off the ladder and comes back with its raw number.
 */
export function tokenFor(kind: TokenKind, value: number, lineHeight?: number): TokenHit {
  if (kind === 'spacing') {
    const key = (Object.keys(spacing) as (keyof typeof spacing)[]).find(
      (k) => spacing[k] === value
    );
    return key ? { onLadder: true, name: `spacing.${key}` } : { onLadder: false, value };
  }
  if (kind === 'radius') {
    const key = RADIUS_KEYS.find((k) => layout[k] === value);
    return key ? { onLadder: true, name: `layout.${key}` } : { onLadder: false, value };
  }
  const key = (Object.keys(typography) as (keyof typeof typography)[]).find((k) => {
    const style = typography[k] as { fontSize?: number; lineHeight?: number };
    return (
      style.fontSize === value && (lineHeight === undefined || style.lineHeight === lineHeight)
    );
  });
  return key ? { onLadder: true, name: `typography.${key}` } : { onLadder: false, value };
}
