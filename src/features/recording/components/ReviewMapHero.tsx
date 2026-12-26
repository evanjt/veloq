import React, { useCallback, useState } from 'react';
import { View, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '@/theme';
import { Button } from '@/shared/ui';
import { RecordingMap } from '@/features/recording/components/RecordingMap';
import { TrimSlider } from '@/features/recording/components/TrimSlider';

interface ReviewMapHeroProps {
  coordinates: [number, number][];
  mapHeight: number;
  topInset: number;
  /** The header bar's bottom edge from the screen's top; it takes every touch on it. */
  headerBottom: number;
  canTrim: boolean;
  /** A draft that already holds a trim opens the panel, so a shortened ride is never hidden. */
  trimInDraft: boolean;
  trimStart: number;
  trimEnd: number;
  /**
   * The trim the map draws. Re-slicing both halves of the track and shipping
   * them to the WebView is too much for a gesture frame, so the map follows
   * the released handle while the slider and the summary follow the finger.
   */
  mapTrimStart: number;
  mapTrimEnd: number;
  movingSecondsAt: (index: number) => number;
  totalPoints: number;
  onTrimChange: (startIdx: number, endIdx: number) => void;
  onTrimCommit: (startIdx: number, endIdx: number) => void;
}

function ReviewMapHeroInner({
  coordinates,
  mapHeight,
  topInset,
  headerBottom,
  canTrim,
  trimInDraft,
  trimStart,
  trimEnd,
  mapTrimStart,
  mapTrimEnd,
  movingSecondsAt,
  totalPoints,
  onTrimChange,
  onTrimCommit,
}: ReviewMapHeroProps) {
  const { t } = useTranslation();
  // The whole route shows until the athlete asks for the trim panel, or a draft already has one.
  const [trimOpen, setTrimOpen] = useState(trimInDraft);
  const openTrim = useCallback(() => setTrimOpen(true), []);
  const showTrim = canTrim && trimOpen;

  // The slider spans the map's foot, so the map's credit sits above it.
  const [trimHeight, setTrimHeight] = useState(0);
  const handleTrimLayout = useCallback(
    (event: LayoutChangeEvent) => setTrimHeight(event.nativeEvent.layout.height),
    []
  );

  return (
    <View style={[styles.mapContainer, { height: mapHeight, paddingTop: topInset }]}>
      <RecordingMap
        coordinates={coordinates}
        currentLocation={null}
        fitBounds
        trimStart={showTrim ? mapTrimStart : undefined}
        trimEnd={showTrim ? mapTrimEnd : undefined}
        coveredBottom={showTrim ? trimHeight : 0}
        style={styles.map}
      />

      {canTrim && !trimOpen ? (
        <Button
          testID="review-trim-open"
          variant="secondary"
          size="sm"
          label={t('recording.trim', 'Trim')}
          onPress={openTrim}
          style={[styles.trimButton, { top: headerBottom + spacing.sm }]}
        />
      ) : null}

      {/* Trim slider overlaid at bottom of map */}
      {showTrim ? (
        <View testID="review-trim" style={styles.trimOverlay} onLayout={handleTrimLayout}>
          <TrimSlider
            movingSecondsAt={movingSecondsAt}
            totalPoints={totalPoints}
            startIdx={trimStart}
            endIdx={trimEnd}
            onTrimChange={onTrimChange}
            onTrimCommit={onTrimCommit}
          />
        </View>
      ) : null}
    </View>
  );
}

export const ReviewMapHero = React.memo(ReviewMapHeroInner);

const styles = StyleSheet.create({
  mapContainer: {
    position: 'relative',
  },
  map: {
    flex: 1,
  },
  // Below the header bar, which takes the touch on Android even where it is clear.
  trimButton: {
    position: 'absolute',
    right: spacing.md,
  },
  trimOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
});
