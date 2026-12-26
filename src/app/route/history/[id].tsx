import React, { useRef } from 'react';
import { type ScrollViewInstance } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { RouteHistoryCard, SCREEN_CARD_CONTENT } from '@/features/routes';
import { ScreenScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** A route's history on its own screen, opened from outside a map sheet or by a link. */
function RouteHistoryScreen() {
  const { id, event } = useLocalSearchParams<{ id: string; event?: string }>();
  const scrollRef = useRef<ScrollViewInstance>(null);
  return (
    <ScreenScrollView ref={scrollRef} contentContainerStyle={SCREEN_CARD_CONTENT}>
      <RouteHistoryCard id={id} placement="screen" event={event} scrollRef={scrollRef} />
    </ScreenScrollView>
  );
}

export default withScreenBoundary(RouteHistoryScreen, 'Route History');
