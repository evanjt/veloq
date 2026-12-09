import React, { useCallback, useState } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from 'react-native-paper';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import {
  Card,
  EmptyState,
  ErrorState,
  PressTarget,
  ScreenSafeAreaView,
  useHeroMapHeight,
  useScrollEndInset,
} from '@/shared/ui';
import { Button } from '@/shared/ui/Button';
import { Icon } from '@/shared/ui/Icon';
import { IconButton } from '@/shared/ui/IconButton';
import { chromeMenuIcon } from '@/shared/ui/ChromeIcon';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { Shimmer, SkeletonGroup } from '@/shared/ui/Shimmer';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, layout, spacing, stroke, typography } from '@/theme';
import { formatDateTime } from '@/shared/format/format';
import {
  ActivityStatsCard,
  type ActivitySummary,
  recordingActions,
  RecordingMap,
  shareRecordingFit,
  useRecordingLibrary,
  useVisibleRecording,
} from '@/features/recording';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { goBack } from '@/shared/app/navigation';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { informShareFailed } from '@/shared/ui/shareFailure';
import { FullWindowModal } from '@/shared/ui/FullWindowModal';
import { MapControlButton } from '@/features/maps';

/** The stats card's usual rows: moving time, distance, climb, and the averages when recorded. */
const PLACEHOLDER_STAT_ROWS = 5;

/** The recording's own actions, in the header's overflow menu: Share FIT file, then Delete. */
function RecordingOverflowMenu({
  canShare,
  onShare,
  onDelete,
  tint,
}: {
  canShare: boolean;
  onShare: () => void;
  onDelete: () => void;
  tint: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const entries: MenuPopupAction[] = [];
  if (canShare) {
    entries.push({
      key: 'share',
      label: t('recording.library.share', 'Share FIT file'),
      ...chromeMenuIcon('share'),
      onPress: onShare,
    });
  }
  entries.push({
    key: 'delete',
    label: t('recording.library.delete', 'Delete'),
    ...chromeMenuIcon('delete'),
    onPress: onDelete,
    destructive: true,
  });

  return (
    <MenuPopup
      title={t('activity.moreActions')}
      entries={entries}
      visible={open}
      onDismiss={() => setOpen(false)}
    >
      <IconButton
        testID="recording-overflow-menu"
        accessibilityLabel={t('activity.moreActions')}
        onPress={() => setOpen(true)}
      >
        <Icon name="dots-vertical" size={iconSize.md} color={tint} />
      </IconButton>
    </MenuPopup>
  );
}

function RecordingDetailScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const scrollEndInset = useScrollEndInset({ insetTaken: true });
  const { id } = useLocalSearchParams<{ id: string }>();
  const { uploadNow, remove, uploadingId } = useRecordingLibrary();
  // A source with nowhere to send a ride offers no upload for it.
  const sourceUploads = useAuthStore(
    (s) =>
      sourceFor({ authMethod: s.authMethod, isDemoMode: s.isDemoMode, athleteId: s.athleteId })?.can
        .uploads !== false
  );
  const mapHeight = useHeroMapHeight();
  const insets = useSafeAreaInsets();
  const [mapOpen, setMapOpen] = useState(false);
  const closeMap = useCallback(() => setMapOpen(false), []);
  const {
    entry,
    coordinates,
    fitAvailable,
    setFitAvailable,
    isLoading,
    error: loadError,
    reload: load,
  } = useVisibleRecording(id);

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const errorText = isDark ? darkColors.errorText : colors.errorText;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const border = isDark ? darkColors.border : colors.border;

  const handleUpload = useCallback(async () => {
    if (!entry) return;
    await uploadNow(entry.id);
    await load();
  }, [entry, uploadNow, load]);

  const handleShare = useCallback(async () => {
    if (!entry || !recordingActions(entry, uploadingId).canShare) return;
    try {
      setFitAvailable(await shareRecordingFit(entry));
    } catch (error) {
      informShareFailed(error, t);
    }
  }, [entry, uploadingId, setFitAvailable, t]);

  const handleDelete = useCallback(() => {
    if (!entry) return;
    confirmAction({
      title: t('recording.library.deleteConfirmTitle', 'Delete recording?'),
      message: t('recording.library.deleteConfirmMessage', {
        sport: t(`activityTypes.${entry.activityType}`, entry.activityType),
        startTime: formatDateTime(entry.startTime),
        defaultValue:
          'This permanently removes the {{sport}} recording from {{startTime}} from this device.',
      }),
      confirmLabel: t('recording.library.delete', 'Delete'),
      cancelLabel: t('common.cancel', 'Cancel'),
      destructive: true,
      onConfirm: async () => {
        try {
          await remove(entry.id);
        } catch {
          inform({
            title: t('recording.library.deleteFailedTitle'),
            message: t('recording.library.deleteFailed'),
          });
          return;
        }
        goBack();
      },
    });
  }, [entry, remove, t]);

  if (isLoading) {
    return (
      <ScreenSafeAreaView>
        <SkeletonGroup testID="recording-detail-skeleton" style={styles.statsFrame}>
          <Card variant="flat" padding="none">
            <View style={styles.statsBody}>
              {Array.from({ length: PLACEHOLDER_STAT_ROWS }, (_, row) => (
                <View key={row} style={styles.statRow}>
                  <Shimmer
                    width="35%"
                    height={typography.bodySmall.lineHeight}
                    borderRadius={layout.borderRadiusXs}
                  />
                  <Shimmer
                    width="30%"
                    height={typography.bodyBold.lineHeight}
                    borderRadius={layout.borderRadiusXs}
                  />
                </View>
              ))}
            </View>
          </Card>
        </SkeletonGroup>
      </ScreenSafeAreaView>
    );
  }

  if (loadError != null) {
    return (
      <ScreenSafeAreaView style={styles.center}>
        <ErrorState
          error={loadError}
          fallbackKey="engine.failure.database"
          onRetry={() => void load()}
          testID="recording-detail-read-failure"
        />
      </ScreenSafeAreaView>
    );
  }

  if (!entry) {
    return (
      <ScreenSafeAreaView style={styles.center}>
        <EmptyState
          testID="recording-detail-not-found"
          icon="record-circle-outline"
          title={t('recording.library.notFound', 'Recording not found')}
          actionLabel={t('common.back')}
          onAction={goBack}
        />
      </ScreenSafeAreaView>
    );
  }

  const { isUploading, canUpload, canShare } = recordingActions(
    entry,
    uploadingId,
    fitAvailable,
    sourceUploads
  );

  // The saved row keeps neither the elapsed time nor the average power. Elapsed is set to the
  // moving time, so no pause is shown, and power is null, so no power row is drawn.
  const summary: ActivitySummary = {
    duration: entry.durationSeconds,
    elapsed: entry.durationSeconds,
    distance: entry.distanceMeters,
    avgSpeed: entry.durationSeconds > 0 ? entry.distanceMeters / entry.durationSeconds : 0,
    elevationGain: entry.elevationGain ?? 0,
    avgHeartrate: entry.avgHeartrate ?? null,
    avgPower: null,
    hasGps: coordinates.length >= 2,
  };

  return (
    <ScreenSafeAreaView>
      <Stack.Screen
        options={{
          headerRight: () => (
            <RecordingOverflowMenu
              canShare={canShare}
              onShare={() => void handleShare()}
              onDelete={handleDelete}
              tint={textPrimary}
            />
          ),
        }}
      />
      <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl + scrollEndInset }}>
        {coordinates.length >= 2 && (
          <View style={[styles.mapContainer, { height: mapHeight, borderColor: border }]}>
            {/* press-area: a map preview that opens fullscreen */}
            <PressTarget
              testID="recording-map-preview"
              style={[styles.mapPress, { height: mapHeight }]}
              onPress={() => setMapOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={t('maps.openFullscreen', 'Open full screen')}
            >
              <View style={styles.mapPress} pointerEvents="none">
                <RecordingMap
                  coordinates={coordinates}
                  currentLocation={null}
                  fitBounds
                  interactive={false}
                />
              </View>
            </PressTarget>
          </View>
        )}
        {coordinates.length >= 2 && (
          <FullWindowModal
            visible={mapOpen}
            animationType="fade"
            statusBarTranslucent
            onRequestClose={closeMap}
          >
            <View testID="recording-full-map" style={styles.fullMap}>
              <RecordingMap coordinates={coordinates} currentLocation={null} fitBounds />
              <MapControlButton
                testID="recording-full-map-close"
                style={[styles.fullMapClose, { top: insets.top + spacing.sm }]}
                onPress={closeMap}
                accessibilityLabel={t('maps.closeMap', 'Close map')}
              >
                <MapControlButton.Glyph name="close" />
              </MapControlButton>
            </View>
          </FullWindowModal>
        )}

        <View style={styles.statsFrame}>
          <ActivityStatsCard summary={summary} activityType={entry.activityType} />
          <Text testID="recording-detail-date" style={[styles.dateLine, { color: textSecondary }]}>
            {formatDateTime(entry.startTime)}
          </Text>
          {entry.uploadStatus !== 'uploaded' ? (
            <View style={styles.statRow}>
              <Text style={[styles.statLabel, { color: textSecondary }]}>
                {t('recording.library.statusLabel', 'Status')}
              </Text>
              <Text style={[styles.statValue, { color: textPrimary }]}>
                {t(`recording.library.status.${entry.uploadStatus}`)}
              </Text>
            </View>
          ) : null}
          {entry.lastError ? (
            <Text style={[styles.errorText, { color: errorText }]} numberOfLines={3}>
              {entry.lastError}
            </Text>
          ) : null}
        </View>

        {canUpload || isUploading ? (
          <View style={styles.actions}>
            <Button
              testID="recording-upload-button"
              label={t('recording.library.uploadNow', 'Upload now')}
              onPress={handleUpload}
              loading={isUploading}
              icon="cloud-upload-outline"
            />
          </View>
        ) : null}
      </ScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  mapPress: {
    flex: 1,
  },
  fullMap: {
    flex: 1,
  },
  fullMapClose: {
    position: 'absolute',
    left: spacing.md,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapContainer: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
    borderRadius: layout.borderRadius,
    borderWidth: stroke.hairline,
    overflow: 'hidden',
  },
  statsFrame: {
    marginHorizontal: spacing.md,
  },
  statsBody: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  statRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.xsPlus,
  },
  statLabel: {
    ...typography.bodySmall,
  },
  statValue: {
    ...typography.bodyBold,
  },
  dateLine: {
    ...typography.bodySmall,
    textAlign: 'center',
    paddingVertical: spacing.xsPlus,
  },
  errorText: {
    ...typography.caption,
    paddingVertical: spacing.xs,
  },
  actions: {
    marginTop: spacing.lg,
    marginHorizontal: spacing.md,
    gap: spacing.sm,
  },
});

export default withScreenBoundary(RecordingDetailScreenContent, 'RecordingDetail');
