import React, { useRef } from 'react';
import { type ScrollViewInstance } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { SectionLapsCard, SCREEN_CARD_CONTENT } from '@/features/routes';
import { ScreenScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** A section's laps on its own screen, opened from outside a map sheet or by a link. */
function SectionLapsScreen() {
  const { id, range, sport, activityId } = useLocalSearchParams<{
    id: string;
    range?: string;
    sport?: string;
    activityId?: string;
  }>();
  const scrollRef = useRef<ScrollViewInstance>(null);
  return (
    <ScreenScrollView ref={scrollRef} contentContainerStyle={SCREEN_CARD_CONTENT}>
      <SectionLapsCard
        id={id}
        range={range}
        sport={sport}
        activityId={activityId}
        placement="screen"
        scrollRef={scrollRef}
      />
    </ScreenScrollView>
  );
}

export default withScreenBoundary(SectionLapsScreen, 'Section Laps');
