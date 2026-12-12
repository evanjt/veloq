/**
 * The scroll view every settings screen sits in: 16 dp under the header and 32 dp below the last
 * card, so no screen sets its own top gap. Cards inside it are `SettingsCard`s, which space
 * themselves from the next.
 */

import React from 'react';

import { ScreenScrollView } from '@/shared/ui';
import { settingsStyles } from './settingsStyles';

interface SettingsScreenProps {
  children?: React.ReactNode;
}

export function SettingsScreen({ children }: SettingsScreenProps) {
  return <ScreenScrollView contentContainerStyle={contentStyle}>{children}</ScreenScrollView>;
}

const contentStyle = settingsStyles.scrollContent;
