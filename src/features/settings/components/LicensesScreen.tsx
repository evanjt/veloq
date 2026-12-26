import React, { useState } from 'react';
import { useMotion } from '@/shared/ui/reduceMotion';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { openExternal } from '@/shared/app/openExternal';
import {
  CollapsibleSection,
  IconButton,
  RowGroup,
  ScreenSafeAreaView,
  ScreenScrollView,
  Row,
} from '@/shared/ui';
import { SettingsCard } from './SettingsCard';
import { Icon } from '@/shared/ui/Icon';
import { useTranslation } from 'react-i18next';
import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  ink,
  layout,
  opacity,
  spacing,
  typography,
  stroke,
} from '@/theme';
import { useTheme } from '@/shared/app';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { Txt } from '@/shared/ui/Txt';

import {
  LICENSE_DATA,
  type LicenseEntry,
  type LicenseSection,
  licenseNotice,
} from '../lib/licences';

interface LicenseSectionCardProps {
  section: LicenseSection;
  isDark: boolean;
  testID: string;
}

function LicenseSectionCard({ section, isDark, testID }: LicenseSectionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const { t } = useTranslation();
  const themeColors = isDark ? darkColors : colors;

  return (
    <CollapsibleSection
      testID={testID}
      title={section.titleKey ? t(section.titleKey) : section.title}
      value={String(section.entries.length)}
      expanded={expanded}
      onToggle={setExpanded}
    >
      <View style={styles.sectionContent}>
        {section.description ? (
          <Txt style={[styles.sectionDescription, { color: themeColors.textSecondary }]}>
            {section.description}
          </Txt>
        ) : null}
        {section.entries.map((entry, index) => (
          <LicenseEntryRow
            key={entry.name}
            testID={`license-entry-${index}`}
            entry={entry}
            isDark={isDark}
            isLast={index === section.entries.length - 1}
          />
        ))}
      </View>
    </CollapsibleSection>
  );
}

interface LicenseEntryRowProps {
  entry: LicenseEntry;
  isDark: boolean;
  isLast: boolean;
  testID?: string;
}

function LicenseEntryRow({ entry, isDark, isLast, testID }: LicenseEntryRowProps) {
  const { t } = useTranslation();
  const [showLicense, setShowLicense] = useState(false);
  const panelMotion = useMotion('panel');
  const themeColors = isDark ? darkColors : colors;

  const handlePress = () => {
    if (entry.repository) {
      void openExternal(entry.repository);
    }
  };

  const toggleLicense = () => {
    setShowLicense(!showLicense);
  };

  const notice = licenseNotice(entry);

  const repositoryLink = entry.repository ? (
    <IconButton
      accessibilityRole="link"
      accessibilityLabel={`${t('licenses.openRepository')}: ${entry.name}`}
      onPress={handlePress}
    >
      <Icon name="open-in-new" size={iconSize.md} color={themeColors.textSecondary} />
    </IconButton>
  ) : undefined;

  const summary = (
    <View style={styles.entryInfo}>
      <Txt style={[styles.entryName, { color: themeColors.textPrimary }]}>{entry.name}</Txt>
      <Txt
        style={[styles.entryLicense, { color: isDark ? darkColors.actionLink : colors.actionLink }]}
      >
        {entry.license}
      </Txt>
    </View>
  );

  return (
    <View testID={testID} style={[styles.entryContainer, !isLast && styles.entryBorder(isDark)]}>
      {notice ? (
        <Row
          testID={testID ? `${testID}-row` : undefined}
          onPress={toggleLicense}
          behaviour="act"
          inset="none"
          accessibilityLabel={`${entry.name}: ${entry.license}`}
          accessory={repositoryLink}
        >
          {summary}
        </Row>
      ) : (
        <Row testID={testID ? `${testID}-row` : undefined} inset="none" accessory={repositoryLink}>
          {summary}
        </Row>
      )}
      {entry.description ? (
        <Txt style={[styles.entryDescription, { color: themeColors.textSecondary }]}>
          {entry.description}
        </Txt>
      ) : null}
      {showLicense && notice ? (
        <Animated.View {...panelMotion} style={styles.licenseTextContainer(isDark)}>
          {notice.copyright.map((line) => (
            <Txt key={line} style={[styles.licenseText, { color: themeColors.textPrimary }]}>
              {line}
            </Txt>
          ))}
          <Txt style={[styles.licenseText, { color: themeColors.textSecondary }]}>
            {notice.text}
          </Txt>
        </Animated.View>
      ) : null}
    </View>
  );
}

function LicensesScreenContent() {
  const { t } = useTranslation();
  const { isDark, colors: themeColors } = useTheme();

  return (
    <ScreenSafeAreaView testID="licenses-screen">
      <ScreenScrollView contentContainerStyle={styles.content}>
        {/* Intro text */}
        <View style={styles.introContainer}>
          <Txt style={[styles.introText, { color: themeColors.textSecondary }]}>
            {t('licenses.intro')}
          </Txt>
        </View>

        {/* License sections, one group */}
        <SettingsCard testID="licenses-sections">
          <RowGroup inset="edge">
            {LICENSE_DATA.map((section, index) => (
              <LicenseSectionCard
                key={section.title}
                testID={`license-section-${index}`}
                section={section}
                isDark={isDark}
              />
            ))}
          </RowGroup>
        </SettingsCard>

        {/* Footer */}
        <View style={styles.footer}>
          <Txt style={[styles.footerText, { color: themeColors.textSecondary }]}>
            {t('licenses.footer')}
          </Txt>
        </View>
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = {
  content: {
    paddingBottom: spacing.xl,
  },
  introContainer: {
    paddingHorizontal: layout.screenPadding,
    paddingBottom: spacing.md,
  },
  introText: {
    ...typography.bodySmall,
  },
  sectionContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
  sectionDescription: {
    ...typography.bodySmall,
    marginBottom: spacing.sm,
  },
  entryContainer: {
    paddingVertical: spacing.sm,
  },
  entryBorder: (isDark: boolean) => ({
    borderBottomWidth: stroke.hairline,
    borderBottomColor: isDark ? darkColors.border : colors.border,
  }),
  entryInfo: {
    flex: 1,
  },
  entryName: {
    ...typography.bodyBold,
  },
  entryLicense: {
    ...typography.caption,
    marginTop: spacing.xxs,
  },
  entryDescription: {
    ...typography.caption,
    marginTop: spacing.xs,
  },
  licenseTextContainer: (isDark: boolean) => ({
    marginTop: spacing.sm,
    padding: spacing.sm,
    backgroundColor: colorWithOpacity(ink.black, isDark ? opacity.tint4 : opacity.tint1),
    borderRadius: layout.borderRadiusXs,
  }),
  licenseText: {
    ...typography.caption,
  },
  footer: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.lg,
  },
  footerText: {
    ...typography.caption,
    textAlign: 'center' as const,
  },
};

export const LicensesScreen = withScreenBoundary(LicensesScreenContent, 'Licenses');
