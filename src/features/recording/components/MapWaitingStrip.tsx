import React from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/shared/ui';
import { typography } from '@/theme';

import { styles } from '../RecordingScreen.styles';

interface MapWaitingStripProps {
  surface: string;
  color: string;
}

/**
 * Covers the map slot until the first fix lands. The map stays mounted beneath
 * it, so the camera is never shown before there is a place to open on.
 */
export function MapWaitingStrip({ surface, color }: MapWaitingStripProps) {
  const { t } = useTranslation();
  return (
    <View testID="recording-map-waiting" style={[styles.mapWaiting, { backgroundColor: surface }]}>
      <Spinner size="small" inControl />
      <Text style={[typography.bodySmall, { color }]}>{t('recording.gpsAcquiring')}</Text>
    </View>
  );
}
