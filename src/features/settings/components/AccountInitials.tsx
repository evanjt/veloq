import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/shared/app';
import { Icon } from '@/shared/ui/Icon';
import { Txt } from '@/shared/ui/Txt';
import { colors, darkColors, layout } from '@/theme';
import { nameInitials } from '../lib/profileEntry';

interface AccountInitialsProps {
  name: string | null | undefined;
  /** The glyph size drawn when there is no name to take initials from. */
  iconSize: number;
}

/**
 * What an account's photo is drawn as when it has none: the name's initials on
 * the action colour, or the account glyph when there is no name either.
 */
export function AccountInitials({ name, iconSize }: AccountInitialsProps) {
  const { isDark } = useTheme();
  const initials = nameInitials(name);
  if (initials === '') {
    return (
      <Icon
        name="account"
        size={iconSize}
        color={isDark ? darkColors.textSecondary : colors.textSecondary}
      />
    );
  }
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        styles.fill,
        { backgroundColor: isDark ? darkColors.actionPrimary : colors.actionPrimary },
      ]}
    >
      <Txt
        role="bodyBold"
        dense
        numberOfLines={1}
        style={{ color: colors.textOnFill }}
        testID="settings-profile-initials"
      >
        {initials}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { alignItems: 'center', justifyContent: 'center', borderRadius: layout.borderRadiusFull },
});
