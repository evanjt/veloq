/**
 * The activities the athlete hid from the heatmap, each with the way to show
 * it again.
 *
 * A hidden activity stays in every list, statistic and section. Only the
 * heatmap leaves it out, so this list is the one place the choice can be
 * undone without opening the activity.
 */

import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { formatShortDateWithYear } from '@/shared/format/format';
import { Row } from '@/shared/ui/Row';
import { Txt } from '@/shared/ui/Txt';
import { heatmap, type FfiHeatmapHiddenActivity } from 'veloqrs';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';

export function HeatmapHiddenList() {
  const { t } = useTranslation();
  const [hidden, setHidden] = useState<FfiHeatmapHiddenActivity[]>(() =>
    heatmap.heatmapHiddenActivities()
  );

  const show = useCallback((activityId: string) => {
    if (heatmap.setActivityHeatmapHidden(activityId, false)) {
      setHidden(heatmap.heatmapHiddenActivities());
    }
  }, []);

  if (hidden.length === 0) return null;

  return (
    <View testID="heatmap-hidden-list">
      <Row>
        <Txt>{t('settings.heatmapHiddenTitle')}</Txt>
      </Row>
      {hidden.map((activity) => (
        <Row
          key={activity.activityId}
          testID={`heatmap-hidden-${activity.activityId}`}
          behaviour="act"
          onPress={() => show(activity.activityId)}
          accessibilityLabel={t('settings.heatmapHiddenShowLabel', { name: activity.name })}
        >
          <View style={styles.name}>
            <Txt>{activity.name}</Txt>
            <Txt role="caption" tone="secondary">
              {formatShortDateWithYear(wallClockSecondsToLocalDate(activity.date))}
            </Txt>
          </View>
          <Txt>{t('settings.heatmapHiddenShow')}</Txt>
        </Row>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  name: {
    flex: 1,
  },
});
