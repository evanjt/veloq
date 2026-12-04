import React from 'react';
import { StyleSheet } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { ActivityZonesCard } from '@/features/activity';
import type { CardScrollProps } from '@/features/routes';
import { ScreenScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, spacing } from '@/theme';

/** An activity's zones on their own screen, opened from outside a map sheet or by a link. */
function ActivityZonesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ActivityZonesCard id={id} Scroll={ScreenScroll} />;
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

export default withScreenBoundary(ActivityZonesScreen, 'Activity Zones');
