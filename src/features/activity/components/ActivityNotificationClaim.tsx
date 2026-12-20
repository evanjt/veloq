import React from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { NotificationClaim } from 'veloqrs';
import { formatDuration } from '@/shared/format/format';
import { MetaLine, Txt } from '@/shared/ui/Txt';
import { spacing } from '@/theme';

interface Figures {
  sections: { lapTime: number; rivalTime: number }[];
  ftp: { beforeWatts: number; afterWatts: number } | null;
}

/** The figures a claim's facts carry, or none when the record does not parse. */
function figuresOf(facts: string): Figures {
  const none: Figures = { sections: [], ftp: null };
  try {
    const read = JSON.parse(facts) as {
      sections?: { lapTime: number; rivalTime: number }[];
      milestone?: { kind?: string; beforeWatts?: number; afterWatts?: number };
    };
    const milestone = read.milestone;
    return {
      sections: Array.isArray(read.sections) ? read.sections : [],
      ftp:
        milestone?.kind === 'ftp' &&
        typeof milestone.beforeWatts === 'number' &&
        typeof milestone.afterWatts === 'number'
          ? { beforeWatts: milestone.beforeWatts, afterWatts: milestone.afterWatts }
          : null,
    };
  } catch {
    return none;
  }
}

interface Props {
  /** The claim the activity's notification made; absent when none reached the tray. */
  claim: NotificationClaim | null | undefined;
}

/**
 * Why the athlete got the notification this activity produced: the entry as it
 * was posted and the figures it was judged on when it was sent. Nothing for an
 * activity that produced none.
 */
export function ActivityNotificationClaim({ claim }: Props) {
  const { t } = useTranslation();
  if (claim == null) return null;
  const figures = figuresOf(claim.facts);
  const sentence = claim.sentence && claim.sentence !== claim.body ? claim.sentence : null;

  return (
    <View testID="activity-notification-claim" style={{ marginTop: spacing.md }}>
      <Txt role="label">{t('activity.notificationClaim.title')}</Txt>
      <Txt>{claim.title}</Txt>
      <Txt tone="secondary">{claim.body}</Txt>
      {sentence ? <MetaLine>{sentence}</MetaLine> : null}
      {figures.sections.map((section, index) => (
        <MetaLine key={index}>
          {t('activity.notificationClaim.section', {
            lap: formatDuration(section.lapTime),
            rival: formatDuration(section.rivalTime),
          })}
        </MetaLine>
      ))}
      {figures.ftp ? (
        <MetaLine>
          {t('activity.notificationClaim.ftp', {
            before: figures.ftp.beforeWatts,
            after: figures.ftp.afterWatts,
          })}
        </MetaLine>
      ) : null}
      {claim.settled === false ? (
        <MetaLine>{t('activity.notificationClaim.unsettled')}</MetaLine>
      ) : null}
    </View>
  );
}
