import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useRecordingLiveStore } from '@/features/recording/stores/RecordingLiveStore';
import { ensureLocationWatch } from '@/features/recording/lib/recordingSession';
import { endRecordingSession } from '@/features/recording/lib/endRecordingSession';
import { isPositioned } from '@/shared/geo/routePreview';
import { debug } from '@/shared/debug/debug';
import {
  canTurnOnLocationServices,
  readLocationServices,
  useLocationServices,
} from '@/shared/app/permissions/locationServices';
import { openAppSettings, readLocationGrant } from '@/shared/app/permissions';
import type { LocationPrecision } from '@/shared/app/permissions/locationGrant';
import { GPS_WARNING_MS, GPS_ALERT_MS } from '../lib/constants';
import { locationServicesOffMessage } from '../lib/locationServicesCopy';
import type { RecordingMode, RecordingStatus } from '../types';
import type { StatusAction } from '../lib/statusSlot';
import type { SetGpsWarning } from './useRecordingScreenState';

const log = debug.create('RecordingScreen');

/**
 * The screen's half of the GPS session: the permission prompt and the
 * signal-loss warnings. Under an approximate grant every fix is too coarse for
 * the session to keep, so the warnings name that instead of the signal. The
 * watch itself belongs to the recording session, so
 * leaving the screen does not end the ride. The one thing here that does is the
 * no-fix line's Stop, which is the stop every surface uses, so it reaches
 * review with the ride and its backup intact.
 *
 * The device's location switch is read before either and again whenever the
 * app comes back, so a switch that is off is named at once, and the no-fix
 * line offers the switch rather than the app's settings page.
 */
export function useGpsSessionEffect({
  mode,
  status,
  hasPermission,
  precision,
  requestPermission,
  upgradePrecision,
  setGpsWarning,
}: {
  mode: RecordingMode;
  status: RecordingStatus;
  hasPermission: boolean;
  precision: LocationPrecision;
  requestPermission: () => Promise<boolean>;
  upgradePrecision: () => Promise<void>;
  setGpsWarning: SetGpsWarning;
}) {
  const { t } = useTranslation();

  const gpsSessionActive = mode === 'gps' && (status === 'recording' || status === 'paused');
  const services = useLocationServices(gpsSessionActive);

  // The timers below outlive the render that armed them, so they read the
  // grant through a ref: an upgrade mid-ride changes what they say.
  const approximateRef = useRef(precision === 'approximate');
  // The line with buttons, once shown, outranks the plain lines that would replace it, so a
  // later wait or a settling read never takes Stop away from under the athlete.
  const lineOfferedRef = useRef(false);

  /**
   * The line a ride with no fix shows: the switch when it is off, then an
   * approximate grant, else the wait.
   */
  const noFixWarning = async (): Promise<string> => {
    if (!(await readLocationServices())) return locationServicesOffMessage(t);
    return approximateRef.current
      ? t('recording.gpsApproximateWarning')
      : t('recording.gpsWaiting');
  };

  // The switch turned off or back on during the ride, read on each return to
  // the app. Off is named at once. Back on clears that line and only that
  // one, and asks the session for the watch again: a watch refused while the
  // switch was off is not retried by anything else, since a refused start
  // raises the system dialog again on every attempt.
  const servicesWereOff = useRef(false);
  useEffect(() => {
    if (!gpsSessionActive || services.enabled == null) return;
    if (!services.enabled) {
      servicesWereOff.current = true;
      lineOfferedRef.current = false;
      setGpsWarning(locationServicesOffMessage(t));
    } else if (servicesWereOff.current) {
      servicesWereOff.current = false;
      setGpsWarning(null);
      void ensureLocationWatch().catch((e) => log.error('Failed to start location watch:', e));
    }
  }, [gpsSessionActive, services.enabled]); // eslint-disable-line react-hooks/exhaustive-deps -- Only the switch moving changes the line.

  useEffect(() => {
    approximateRef.current = precision === 'approximate';
    // A switch that is off is the cause to name, so the grant waits for the
    // switch to read on, and is said again when it comes back on.
    if (
      gpsSessionActive &&
      precision === 'approximate' &&
      services.enabled === true &&
      !lineOfferedRef.current
    ) {
      setGpsWarning(t('recording.gpsApproximateWarning'));
    }
  }, [gpsSessionActive, precision, services.enabled]); // eslint-disable-line react-hooks/exhaustive-deps -- Said once per session, per change of grant and per change of switch.

  // Mid-session signal-loss watchdog. The one-shot timers below only cover a
  // missing FIRST fix; this covers the signal dropping later (tunnel, canyon,
  // indoors). Cleared automatically by useGpsWarningClearEffect on regain.
  useEffect(() => {
    if (!gpsSessionActive) return undefined;
    const interval = setInterval(() => {
      const last = useRecordingLiveStore.getState().lastFixAt;
      if (last != null && Date.now() - last > GPS_WARNING_MS) {
        void noFixWarning().then(setGpsWarning);
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [gpsSessionActive]); // eslint-disable-line react-hooks/exhaustive-deps -- Only session activation starts the watchdog.

  useEffect(() => {
    if (!gpsSessionActive) return undefined;
    let cancelled = false;
    let gpsWarningTimer: ReturnType<typeof setTimeout> | null = null;
    let gpsAlertTimer: ReturnType<typeof setTimeout> | null = null;
    lineOfferedRef.current = false;

    (async () => {
      try {
        // With the switch off iOS reports the permission denied and Android
        // sends no fix, so the switch is the cause to name, and asking for the
        // permission again would only name the wrong one. The ride carries on:
        // its watch starts when the switch comes back on.
        const servicesOn = await readLocationServices();
        if (!servicesOn) {
          if (!cancelled) {
            log.warn('Location services are off');
            setGpsWarning(locationServicesOffMessage(t));
          }
        } else if (!hasPermission) {
          // Granted just now, so the prop has not caught up with the choice.
          const granted = await requestPermission();
          if (!granted) {
            if (!cancelled) {
              log.warn('Location permission denied - pausing recording');
              setGpsWarning(t('recording.gpsPermissionDenied'), { opensSettings: true });
              useRecordingStore.getState().pauseRecording();
            }
            return;
          }
        }
        // Recording needs precise location, so an approximate grant is offered
        // the upgrade once as the ride starts, and the no-fix line after it
        // does not repeat the offer.
        if (!cancelled && servicesOn) {
          const approximate = hasPermission
            ? precision === 'approximate'
            : (await readLocationGrant()).precision === 'approximate';
          if (!cancelled && approximate) {
            approximateRef.current = true;
            showApproximateLine();
          }
        }
        // The session starts the watch itself when the permission was already
        // granted; this covers the run where the rider has just granted it.
        await ensureLocationWatch();

        // Stage 1: Warning banner after 20s without GPS. An approximate grant
        // already holds its line with the offer, which this must not replace.
        if (!cancelled) {
          gpsWarningTimer = setTimeout(() => {
            const loc = useRecordingStore.getState().streams.latlng;
            if (!loc.some(([lat, lng]) => isPositioned(lat, lng)) && !lineOfferedRef.current) {
              void noFixWarning().then((warning) => {
                if (!cancelled && !lineOfferedRef.current) setGpsWarning(warning);
              });
            }
          }, GPS_WARNING_MS);
        }

        // Stage 2: the line takes its buttons after 60s without GPS
        if (!cancelled) {
          gpsAlertTimer = setTimeout(() => {
            const loc = useRecordingStore.getState().streams.latlng;
            if (!loc.some(([lat, lng]) => isPositioned(lat, lng)) && !lineOfferedRef.current) {
              lineOfferedRef.current = true;
              void readLocationServices().then((on) => {
                if (cancelled) return;
                if (!on) showServicesOffLine();
                else if (approximateRef.current) showApproximateLine();
                else showNoFixLine();
              });
            }
          }, GPS_ALERT_MS);
        }
      } catch (e) {
        log.error('Failed to start location tracking:', e);
        if (!cancelled) {
          setGpsWarning(t('recording.gpsTrackingError'));
        }
      }
    })();

    // Each no-fix question is a line on the recorder with its buttons, never a dialog: the ride
    // stays in view and Pause stays in reach while it waits for an answer, and closing the line
    // is the old Continue.
    const stopAction: StatusAction = {
      label: t('recording.gpsAlertStop'),
      destructive: true,
      onPress: () => void endRecordingSession(),
      testID: 'status-slot-gps-stop',
    };

    function showNoFixLine() {
      lineOfferedRef.current = true;
      setGpsWarning(t('recording.gpsAlertTitle'), {
        detail: t('recording.gpsAlertMessage'),
        actions: [
          stopAction,
          {
            label: t('common.openSettings'),
            onPress: openAppSettings,
            testID: 'status-slot-gps-open-settings',
          },
        ],
      });
    }

    // Every fix under an approximate grant is dropped, so the cause is the
    // grant and not the sky. Android upgrades in place; iOS opens Settings.
    function showApproximateLine() {
      lineOfferedRef.current = true;
      setGpsWarning(t('recording.gpsApproximateAlertTitle'), {
        detail: t('recording.gpsApproximateAlertMessage'),
        actions: [
          stopAction,
          {
            label: t(
              Platform.OS === 'android' ? 'recording.gpsApproximateAllow' : 'common.openSettings'
            ),
            onPress: () => void upgradePrecision(),
            testID: 'status-slot-gps-precise',
          },
        ],
      });
    }

    // The app's settings page does not hold the switch, so this line never
    // offers it. Android turns the switch on from here; iOS names where it is.
    function showServicesOffLine() {
      lineOfferedRef.current = true;
      setGpsWarning(t('recording.gpsServicesOffTitle'), {
        detail: locationServicesOffMessage(t),
        actions: canTurnOnLocationServices()
          ? [
              stopAction,
              {
                label: t('recording.gpsServicesTurnOn'),
                onPress: () => void services.turnOn(),
                testID: 'status-slot-gps-turn-on',
              },
            ]
          : [stopAction],
      });
    }

    return () => {
      cancelled = true;
      if (gpsWarningTimer) {
        clearTimeout(gpsWarningTimer);
        gpsWarningTimer = null;
      }
      if (gpsAlertTimer) {
        clearTimeout(gpsAlertTimer);
        gpsAlertTimer = null;
      }
    };
  }, [gpsSessionActive]); // eslint-disable-line react-hooks/exhaustive-deps -- One warning sequence belongs to each active session.
}
