import { StyleSheet } from 'react-native';

import { spacing, layout, typography, sizes } from '@/theme';

export const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  /** Waiting for an answer the screen cannot act without. */
  centred: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  timerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  headerRight: {
    flexShrink: 1,
    alignItems: 'flex-end',
    gap: spacing.xs,
  },
  timerText: {
    ...typography.statsHero,
  },
  autoPauseLabel: {
    ...typography.captionBold,
  },
  lockChip: {
    borderRadius: layout.borderRadiusFull,
  },
  statusDot: {
    width: sizes.dot,
    height: sizes.dot,
    borderRadius: layout.borderRadiusFull,
  },
  statusText: {
    flexShrink: 1,
    ...typography.captionBold,
  },
  /** Everything above the bottom slot: shrinks, then scrolls, so the slot never leaves the window. */
  columnRegion: {
    flex: 1,
  },
  columnContent: {
    flexGrow: 1,
  },
  /** Fills the region until it is measured, then takes the height the layout gives it. */
  mainContent: {
    flex: 1,
  },
  map: {
    flex: 1,
  },
  /** The map's slot clips the collapse control when the slot is squeezed to nothing. */
  mapSlot: {
    overflow: 'hidden',
  },
  /** The map slot's stand-in until the first fix, drawn over the map that stays mounted beneath. */
  mapWaiting: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  mapCollapse: {
    position: 'absolute',
    bottom: spacing.xs,
    alignSelf: 'center',
  },
  // Manual entry styles
  manualForm: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  field: {
    marginTop: spacing.md,
  },
  buttonContainer: {
    marginTop: spacing.lg,
  },
});
