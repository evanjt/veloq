/**
 * SafeAreaView wrapper that leaves the top edge to whatever already clears the status bar.
 *
 * When a banner (demo, offline, cache loading) is showing at the top of the screen, the banner
 * owns the top inset. When the navigator shows a native header, transparent or not, the header
 * owns it. In either case this component excludes the top edge to avoid double padding.
 *
 * It also owns the screen's ground: it fills its parent on the page surface of the active theme,
 * so a screen does not restate `flex: 1` and the page colour. A caller's style wins.
 *
 * Use this instead of SafeAreaView from react-native-safe-area-context in screens.
 */

import React, { ReactNode, useContext } from 'react';
import { StyleProp, ViewStyle, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HeaderShownContext } from 'expo-router/react-navigation';
import { useScreenSafeAreaEdges } from '@/shared/app/TopSafeAreaContext';
import { BottomInsetTaken } from './tabBarClearance';
import { useTheme } from '@/shared/app';
import { surface } from '@/theme';

interface ScreenSafeAreaViewProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function ScreenSafeAreaView({ children, style, testID }: ScreenSafeAreaViewProps) {
  const { isDark } = useTheme();
  const screenEdges = useScreenSafeAreaEdges();
  const headerShown = useContext(HeaderShownContext);
  const edges = headerShown ? screenEdges.filter((edge) => edge !== 'top') : screenEdges;

  return (
    <SafeAreaView
      edges={edges}
      style={[styles.fill, surface('page', isDark), style]}
      testID={testID}
    >
      <BottomInsetTaken.Provider value={edges.includes('bottom')}>
        {children}
      </BottomInsetTaken.Provider>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
