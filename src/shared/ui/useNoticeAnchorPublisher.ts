/**
 * Publishes a jobs mark's box as the place status notices come from, while its
 * screen is in front: measured in the window as it lays out, as its screen
 * takes focus and as its screen's transition ends, and cleared as the screen
 * loses focus or the mark unmounts.
 */

import { use, useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import type { ViewInstance } from 'react-native';
import { NavigationContext } from 'expo-router/react-navigation';

import { useNoticeAnchor } from '@/shared/app/noticeAnchor';

/**
 * Whether the screen holding the mark is in front. A mark drawn outside any
 * navigator, as in the component gallery, is in front.
 */
function useScreenInFront(): boolean {
  const navigation = use(NavigationContext);
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!navigation) return () => undefined;
      const offFocus = navigation.addListener('focus', onChange);
      const offBlur = navigation.addListener('blur', onChange);
      return () => {
        offFocus();
        offBlur();
      };
    },
    [navigation]
  );
  return useSyncExternalStore(subscribe, () => navigation?.isFocused() ?? true);
}

export function useNoticeAnchorPublisher() {
  const owner = useId();
  const focused = useScreenInFront();
  const [node, setNode] = useState<ViewInstance | null>(null);
  // Bumped on each layout, so the mark is measured again where it now sits.
  const [layouts, setLayouts] = useState(0);
  const onLayout = useCallback(() => setLayouts((count) => count + 1), []);
  const navigation = use(NavigationContext);

  // An entrance transform moves the mark with no layout, so the box measured
  // before it ends is stale: measure again when the screen's transition ends.
  useEffect(() => {
    if (!navigation || !focused) return undefined;
    return navigation.addListener('transitionEnd' as never, onLayout);
  }, [navigation, focused, onLayout]);

  useEffect(() => {
    if (!focused) return undefined;
    return () => useNoticeAnchor.getState().clear(owner);
  }, [focused, owner]);

  useEffect(() => {
    if (!focused || node === null) return undefined;
    // A measurement answers after a frame, so one that lands after the blur is dropped.
    let live = true;
    node.measureInWindow((x, y, width, height) => {
      if (!live || width <= 0 || height <= 0) return;
      useNoticeAnchor.getState().publish(owner, { x, y, width, height });
    });
    return () => {
      live = false;
    };
  }, [focused, node, owner, layouts]);

  return { attach: setNode, onLayout };
}
