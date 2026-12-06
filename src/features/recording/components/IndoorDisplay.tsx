import { View } from 'react-native';

import { useTheme } from '@/shared/app';
import { SportIcon } from '@/shared/activity/SportIcon';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import type { ActivityType } from '@/types';
import { styles } from '../RecordingScreen.styles';

import { iconSize } from '@/theme';

/**
 * The indoor picture in the map's place: the sport, drawn large. The clock is
 * the header's, so a number is never drawn twice on the screen.
 */
export function IndoorDisplay({
  activityType,
  surface,
  border,
}: {
  activityType: ActivityType;
  surface: string;
  border: string;
}) {
  const { isDark } = useTheme();
  const activityColor = sportMarkColour(activityType, isDark);
  return (
    <View style={[styles.indoorDisplay, { backgroundColor: surface, borderColor: border }]}>
      <SportIcon type={activityType} size={iconSize.xxl} color={activityColor} />
    </View>
  );
}
