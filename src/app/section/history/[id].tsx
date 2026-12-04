import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { SectionHistoryCard, SCREEN_CARD_CONTENT } from '@/features/routes';
import { ScreenScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** A section's history on its own screen, opened from outside a map sheet or by a link. */
function SectionHistoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <ScreenScrollView contentContainerStyle={SCREEN_CARD_CONTENT}>
      <SectionHistoryCard id={id} placement="screen" />
    </ScreenScrollView>
  );
}

export default withScreenBoundary(SectionHistoryScreen, 'Section History');
