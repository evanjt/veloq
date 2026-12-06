import { iconTokens } from './tokens.generated';

/**
 * The six sizes an icon is drawn at.
 *
 * An icon beside text matches the text: `sm` with `caption` and `bodyCompact`,
 * `md` with `bodySmall` and `body`, `lg` in titles and toolbars. `xl` is the
 * glyph on a 56 pt primary button, `xxl` the glyph of an empty or error state.
 * A size between two rungs folds to the nearer one, and where a glyph no longer
 * fits its pill, the pill changes rather than the glyph.
 */
export const iconSize = {
  xs: iconTokens['icon-xs'],
  sm: iconTokens['icon-sm'],
  md: iconTokens['icon-md'],
  lg: iconTokens['icon-lg'],
  xl: iconTokens['icon-xl'],
  xxl: iconTokens['icon-xxl'],
} as const;

export type IconSize = (typeof iconSize)[keyof typeof iconSize];
