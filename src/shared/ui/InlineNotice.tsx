/**
 * A notice inside a screen, beside what it is about: a failure, a caution, a
 * notice or a state, drawn from the banner's tone palette so the two cannot
 * show one tone two ways. The banner is the one in the top slot; this is
 * every other.
 *
 * It is the tone's icon, a title and any detail, then one trailing control: an
 * action, a chevron when the whole notice opens something, and a close.
 * Anything with more than one way out, such as a failed save, puts its
 * controls under the text, and so does the action past the large-text cap. It sits at the card radius, since the design guide
 * gives an in-screen notice no radius of its own.
 *
 * It is spoken as it appears, a failure interrupting and anything else waiting
 * its turn, unless its host speaks for it.
 */

import React, { type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { iconSize, layout, spacing, stroke, typography } from '@/theme';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { noticePalette, type NoticeTone } from './noticePalette';
import { PressTarget } from './PressTarget';
import { Stack } from './Stack';
import { joinStatusMessage } from './StatusLine';
import { useAnnounceOnAppear } from './useAnnounceOnAppear';
import { useLargeText } from './useLargeText';

type DetailLine = string | null | undefined | false;

interface InlineNoticeBaseProps {
  tone: NoticeTone;
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  title: string;
  /** Lines under the title. Empty lines drop out. */
  detail?: DetailLine | readonly DetailLine[];
  /** Controls under the text, for a notice with more than one way out. */
  children?: ReactNode;
  onDismiss?: () => void;
  /** False when the host speaks the notice itself, as a status slot does. */
  announce?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * A notice either carries its own control on the title's row, or is a link as a whole. Not both:
 * a control inside a link is hidden from a screen reader, which reads the link alone.
 */
export type InlineNoticeProps = InlineNoticeBaseProps &
  (
    | {
        /** The one control on the title's row, such as Allow or Open settings. */
        action?: ReactNode;
        onPress?: undefined;
      }
    | {
        action?: undefined;
        /** Makes the whole notice a link, drawn with a chevron. */
        onPress?: () => void;
      }
  );

export function InlineNotice({
  tone,
  icon,
  title,
  detail,
  action,
  children,
  onPress,
  onDismiss,
  announce = true,
  style,
  testID,
}: InlineNoticeProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const ground = noticePalette(tone, isDark);
  const lines = (Array.isArray(detail) ? detail : [detail]).filter(
    (line): line is string => typeof line === 'string' && line.length > 0
  );
  const stacked = useLargeText();
  const spoken = joinStatusMessage([title, ...lines]);
  useAnnounceOnAppear(announce ? spoken : null);

  const groundStyle: StyleProp<ViewStyle> = [
    styles.container,
    { backgroundColor: ground.bg },
    ground.border !== undefined && { borderWidth: stroke.hairline, borderColor: ground.border },
    style,
  ];

  const content = (
    <>
      <Stack row gap="sm">
        <Icon name={icon} size={iconSize.sm} color={ground.icon} />
        <View style={styles.text}>
          <Text style={[styles.title, { color: ground.text }]}>{title}</Text>
          {lines.map((line, index) => (
            <Text key={index} style={[styles.detail, { color: ground.subtext }]}>
              {line}
            </Text>
          ))}
        </View>
        {stacked ? null : action}
        {onPress ? <Icon name="chevron-right" size={iconSize.sm} color={ground.subtext} /> : null}
        {onDismiss ? (
          <IconButton
            accessibilityLabel={t('common.close', { defaultValue: 'Close' })}
            onPress={onDismiss}
            compact
            testID={testID ? `${testID}-dismiss` : undefined}
          >
            <Icon name="close" size={iconSize.sm} color={ground.subtext} />
          </IconButton>
        ) : null}
      </Stack>
      {children || (stacked && action) ? (
        <View style={[styles.controls, stacked && styles.controlsStacked]}>
          {stacked ? action : null}
          {children}
        </View>
      ) : null}
    </>
  );

  const liveRegion = announce ? (tone === 'error' ? 'assertive' : 'polite') : undefined;

  if (onPress) {
    return (
      <PressTarget
        testID={testID}
        style={groundStyle}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={spoken ?? title}
        accessibilityLiveRegion={liveRegion}
      >
        {content}
      </PressTarget>
    );
  }

  return (
    <View testID={testID} style={groundStyle} accessibilityLiveRegion={liveRegion}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: layout.borderRadius,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
    overflow: 'hidden',
  },
  text: {
    flex: 1,
    gap: spacing.xxs,
  },
  title: {
    ...typography.bodySmallBold,
  },
  detail: {
    ...typography.caption,
  },
  controls: {
    gap: spacing.sm,
  },
  // Past the large-text cap the action has no room beside the title, so it
  // sits under the text at the trailing edge.
  controlsStacked: {
    alignItems: 'flex-end',
  },
});
