import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/shared/app/navigation';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useScreenPathname } from '@/shared/app/screenUnderSheet';
import { FloatingPill } from '@/shared/ui/FloatingPill';
import {
  dismissLiftOffer,
  getLiftOffer,
  holdLiftOffer,
  subscribeStrengthWatch,
} from '@/features/recording/lib/strengthWatch';

/**
 * A notice that the Garmin watch has its lift screen open with no lift live. The link is held only
 * while the app is in front, with no service and no notification, and the notice never interrupts.
 * Rendered once in the root layout.
 */
export function WatchLiftOffer() {
  const { t } = useTranslation();
  const authenticated = useAuthStore((s) => s.isAuthenticated);
  const pathname = useScreenPathname();
  const offered = useSyncExternalStore(subscribeStrengthWatch, getLiftOffer);

  useEffect(() => {
    if (!authenticated) return undefined;
    let release: (() => void) | null = null;
    const hold = () => {
      release ??= holdLiftOffer();
    };
    const letGo = () => {
      release?.();
      release = null;
    };
    if (AppState.currentState === 'active') hold();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') hold();
      else letGo();
    });
    return () => {
      subscription.remove();
      letGo();
    };
  }, [authenticated]);

  const onRecordingScreens = pathname.startsWith('/recording') || pathname === '/record';
  if (!authenticated || !offered || onRecordingScreens) return null;

  const label = t('recording.liftOnWatch', 'Strength is open on your watch');
  return (
    <FloatingPill
      testID="watch-lift-offer"
      icon="watch"
      title={label}
      announcement={label}
      action={{
        label: t('recording.liftOnWatchOpen', 'Open'),
        testID: 'watch-lift-offer-open',
        onPress: () => navigateTo('/recording/WeightTraining'),
      }}
      onDismiss={dismissLiftOffer}
    />
  );
}
