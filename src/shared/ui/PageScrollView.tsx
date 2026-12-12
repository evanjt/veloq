/**
 * A vertical scroll view for one page of a tab pager. It reads `usePagerPageScrollProps` itself,
 * under the pager's page provider, so it scrolls nested only while its page is on show. A
 * component that renders the pager reads above that provider, where every page is on show.
 */
import React from 'react';
import { ScrollView, type ScrollViewProps } from 'react-native';

import { useHeroScrollProps } from './heroScroll';
import { usePagerPageScrollProps } from './pagerPageScroll';

export function PageScrollView(props: ScrollViewProps) {
  const pageScroll = usePagerPageScrollProps();
  const heroScroll = useHeroScrollProps();
  return <ScrollView {...props} {...pageScroll} {...heroScroll} />;
}
