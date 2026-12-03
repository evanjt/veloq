import React from 'react';
import { StyleSheet } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { SectionLapsCard, type CardScrollProps } from '@/features/routes';
import { ScreenScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, spacing } from '@/theme';

/** A section's laps on its own screen, opened from outside a map sheet or by a link. */
function SectionLapsScreen() {
  const { id, range, sport, activityId } = useLocalSearchParams<{
    id: string;
    range?: string;
    sport?: string;
    activityId?: string;
  }>();
  return (
    <SectionLapsCard
      id={id}
      range={range}
      sport={sport}
      activityId={activityId}
      Scroll={ScreenScroll}
    />
  );
}

/** The screen's own scroll under its stack header, on the page's ground. */
function ScreenScroll({ children, scrollRef }: CardScrollProps) {
  return (
    <ScreenScrollView ref={scrollRef} contentContainerStyle={styles.content}>
      {children}
    </ScreenScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: layout.screenPadding, paddingBottom: spacing.xl },
});

export default withScreenBoundary(SectionLapsScreen, 'Section Laps');
