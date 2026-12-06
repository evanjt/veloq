import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { colors, darkColors, iconSize, spacing } from '@/theme';
import { useTheme } from '@/shared/app';
import { Icon } from './Icon';
import { Stack } from './Stack';
import { Txt } from './Txt';

/**
 * Helper to check if a device name indicates a Garmin device
 */
export function isGarminDevice(deviceName?: string | null): boolean {
  if (!deviceName) return false;
  const lower = deviceName.toLowerCase();
  return (
    lower.includes('garmin') ||
    lower.includes('forerunner') ||
    lower.includes('fenix') ||
    lower.includes('edge') ||
    lower.includes('venu') ||
    lower.includes('vivoactive') ||
    lower.includes('instinct') ||
    lower.includes('enduro') ||
    lower.includes('epix')
  );
}

interface DeviceAttributionProps {
  deviceName?: string | null;
}

export function DeviceAttribution({ deviceName }: DeviceAttributionProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();

  if (!deviceName) return null;

  const isGarmin = isGarminDevice(deviceName);

  return (
    <View style={styles.deviceContainer}>
      <Stack row gap="xsPlus">
        <Icon
          name="watch"
          size={iconSize.sm}
          color={isDark ? darkColors.textSecondary : colors.textSecondary}
        />
        <Txt role="caption" tone="secondary">
          {t('attribution.recordedWith', { device: deviceName })}
        </Txt>
      </Stack>
      {isGarmin ? (
        <Txt role="micro" tone="secondary">
          {t('attribution.garminTrademark')}
        </Txt>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  deviceContainer: {
    alignItems: 'center',
    gap: spacing.xs,
  },
});
