/**
 * Where a card sits decides whether it titles itself. In a map sheet there is no native header,
 * so the card names itself. On a route the stack header names it, and the card leaves its title
 * off, so the title is never drawn twice. The route's screen holds the scroll and its padding.
 */
import type { ViewStyle } from 'react-native';

import { layout, spacing } from '@/theme';

export type CardPlacement = 'sheet' | 'screen';

/** The padding of a route screen that holds a card, shared by every route that does. */
export const SCREEN_CARD_CONTENT: ViewStyle = {
  padding: layout.screenPadding,
  paddingBottom: spacing.xl,
};
