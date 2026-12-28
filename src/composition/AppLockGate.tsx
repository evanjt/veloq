/**
 * The app lock's screen. It is mounted once in the root layout beside the navigation stack, never
 * around it, so the screens beneath stay mounted while it covers them: nothing typed is lost, and
 * a link opened while locked lands where it pointed once the athlete is in.
 *
 * Whether it covers is `lockCovers`, which the root layout works out: locked, someone signed in,
 * and the recorder not in front. The recorder is never covered, so an athlete can start, pause,
 * stop, review and save without unlocking. Any other screen is, and offers the way back to a
 * session under way.
 *
 * The phone's lock is asked once by itself each time the cover comes up with the app in front. A
 * cancel leaves the cover and never asks again by itself; Unlock asks. A phone found to have no
 * screen lock turns the app lock off, lets the athlete in, and says so once.
 *
 * It is a window of its own, so it sits over sheets and the tab bar and keeps the app beneath out
 * of reach of VoiceOver and TalkBack. Android's back sends the app to the background rather than
 * past the lock. The native cover that hides the app's picture gives way once this is drawn.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Platform, StyleSheet, View, type ViewInstance } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useSessionReturnRoute } from '@/features/recording';
import { appUnlock, type DeviceUnlockResult } from '@/shared/app/deviceAuthentication';
import {
  acknowledgeTurnedOff,
  moveAppToBack,
  reportLockScreenShown,
  requestUnlock,
  useAppLock,
} from '@/shared/app/appLock';
import { returnToLiveSession } from '@/shared/app/navigation';
import { releaseSplash } from '@/shared/app/splash';
import { useTheme } from '@/shared/app/useTheme';
import { Button } from '@/shared/ui/Button';
import { FullWindowModal } from '@/shared/ui/FullWindowModal';
import { showNotice } from '@/shared/ui/Notice';
import { useAnnounceOnAppear } from '@/shared/ui/useAnnounceOnAppear';
import { useFocusOnAppear } from '@/shared/ui/useFocusOnAppear';
import { WindowInsets } from '@/shared/app/TopSafeAreaContext';
import { spacing, themePalette, typography } from '@/theme';

interface AppLockGateProps {
  /** Whether the lock screen covers the app, from `useAppLockFeed`. */
  covered: boolean;
  /** The phone's own lock. */
  unlock?: () => Promise<DeviceUnlockResult>;
  /** Whether the app is in front now, where the prompt can open. */
  inFront?: () => boolean;
}

const appInFront = () => AppState.currentState === 'active';

export function AppLockGate({
  covered,
  unlock = appUnlock,
  inFront = appInFront,
}: AppLockGateProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const turnedOffNotice = useAppLock((s) => s.turnedOffNotice);
  const returnRoute = useSessionReturnRoute(covered);
  const [failed, setFailed] = useState(false);
  const asking = useRef(false);
  const unlockButton = useRef<ViewInstance>(null);
  const title = t('appLock.lockedTitle');

  // The props are read when used, so a caller passing new functions never re-asks.
  const unlockRef = useRef(unlock);
  const inFrontRef = useRef(inFront);
  useEffect(() => {
    unlockRef.current = unlock;
    inFrontRef.current = inFront;
  }, [unlock, inFront]);

  const ask = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      const result = await requestUnlock(unlockRef.current);
      setFailed(result === 'failed');
    } finally {
      asking.current = false;
    }
  }, []);

  // A failure belongs to the cover it was said on, so a cover that comes back starts clean.
  const [shownCover, setShownCover] = useState(covered);
  if (shownCover !== covered) {
    setShownCover(covered);
    if (!covered) setFailed(false);
  }

  // Each time the cover comes up: the keyboard goes, and the prompt opens once by itself, now if
  // the app is in front and otherwise when it next comes to the front.
  useEffect(() => {
    if (!covered) return undefined;
    Keyboard.dismiss();
    let asked = false;
    const askOnce = () => {
      if (asked || !inFrontRef.current()) return;
      asked = true;
      void ask();
    };
    askOnce();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') askOnce();
    });
    return () => sub.remove();
  }, [covered, ask]);

  useEffect(() => {
    if (!covered) reportLockScreenShown(false);
  }, [covered]);

  useEffect(() => {
    if (!turnedOffNotice) return;
    showNotice({ message: t('appLock.turnedOff') });
    acknowledgeTurnedOff();
  }, [turnedOffNotice, t]);

  useAnnounceOnAppear(covered ? title : null);
  useFocusOnAppear(unlockButton, covered ? title : null);

  const onShow = useCallback(() => {
    reportLockScreenShown(true);
    releaseSplash();
  }, []);

  const screenView = (
    <View
      testID="app-lock-screen"
      accessibilityViewIsModal
      style={[styles.screen, { backgroundColor: palette.surfacePage }]}
    >
      <Text
        accessibilityRole="header"
        accessibilityLiveRegion="polite"
        style={[styles.title, { color: palette.textPrimary }]}
      >
        {title}
      </Text>
      {failed ? (
        <Text
          testID="app-lock-failed"
          accessibilityLiveRegion="polite"
          style={[styles.message, { color: palette.textSecondary }]}
        >
          {t('appLock.failed')}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button
          ref={unlockButton}
          testID="app-lock-unlock"
          label={t('appLock.unlock')}
          onPress={() => void ask()}
        />
        {returnRoute ? (
          <Button
            testID="app-lock-return"
            variant="secondary"
            label={t('recording.returnToRecording')}
            onPress={() => returnToLiveSession(returnRoute)}
          />
        ) : null}
      </View>
    </View>
  );

  // A modal is refused while a form sheet is up, so iOS draws the screen in a window overlay,
  // which sits over sheets, and reports it shown once mounted.
  if (Platform.OS === 'ios') {
    return covered ? <OverlayWindow onShow={onShow}>{screenView}</OverlayWindow> : null;
  }

  return (
    <FullWindowModal
      visible={covered}
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onShow={onShow}
      onRequestClose={moveAppToBack}
    >
      {screenView}
    </FullWindowModal>
  );
}

function OverlayWindow({ onShow, children }: { onShow: () => void; children: React.ReactNode }) {
  useEffect(() => onShow(), [onShow]);
  return (
    <FullWindowOverlay>
      <View style={StyleSheet.absoluteFill}>
        <WindowInsets>{children}</WindowInsets>
      </View>
    </FullWindowOverlay>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.md,
  },
  title: {
    ...typography.screenTitle,
    textAlign: 'center',
  },
  message: {
    ...typography.body,
    textAlign: 'center',
  },
  actions: {
    alignSelf: 'stretch',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
});
