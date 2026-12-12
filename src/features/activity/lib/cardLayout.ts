import { StyleSheet } from 'react-native';

import { ENDPOINT_3D_CASING_RADIUS } from '@/features/maps/light';
import { slopToMinTapTarget, spacing, typography } from '@/theme';

/** Geometry of the feed's activity card, read by the card and by its skeleton. */
export const CARD_HEIGHT = 240;
export const CARD_MARGIN = spacing.smPlus;
/** The zone strip under the card's stats; its top zone stands this tall. */
export const ZONE_STRIP_HEIGHT = spacing.smPlus;
/** The header drawn over the map's top: its padding, the name line and the date line. */
export const CARD_HEADER_CLEARANCE =
  spacing.smPlus +
  (typography.cardTitle.lineHeight ?? 0) +
  spacing.xxs +
  (typography.caption.lineHeight ?? 0);
/** The stats drawn over the map's foot: the primary row, the zone strip and the secondary row. */
export const CARD_STATS_CLEARANCE =
  spacing.md +
  (typography.bodyBold.lineHeight ?? 0) +
  spacing.xxs +
  ZONE_STRIP_HEIGHT +
  spacing.xxs +
  (typography.captionBold.lineHeight ?? 0) +
  spacing.sm;
/**
 * The frame a card's route is fitted inside, in pixels from each edge of the map. The route stays
 * clear of the header and the stats drawn over the map, its end markers stay whole, and the card
 * crops the map by its margin on the left and the right.
 */
export const CARD_FIT_INSET = {
  top: CARD_HEADER_CLEARANCE + ENDPOINT_3D_CASING_RADIUS,
  right: ENDPOINT_3D_CASING_RADIUS + CARD_MARGIN,
  bottom: CARD_STATS_CLEARANCE + ENDPOINT_3D_CASING_RADIUS,
  left: ENDPOINT_3D_CASING_RADIUS + CARD_MARGIN,
};
/** The inset when the header and stats are drawn outside the map, so only the markers need room. */
export const CARD_FIT_INSET_CLEAR = {
  ...CARD_FIT_INSET,
  top: ENDPOINT_3D_CASING_RADIUS,
  bottom: ENDPOINT_3D_CASING_RADIUS,
};
/** The secondary stats row is drawn at its text's height; its touch area reaches the floor by slop, not by height. */
export const SECONDARY_ROW_SLOP = slopToMinTapTarget(typography.captionBold.lineHeight ?? 0);
/**
 * How far above the card's foot the map's compass sits, clear of the stats row
 * and the zone strip drawn over the map.
 */
export const CARD_FOOTER_CLEARANCE = 68;

/** The containers the card and its skeleton both stand in: the spacing outside it and the map box. */
export const cardContainers = StyleSheet.create({
  wrapper: {
    marginHorizontal: CARD_MARGIN,
    marginBottom: CARD_MARGIN,
  },
  /** Covers the card inside its margins; carries the card's id where the system menu hides the card. */
  idMarker: {
    position: 'absolute',
    top: 0,
    bottom: CARD_MARGIN,
    left: CARD_MARGIN,
    right: CARD_MARGIN,
  },
  map: {
    position: 'relative',
    height: CARD_HEIGHT,
  },
});
