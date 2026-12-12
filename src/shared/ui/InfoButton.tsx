import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { openExplainer } from '@/shared/app/explainer';
import { colors, darkColors, iconSize, MIN_TAP_TARGET } from '@/theme';

import type { Explanation } from './explanation';
import { Icon } from './Icon';
import { IconButton } from './IconButton';

interface InfoButtonBase {
  testID: string;
  /** What the explanation is about, shown as the sheet's title. */
  title: string;
}

type InfoButtonProps = InfoButtonBase &
  (
    | {
        /** The explanation. It is not drawn on the screen until the button is pressed. */
        message: string;
        explanation?: undefined;
      }
    | {
        /** A structured explanation: rows with dot keys, and reading links. */
        explanation: Explanation;
        message?: undefined;
      }
  );

/**
 * A small info glyph that holds a screen's explanation behind a press. It keeps a fixed square
 * in a header, so it never shrinks or crowds the title beside it.
 */
export function InfoButton({ testID, title, message, explanation }: InfoButtonProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  return (
    <IconButton
      testID={testID}
      accessibilityLabel={t('common.aboutTopic', { title })}
      style={styles.fixed}
      onPress={() =>
        openExplainer(explanation ? { title, explanation } : { title, body: message ?? '' })
      }
    >
      <Icon
        name="information-outline"
        size={iconSize.md}
        color={isDark ? darkColors.textSecondary : colors.textSecondary}
      />
    </IconButton>
  );
}

const styles = StyleSheet.create({
  fixed: {
    width: MIN_TAP_TARGET.android,
    height: MIN_TAP_TARGET.android,
    flexShrink: 0,
  },
});
