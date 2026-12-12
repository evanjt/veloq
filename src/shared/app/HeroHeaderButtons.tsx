/**
 * The back control a hero header draws over a map: a round chip of the theme's raised surface, as
 * the map's own controls are, in the theme's text ink. It is `controlHeight.button` across and its
 * hit slop lifts it to the platform tap target. It keeps the back label, and the platform's edge
 * swipe is the stack's, not this control's. It draws with the platform's own press target so the
 * header options can name it without loading the shared controls.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { goBack } from '@/shared/app/navigation';
import { Icon } from '@/shared/ui/Icon';
import { PressTarget } from '@/shared/ui/PressTarget';
import { controlHeight, iconSize, layout, slopToMinTapTarget } from '@/theme';

const SLOP = slopToMinTapTarget(controlHeight.button, controlHeight.button);

export function HeroBackButton({ ground, tint }: { ground: string; tint: string }) {
  const { t } = useTranslation();
  return (
    // press-area: the hero back chip. It stays on the platform press target because the screen
    // headers import this file, and the shared icon button imports the app barrel back.
    <PressTarget
      testID="hero-back"
      accessibilityRole="button"
      accessibilityLabel={t('common.back')}
      hitSlop={SLOP}
      onPress={goBack}
      style={[styles.chip, { backgroundColor: ground }]}
    >
      <Icon name="arrow-left" size={iconSize.md} color={tint} />
    </PressTarget>
  );
}

const styles = StyleSheet.create({
  chip: {
    width: controlHeight.button,
    height: controlHeight.button,
    borderRadius: layout.borderRadiusFull,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
