import React, { useEffect } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useMetricSystem, useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { formatDistance } from '@/shared/format/format';
import { Row, SheetHeader, sheetScrollProps } from '@/shared/ui';
import {
  colors,
  darkColors,
  mapPalette,
  sectionPaletteIndex,
  spacing,
  stroke,
  typography,
} from '@/theme';
import { useChooserEmphasis } from '@/features/maps';
import { NameText } from '@/shared/ui/NameText';

/**
 * The chooser for a map tap where several sections overlap, a sheet route opened with
 * `openSheet` and answered with the chosen section's id.
 */

function SectionChooserSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { input, resolve } = useSheetRequest<'sheets/section-chooser'>();

  const showEmphasis = useChooserEmphasis((state) => state.show);
  const pressEmphasis = useChooserEmphasis((state) => state.press);
  const clearEmphasis = useChooserEmphasis((state) => state.clear);
  const sections = input?.sections;
  const tap = input?.tap;
  useEffect(() => {
    if (sections && tap)
      showEmphasis(
        sections.map((section) => section.id),
        tap
      );
    return clearEmphasis;
  }, [sections, tap, showEmphasis, clearEmphasis]);
  const swatches = mapPalette(isDark ? 'dark' : 'light').layer.sections;

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <View style={styles.sheet} testID="section-chooser">
      <SheetHeader
        title={t('maps.chooseSection')}
        onCancel={() => goBack()}
        cancelTestID="section-chooser-cancel"
      />
      <ScrollView {...sheetScrollProps}>
        {(input?.sections ?? []).map((section) => {
          const distance = formatDistance(section.distanceMeters, isMetric);
          return (
            <View
              key={section.id}
              onTouchStart={() => pressEmphasis(section.id)}
              onTouchEnd={() => pressEmphasis(null)}
              onTouchCancel={() => pressEmphasis(null)}
            >
              <Row
                testID={`section-choice-${section.id}`}
                behaviour="act"
                onPress={() => resolve(section.id)}
                accessibilityLabel={`${section.name}, ${distance}`}
              >
                <View
                  testID={`section-choice-swatch-${section.id}`}
                  style={[
                    styles.swatch,
                    { borderColor: swatches[sectionPaletteIndex(section.id)] },
                  ]}
                />
                <View style={styles.details}>
                  <NameText style={[styles.name, { color: textPrimary }]}>{section.name}</NameText>
                  <Text style={[styles.distance, { color: textSecondary }]}>{distance}</Text>
                </View>
              </Row>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

export default withScreenBoundary(SectionChooserSheetContent, 'Section chooser');

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    paddingBottom: spacing.md,
  },
  swatch: {
    width: spacing.lg,
    borderTopWidth: stroke.three,
    borderStyle: 'dashed',
    marginRight: spacing.sm,
  },
  details: { flex: 1 },
  name: { ...typography.body },
  distance: { ...typography.caption },
});
