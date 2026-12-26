import React, { useEffect, useRef, useState } from 'react';
import { AppState, Platform, View, StyleSheet } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  colorWithOpacity,
  colourTokens,
  darkColors,
  iconSize,
  ink,
  opacity,
  spacing,
  typography,
  stroke,
} from '@/theme';
import { permissionOutcome } from '@/shared/app/permissions';
import { decodeQrFrame } from '@/shared/native/qrFrame';
import { Button, FloatingPill, IconButton, PermissionNotice, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';

/** How long a code that is not wanted stays named before the camera reads again. */
const MISMATCH_PAUSE_MS = 1000;

/** Android reads codes from stills, since its build carries no vendor barcode SDK. */
const STILL_INTERVAL_MS = 250;
const STILL_QUALITY = 0.5;

interface QrScannerProps {
  /** Takes a scanned code. True when it was the code wanted, which stops the camera. */
  read: (data: string) => boolean | Promise<boolean>;
  title: string;
  instructions: string;
  /** Named over the viewfinder when a code is read that `read` refused. */
  mismatch: string;
  onClose: () => void;
  /** Closes the scanner for a way in that needs no camera, when there is one. */
  onEnterDetails?: () => void;
  testID: string;
}

/** A full-window QR scanner over the camera, with its permission and torch. */
export function QrScanner({
  read,
  title,
  instructions,
  mismatch: mismatchText,
  onClose,
  onEnterDetails,
  testID,
}: QrScannerProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [ready, setReady] = useState(false);
  const camera = useRef<CameraView>(null);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resumeTimer.current) clearTimeout(resumeTimer.current);
    },
    []
  );

  // A sheet of codes, or a Wi-Fi code beside the one wanted, is read first, so
  // a code that is refused is named and the camera reads on.
  const handleCode = async (data: string) => {
    setScanned(true);
    if (await read(data)) return;
    setMismatch(true);
    resumeTimer.current = setTimeout(() => {
      resumeTimer.current = null;
      setMismatch(false);
      setScanned(false);
    }, MISMATCH_PAUSE_MS);
  };

  const reading = permission?.granted === true && ready && !scanned;
  useEffect(() => {
    if (Platform.OS !== 'android' || !reading) return undefined;
    let live = true;
    const loop = async () => {
      while (live) {
        try {
          const still = await camera.current?.takePictureAsync({
            base64: true,
            quality: STILL_QUALITY,
            skipProcessing: true,
            shutterSound: false,
          });
          const text = still?.base64 ? decodeQrFrame(still.base64) : null;
          if (live && text !== null) {
            void handleCode(text);
            return;
          }
        } catch {
          // The camera is not ready for a still yet, so try again.
        }
        await new Promise((resolve) => setTimeout(resolve, STILL_INTERVAL_MS));
      }
    };
    void loop();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handleCode closes over `read`, which a parent may remake each render.
  }, [reading]);

  // Coming back from system settings is where a blocked camera gets allowed,
  // so the viewfinder opens then rather than on the next visit.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void getPermission();
    });
    return () => sub.remove();
  }, [getPermission]);

  if (!permission) {
    return <View style={styles.container} />;
  }

  const outcome = permissionOutcome(permission);
  if (outcome !== 'granted') {
    return (
      <View style={[styles.container, styles.centered]}>
        <Icon name="camera-off" size={iconSize.xxl} color={chrome.hint} />
        <PermissionNotice
          testID={testID}
          outcome={outcome}
          icon="camera-outline"
          reason={
            outcome === 'blocked'
              ? t('permissionNotice.cameraOff')
              : t('backup.cameraPermissionNeeded', 'Camera access is required to scan QR codes')
          }
          onAllow={() => void requestPermission()}
        />
        {onEnterDetails ? (
          <Button
            label={t('backup.enterDetailsInstead')}
            onPress={onEnterDetails}
            variant="secondary"
          />
        ) : null}
        <Button label={t('common.cancel')} onPress={onClose} variant="ghost" />
      </View>
    );
  }

  return (
    <View style={styles.container} testID={`${testID}-open`}>
      <CameraView
        ref={camera}
        onCameraReady={() => setReady(true)}
        style={StyleSheet.absoluteFill}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        enableTorch={torchOn}
        onBarcodeScanned={
          scanned || Platform.OS === 'android' ? undefined : ({ data }) => void handleCode(data)
        }
      />

      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <IconButton accessibilityLabel={t('common.close')} onPress={onClose}>
          <Icon name="close" size={iconSize.lg} color={chrome.text} />
        </IconButton>
        <Txt role="bodyBold" style={styles.headerTitle}>
          {title}
        </Txt>
        <IconButton
          accessibilityLabel={torchOn ? t('backup.torchOff') : t('backup.torchOn')}
          accessibilityState={{ checked: torchOn }}
          onPress={() => setTorchOn((on) => !on)}
        >
          <Icon
            name={torchOn ? 'flashlight-off' : 'flashlight'}
            size={iconSize.lg}
            color={chrome.text}
          />
        </IconButton>
      </View>

      {/* Instructions */}
      <View style={[styles.instructions, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Txt style={styles.instructionText}>{instructions}</Txt>
      </View>

      {/* Viewfinder overlay */}
      <View style={styles.viewfinder}>
        <View style={[styles.corner, styles.cornerTL]} />
        <View style={[styles.corner, styles.cornerTR]} />
        <View style={[styles.corner, styles.cornerBL]} />
        <View style={[styles.corner, styles.cornerBR]} />
        {mismatch ? (
          <View style={styles.mismatch} accessibilityLiveRegion="polite">
            <FloatingPill testID={`${testID}-mismatch`} title={mismatchText} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const CORNER_SIZE = 24;

// The scanner draws over the camera feed, or over black while the camera is
// refused or starting, so its chrome is fixed rather than following the theme.
const chrome = {
  ground: ink.black,
  strip: colourTokens.dark.scrim,
  text: darkColors.textOnFill,
  hint: colorWithOpacity(darkColors.textOnFill, opacity.pressed),
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: chrome.ground,
  },
  centered: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
    gap: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    backgroundColor: chrome.strip,
  },
  headerTitle: {
    color: chrome.text,
  },
  instructions: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: chrome.strip,
    padding: spacing.lg,
  },
  instructionText: {
    ...typography.bodySmall,
    color: chrome.text,
    textAlign: 'center',
  },
  mismatch: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    padding: spacing.sm,
  },
  viewfinder: {
    position: 'absolute',
    top: '30%',
    left: '15%',
    width: '70%',
    height: '30%',
  },
  corner: {
    position: 'absolute',
    width: CORNER_SIZE,
    height: CORNER_SIZE,
  },
  cornerTL: {
    top: 0,
    left: 0,
    borderTopWidth: stroke.three,
    borderLeftWidth: stroke.three,
    borderColor: chrome.text,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderTopWidth: stroke.three,
    borderRightWidth: stroke.three,
    borderColor: chrome.text,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: stroke.three,
    borderLeftWidth: stroke.three,
    borderColor: chrome.text,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: stroke.three,
    borderRightWidth: stroke.three,
    borderColor: chrome.text,
  },
});
