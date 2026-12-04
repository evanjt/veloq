import { StyleSheet } from 'react-native';

type Slop = number | { top?: number; bottom?: number; left?: number; right?: number } | undefined;

function slopOn(slop: Slop, side: 'top' | 'bottom' | 'left' | 'right'): number {
  if (typeof slop === 'number') return slop;
  return slop?.[side] ?? 0;
}

/**
 * The distance a control's press reaches on each axis: its drawn size, from a
 * flat or a state-driven style, plus the hit slop on both edges of that axis.
 */
export function reach(node: { props: { style?: unknown; hitSlop?: Slop } }) {
  const resolved =
    typeof node.props.style === 'function'
      ? (node.props.style as (state: { pressed: boolean }) => unknown)({
          pressed: false,
        })
      : node.props.style;
  const style = StyleSheet.flatten(resolved as never) as Record<string, number | undefined>;
  const { hitSlop } = node.props;
  return {
    width:
      Math.max(style.width ?? 0, style.minWidth ?? 0) +
      slopOn(hitSlop, 'left') +
      slopOn(hitSlop, 'right'),
    height:
      Math.max(style.height ?? 0, style.minHeight ?? 0) +
      slopOn(hitSlop, 'top') +
      slopOn(hitSlop, 'bottom'),
  };
}
