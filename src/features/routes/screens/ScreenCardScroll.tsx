/**
 * The scroll of a card on its own screen, under the stack header: a section's history or laps
 * opened from outside a map sheet or by a link. It is `ScreenScrollView`, so iOS lets the system
 * inset the content under a large title, with the screen's padding. A route passes it to its card
 * as the card's `Scroll`, and the sheet's own scroll is `SheetCardScroll`.
 */
import React from 'react';
import { StyleSheet } from 'react-native';

import { ScreenScrollView } from '@/shared/ui';
import { layout, spacing } from '@/theme';
import type { CardScrollProps } from './SheetCardScroll';

export function ScreenCardScroll({ children, scrollRef }: CardScrollProps) {
  return (
    <ScreenScrollView ref={scrollRef} contentContainerStyle={styles.content}>
      {children}
    </ScreenScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: layout.screenPadding, paddingBottom: spacing.xl },
});
