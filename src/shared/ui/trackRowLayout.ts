import { StyleSheet } from 'react-native';

import { layout, spacing, typography } from '@/theme';

/** Geometry of a `TrackRow` and the skeleton that stands in for it. */
export const ROW_PREVIEW_WIDTH = 48;
export const ROW_PREVIEW_HEIGHT = 36;
export const ROW_PADDING_HORIZONTAL = spacing.md;
const ROW_PADDING_VERTICAL = spacing.sm;

/**
 * The containers a track row stands in, and its skeleton with it.
 * The meta line is in the caption role whatever it holds, so a row stands as
 * tall with a proximity tag as without one.
 */
export const rowContainers = StyleSheet.create({
  wrapper: {},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: layout.minTapTarget,
    paddingHorizontal: ROW_PADDING_HORIZONTAL,
    paddingVertical: ROW_PADDING_VERTICAL,
  },
  count: {
    ...typography.caption,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  countCell: {
    flexShrink: 0,
  },
  previewBox: {
    width: ROW_PREVIEW_WIDTH,
    height: ROW_PREVIEW_HEIGHT,
    borderRadius: layout.borderRadiusXs,
    overflow: 'hidden',
  },
  infoContainer: {
    flex: 1,
    minWidth: 0,
    marginLeft: spacing.sm,
    marginRight: spacing.xs,
  },
  name: {
    ...typography.bodyCompactBold,
    flexShrink: 1,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginTop: spacing.xxs,
    gap: spacing.sm,
  },
  metaText: {
    ...typography.caption,
  },
});
