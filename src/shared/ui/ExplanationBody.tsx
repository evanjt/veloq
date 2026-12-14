import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { openExternal } from '@/shared/app/openExternal';
import { colors, darkColors, layout, opacity, spacing, typography, stroke } from '@/theme';
import type { Explanation } from './explanation';
import { TextLink } from './TextLink';

interface ExplanationBodyProps {
  explanation: Explanation;
}

/** The rows and the reading links of an explanation, unboxed. */
export function ExplanationBody({ explanation }: ExplanationBodyProps) {
  const { isDark } = useTheme();
  const { rows, links } = explanation;
  return (
    <View>
      {rows.map((row) => (
        <View key={row.key} testID={`explanation-row-${row.key}`} style={styles.row}>
          {row.dotColor ? <View style={[styles.dot, { backgroundColor: row.dotColor }]} /> : null}
          <Text style={[styles.text, isDark && styles.textDark]}>
            {row.label ? (
              <>
                <Text style={[styles.highlight, isDark && styles.highlightDark]}>
                  {row.label}
                </Text>{' '}
              </>
            ) : null}
            {row.text}
          </Text>
        </View>
      ))}

      {links ? (
        <View style={[styles.links, isDark && styles.linksDark]}>
          <Text style={[styles.linksHeading, isDark && styles.linksHeadingDark]}>
            {links.heading}
          </Text>
          {links.items.map((link) => (
            <TextLink
              key={link.key}
              label={link.label}
              icon="open-in-new"
              iconPosition="trailing"
              style={styles.link}
              onPress={() => {
                void openExternal(link.url);
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    marginBottom: spacing.sm,
  },
  dot: {
    width: spacing.sm,
    height: spacing.sm,
    borderRadius: layout.borderRadiusXs,
    marginTop: spacing.xs,
    marginRight: spacing.xs,
  },
  text: {
    flex: 1,
    ...typography.caption,
    color: colors.textSecondary,
  },
  textDark: {
    color: darkColors.textSecondary,
  },
  highlight: {
    ...typography.captionBold,
  },
  highlightDark: {
    color: darkColors.textPrimary,
  },
  links: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: stroke.one,
    borderTopColor: opacity.overlay.light,
  },
  linksDark: {
    borderTopColor: opacity.overlayDark.medium,
  },
  linksHeading: {
    ...typography.sectionHeader,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  linksHeadingDark: {
    color: darkColors.textSecondary,
  },
  link: {
    alignSelf: 'flex-start',
    marginTop: spacing.sm,
  },
});
