import React, { useRef } from 'react';
import { type ScrollViewInstance } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { SectionHistoryCard, SCREEN_CARD_CONTENT } from '@/features/routes';
import { ScreenScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** A section's history on its own screen, opened from outside a map sheet or by a link. */
function SectionHistoryScreen() {
  const { id, event } = useLocalSearchParams<{ id: string; event?: string }>();
  const scrollRef = useRef<ScrollViewInstance>(null);
  return (
    <ScreenScrollView ref={scrollRef} contentContainerStyle={SCREEN_CARD_CONTENT}>
      <SectionHistoryCard id={id} placement="screen" event={event} scrollRef={scrollRef} />
    </ScreenScrollView>
  );
}

export default withScreenBoundary(SectionHistoryScreen, 'Section History');
