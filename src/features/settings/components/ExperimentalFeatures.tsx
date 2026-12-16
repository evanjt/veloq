import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { Badge, ExpandableText, NavRow, RowDivider, SwitchRow } from '@/shared/ui';
import { Text } from 'react-native-paper';
import { colors, darkColors, layout, spacing, typography } from '@/theme';

import { EXPERIMENTAL_FEATURES, featureRoute } from '../lib/experimentalFeatures';
import { useExperimentalExamples } from '../hooks/useExperimentalExamples';
import { useDebugStore } from '../stores/DebugStore';
import { SettingsCard } from './SettingsCard';

/**
 * A note above the feature card that the features are unfinished previews, then one switch and
 * one link per experimental feature, each with a blurb on what it does.
 */
export function ExperimentalFeatures() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const features = useDebugStore((s) => s.experimentalFeatures);
  const setFeature = useDebugStore((s) => s.setExperimentalFeature);
  const { data: examples, isPending } = useExperimentalExamples();

  const noteColour = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <>
      <Text
        testID="experimental-preview-note"
        style={[typography.bodySmall, styles.note, { color: noteColour }]}
      >
        {t('experimental.previewNote')}
      </Text>
      <SettingsCard>
        {EXPERIMENTAL_FEATURES.map((feature, index) => {
          const route = featureRoute(feature, examples ?? undefined);
          return (
            <React.Fragment key={feature.key}>
              {index > 0 ? <RowDivider /> : null}
              <SwitchRow
                title={t(feature.titleKey)}
                value={features[feature.key] === true}
                onValueChange={(on) => void setFeature(feature.key, on)}
                testID={`experimental-switch-${feature.key}`}
                accessory={
                  feature.beta ? (
                    <Badge tone="neutral" size="sm" text={t('experimental.beta')} isDark={isDark} />
                  ) : undefined
                }
              />
              <View style={styles.blurb}>
                <ExpandableText
                  testID={`experimental-blurb-${feature.key}`}
                  text={t(feature.blurbKey)}
                />
                {route || isPending ? null : (
                  <Text
                    testID={`experimental-no-example-${feature.key}`}
                    style={[typography.bodySmall, styles.caption, { color: noteColour }]}
                  >
                    {t('experimental.noExample')}
                  </Text>
                )}
              </View>
              {route ? (
                <NavRow
                  testID={`experimental-link-${feature.key}`}
                  title={t('experimental.open')}
                  accessibilityLabel={`${t('experimental.open')}: ${t(feature.titleKey)}`}
                  onPress={() => navigateTo(route)}
                />
              ) : null}
            </React.Fragment>
          );
        })}
      </SettingsCard>
    </>
  );
}

const styles = StyleSheet.create({
  note: {
    marginHorizontal: layout.screenPadding,
    marginBottom: spacing.md,
  },
  // The switch row pads its label by the spacing md, so the passage sits under the title.
  blurb: {
    paddingLeft: spacing.md,
    paddingRight: spacing.md,
    paddingBottom: spacing.sm,
  },
  caption: {
    marginTop: spacing.xs,
  },
});
