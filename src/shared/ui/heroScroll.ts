/**
 * The scroll offset of the tab page on show, handed to the writer a hero above the pager provides, for a hero above the pager that collapses with it.
 * A page writes its vertical offset only while it is on show, so a page left scrolled beside the
 * one on show does not hold the hero shut.
 */
import { createContext, useCallback, useContext } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

import { PagerPageContext } from './pagerPageScroll';

export const HeroScrollContext = createContext<((offset: number) => void) | null>(null);

/** Scroll props for a page's vertical scroller: none outside a hero's collapse. */
export function useHeroScrollProps(): {
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  scrollEventThrottle?: number;
} {
  const writeOffset = useContext(HeroScrollContext);
  const onShow = useContext(PagerPageContext);
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (writeOffset && onShow !== false) writeOffset(event.nativeEvent.contentOffset.y);
    },
    [writeOffset, onShow]
  );
  return writeOffset ? { onScroll, scrollEventThrottle: 16 } : {};
}
