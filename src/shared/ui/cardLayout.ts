import { StyleSheet } from 'react-native';

import { spacing } from '@/theme';

/** Geometry of the feed's activity card, read by the card and by its skeleton. */
export const CARD_HEIGHT = 240;
export const CARD_MARGIN = spacing.smPlus;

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
