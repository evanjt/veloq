/**
 * The bottom sheet the preview screens lay over a full-bleed map.
 *
 * Collapsed it shows only `summary`, the few lines a decision needs. Dragged or
 * tapped up it also shows `children`, the controls that edit the run. The
 * children stay mounted while collapsed, so a slider keeps its value and its
 * place, and are hidden rather than torn down.
 */

import React, { useEffect, useRef, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { elevatedGround } from '@/shared/ui/elevatedGround';
import { MapSheetToggleHandle } from '@/shared/ui';
import { useInScreenSheet } from '@/shared/ui/InScreenSheet';
import { SheetDragProvider } from '@/shared/ui/SheetDragRegion';
import { colors, darkColors, layout, spacing, stroke } from '@/theme';

/** The share of the window the expanded sheet takes. */
const SHEET_EXPANDED_SHARE = 0.55;

interface PreviewSheetProps {
  /** Always shown: the diff summary, the run state and the decision. */
  summary: React.ReactNode;
  /** Shown while expanded: the controls that edit the run. */
  children: React.ReactNode;
  /** Bottom padding, so the last row clears the tab bar and the home indicator. */
  bottomInset: number;
  /** Opens raised, so a first visit with nothing to decide on shows the controls. */
  initiallyExpanded?: boolean;
  /** Collapses the sheet the first time this turns true, such as when the first result arrives. */
  collapseWhen?: boolean;
  /** The handle's accessibility label; the section preview's by default. */
  handleLabel?: string;
  /** The handle's testID, so a flow can name it; derived from `testID` when absent. */
  handleTestID?: string;
  testID?: string;
}

export function PreviewSheet({
  summary,
  children,
  bottomInset,
  initiallyExpanded = false,
  collapseWhen = false,
  handleLabel,
  handleTestID,
  testID,
}: PreviewSheetProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const collapsed = useRef(collapseWhen);
  useEffect(() => {
    if (!collapseWhen || collapsed.current) return;
    collapsed.current = true;
    setExpanded(false);
  }, [collapseWhen]);

  // The head is the handle and the summary. Lowered the sheet is the head and its padding,
  // raised it adds the body, a fixed height so the slider card inside fills it.
  const [headHeight, setHeadHeight] = useState(0);
  const bodyHeight = windowHeight * SHEET_EXPANDED_SHARE + spacing.sm;
  const lowered = headHeight + bottomInset;
  const sheet = useInScreenSheet({
    measured: headHeight > 0,
    lowered,
    raised: lowered + bodyHeight,
    expanded,
    onExpandedChange: setExpanded,
  });
  const headDrag = sheet.drag(`${testID ?? 'preview-sheet'}-head-drag`);

  const surface = isDark ? darkColors.surface : colors.surface;
  const border = isDark ? darkColors.border : colors.border;

  return (
    <Animated.View
      style={[
        styles.sheet,
        { ...elevatedGround('elevated', isDark, surface), borderColor: border },
        { paddingBottom: bottomInset },
        sheet.style,
      ]}
      testID={testID}
    >
      <View
        testID={testID ? `${testID}-head` : undefined}
        onLayout={(event: LayoutChangeEvent) => setHeadHeight(event.nativeEvent.layout.height)}
      >
        <GestureDetector gesture={headDrag}>
          <View>
            <MapSheetToggleHandle
              expanded={expanded}
              onChange={setExpanded}
              label={handleLabel ?? t('settings.previewSections')}
              testID={handleTestID ?? (testID ? `${testID}-handle` : undefined)}
            />
            <View style={styles.summary}>{summary}</View>
          </View>
        </GestureDetector>
      </View>
      {/* Until the head is measured the body stays out of the layout. Mounted but clipped by the
          sheet's height, so a slider keeps its value while collapsed. */}
      <View
        style={headHeight > 0 || expanded ? [styles.body, { height: bodyHeight }] : styles.hidden}
        accessibilityElementsHidden={!expanded}
        importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
        testID={testID ? `${testID}-body` : undefined}
      >
        <SheetDragProvider value={sheet.drag}>{children}</SheetDragProvider>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: layout.borderRadiusXl,
    borderTopRightRadius: layout.borderRadiusXl,
    borderWidth: stroke.hairline,
    borderBottomWidth: 0,
    paddingHorizontal: spacing.md,
    overflow: 'hidden',
  },
  summary: {
    gap: spacing.sm,
  },
  hidden: {
    display: 'none',
  },
  body: {
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
});
