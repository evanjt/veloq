/**
 * The names a user gave to sections. A name is keyed to ground, not to a
 * section id, so it survives a re-cut and goes dormant when nothing visible
 * covers that ground. This screen is the only place a name can be seen as a
 * name, and the only place one can be taken back.
 */

import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { useTranslation } from 'react-i18next';
import {
  Card,
  EmptyState,
  IconButton,
  ScreenSafeAreaView,
  ScreenScrollView,
  PressTarget,
  TrackPreview,
  normaliseTrackPoints,
} from '@/shared/ui';
import { ROW_PREVIEW_HEIGHT, ROW_PREVIEW_WIDTH } from '@/shared/ui/trackRowLayout';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';
import { useTheme } from '@/shared/app';
import { EngineReadPlaceholder } from '@/shared/app/EngineUnavailableState';
import {
  useNamedCorridors,
  type NamedCorridor,
  useSectionDisplayNames,
  ledgerDate,
} from '@/features/routes';
import { formatFullDate } from '@/shared/format/format';
import { formatPercent } from '@/shared/format';
import { colors, darkColors, iconSize, layout, spacing } from '@/theme';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { navigateTo } from '@/shared/app/navigation';
import { confirmAction } from '@/shared/ui/dialog';
import { shortCoordsFromNative } from '@/shared/ffi/shortPoints';

function FootprintPreview({
  footprint,
  isDark,
}: {
  footprint: NamedCorridor['footprint'];
  isDark: boolean;
}) {
  const points = useMemo(() => normaliseTrackPoints(shortCoordsFromNative(footprint)), [footprint]);
  return (
    <TrackPreview
      points={points}
      isDark={isDark}
      width={ROW_PREVIEW_WIDTH}
      height={ROW_PREVIEW_HEIGHT}
    />
  );
}

function NamedCorridorsScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { corridors, state, remove } = useNamedCorridors();

  const sectionNames = useSectionDisplayNames();

  const onSection = (corridor: NamedCorridor) =>
    t('namedCorridors.onSection', {
      name: sectionNames[corridor.sectionId ?? ''] ?? corridor.sectionId,
      percent: formatPercent(corridor.coverage * 100, 0),
    });

  const confirmRemove = (corridor: NamedCorridor) => {
    confirmAction({
      title: t('namedCorridors.deleteTitle'),
      message: t('namedCorridors.deleteConfirm', { name: corridor.name }),
      confirmLabel: t('namedCorridors.delete'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => remove(corridor.intentId),
    });
  };

  return (
    <ScreenSafeAreaView>
      <ScreenScrollView
        contentContainerStyle={[styles.content, { paddingBottom: layout.screenPadding }]}
        testID="named-corridors-list"
      >
        {state !== 'ready' ? (
          <EngineReadPlaceholder state={state} />
        ) : corridors.length === 0 ? (
          <EmptyState
            testID="named-corridors-empty"
            icon="map-marker-path"
            title={t('namedCorridors.empty')}
            description={t('namedCorridors.emptyHint')}
          />
        ) : (
          corridors.map((corridor) => {
            const details = (
              <>
                <Txt>{corridor.name}</Txt>
                <Txt role="caption" tone="secondary">
                  {t('namedCorridors.created', {
                    date: formatFullDate(ledgerDate(corridor.createdAt)),
                  })}
                </Txt>
                {corridor.dormant ? (
                  <Txt
                    testID={`named-corridor-${corridor.intentId}-dormant`}
                    role="caption"
                    tone="secondary"
                  >
                    {t('namedCorridors.dormant')}
                  </Txt>
                ) : (
                  <Txt role="bodySmall" tone="accent">
                    {onSection(corridor)}
                  </Txt>
                )}
                {!corridor.dormant && !corridor.primary && (
                  <Txt
                    testID={`named-corridor-${corridor.intentId}-secondary`}
                    role="caption"
                    tone="secondary"
                  >
                    {t('namedCorridors.secondary')}
                  </Txt>
                )}
              </>
            );
            return (
              <Card
                key={corridor.intentId}
                variant="flat"
                testID={`named-corridor-${corridor.intentId}`}
              >
                <Stack row gap="sm">
                  <FootprintPreview footprint={corridor.footprint} isDark={isDark} />
                  {corridor.dormant ? (
                    <View style={styles.body}>{details}</View>
                  ) : (
                    // The text beside the footprint opens the section, named by the
                    // link line, so the target is the block and not one line of it.
                    // press-area: a block of text beside a footprint that opens the section
                    <PressTarget
                      testID={`named-corridor-${corridor.intentId}-open`}
                      onPress={() => navigateTo(`/section/${corridor.sectionId}`)}
                      style={styles.body}
                      accessibilityRole="link"
                      accessibilityLabel={onSection(corridor)}
                    >
                      {details}
                    </PressTarget>
                  )}
                  <IconButton
                    testID={`named-corridor-${corridor.intentId}-delete`}
                    onPress={() => confirmRemove(corridor)}
                    accessibilityLabel={t('namedCorridors.delete')}
                  >
                    <ChromeIcon
                      name="delete"
                      size={iconSize.md}
                      color={isDark ? darkColors.errorText : colors.errorText}
                    />
                  </IconButton>
                </Stack>
              </Card>
            );
          })
        )}
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  content: { padding: layout.screenPadding, gap: spacing.sm },
  body: { flex: 1, gap: spacing.xs, minHeight: layout.minTapTarget },
});

export default withScreenBoundary(NamedCorridorsScreenContent, 'Named Corridors');
