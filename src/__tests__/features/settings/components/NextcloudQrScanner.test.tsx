import React from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { useCameraPermissions } from 'expo-camera';
import { NextcloudQrScanner } from '@/features/settings/components/NextcloudQrScanner';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { colorWithOpacity, colourTokens, darkColors, opacity } from '@/theme';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('expo-camera', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-camera', [
    () => ({
      ...jest.requireActual('expo-camera'),
      CameraView: () => null,
      useCameraPermissions: jest.fn(),
    }),
    () => ({
      ...jest.requireActual('expo-camera'),
      CameraView: (props: CameraProps) => {
        camera.props = props;
        return null;
      },
      useCameraPermissions: jest.fn(),
    }),
  ])
);

const requestPermission = jest.fn();

const getPermission = jest.fn();

let openSettings: jest.SpyInstance;

function givenCamera(reading: { status: string; granted: boolean; canAskAgain: boolean }) {
  (useCameraPermissions as jest.Mock).mockReturnValue([reading, requestPermission, getPermission]);
}

async function renderScanner() {
  const onClose = jest.fn();
  const onEnterDetails = jest.fn();
  const tree = await render(
    <NextcloudQrScanner onScanned={jest.fn()} onClose={onClose} onEnterDetails={onEnterDetails} />
  );
  return { tree, onClose, onEnterDetails };
}

type CameraProps = {
  enableTorch?: boolean;
  onBarcodeScanned?: (result: { data: string }) => void;
};

const camera: { props: CameraProps } = { props: {} };

const WIFI_CODE = 'WIFI:T:WPA;S:Orchard Shed;P:pear-tree-42;;';

const LOGIN_CODE = 'nc://login/user:marigold&password:abc-def&server:https://cloud.example.org';

async function renderScannerNextcloudScannerReading() {
  const onScanned = jest.fn();
  const onClose = jest.fn();
  const tree = await render(
    <NextcloudQrScanner onScanned={onScanned} onClose={onClose} onEnterDetails={jest.fn()} />
  );
  return { tree, onScanned, onClose };
}

async function scan(data: string) {
  const handler = camera.props.onBarcodeScanned;
  expect(handler).toBeDefined();
  await act(async () => handler?.({ data }));
}

function permit(granted: boolean) {
  (useCameraPermissions as jest.Mock).mockReturnValue([
    { status: granted ? 'granted' : 'denied', granted, canAskAgain: false },
    jest.fn(),
    jest.fn().mockResolvedValue(undefined),
  ]);
}

async function renderScannerNextcloudScannerChrome() {
  return render(
    <NextcloudQrScanner onScanned={jest.fn()} onClose={jest.fn()} onEnterDetails={jest.fn()} />
  );
}

function rgb(colour: string): [number, number, number, number] {
  if (colour.startsWith('#')) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
    return [r, g, b, 1];
  }
  const [r, g, b, a = 1] = colour.match(/[\d.]+/g)!.map(Number);
  return [r, g, b, a];
}

function luminance([r, g, b]: number[]): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrastOver(colour: string, ground: string): number {
  const [r, g, b, a] = rgb(colour);
  const base = rgb(ground);
  const top = [r, g, b].map((c, i) => c * a + base[i] * (1 - a));
  const [hi, lo] = [luminance(top), luminance(base)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function grounds(tree: Awaited<ReturnType<typeof renderScannerNextcloudScannerChrome>>): string[] {
  return tree
    .UNSAFE_getAllByType(View)
    .map((node) => StyleSheet.flatten(node.props.style)?.backgroundColor as string | undefined)
    .filter((colour): colour is string => Boolean(colour));
}

afterAll(settleVariants);

describe('NextcloudQrScanner', () => {
  beforeAll(() => {
    useVariant('expo-camera', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('nextcloudScannerPermission', () => {
    beforeAll(() => {
      useVariant('expo-camera', 0);
    });

    /**
     * Scenario: the Nextcloud scanner opens with the camera not allowed. Once the
     * system has stopped asking, requesting the permission resolves at once with
     * no dialog, so a button wired only to the request does nothing at all.
     *
     * Expected behaviour: while the system will still ask, the notice raises its
     * dialog; once it will not, the notice opens Veloq's page in system settings.
     * Typing the details in is offered in both states, since it works without the
     * camera.
     */

    beforeEach(() => {
      requestPermission.mockReset().mockResolvedValue(undefined);
      getPermission.mockReset().mockResolvedValue(undefined);
      openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    });

    afterEach(() => openSettings.mockRestore());

    describe('camera refused for good', () => {
      beforeEach(() => givenCamera({ status: 'denied', granted: false, canAskAgain: false }));

      it('offers Open settings, which opens the app settings page and asks nothing', async () => {
        const { tree } = await renderScanner();

        await fireEvent.press(tree.getByText('common.openSettings'));

        expect(openSettings).toHaveBeenCalledTimes(1);
        expect(requestPermission).not.toHaveBeenCalled();
        expect(tree.queryByText('common.allow')).toBeNull();
        expect(tree.getByText('permissionNotice.cameraOff')).toBeTruthy();
      });

      it('offers typing the details in instead', async () => {
        const { tree, onEnterDetails } = await renderScanner();

        await fireEvent.press(tree.getByText('backup.enterDetailsInstead'));

        expect(onEnterDetails).toHaveBeenCalledTimes(1);
      });

      it('reads the permission again when the app comes back from settings', async () => {
        await renderScanner();
        const listener = (AppState.addEventListener as jest.Mock).mock.calls.at(-1)?.[1];
        expect(typeof listener).toBe('function');

        await act(async () => listener('active'));

        expect(getPermission).toHaveBeenCalledTimes(1);
      });
    });

    describe('camera not yet allowed', () => {
      beforeEach(() => givenCamera({ status: 'undetermined', granted: false, canAskAgain: true }));

      it('raises the system dialog from Allow and does not open settings', async () => {
        const { tree } = await renderScanner();

        await fireEvent.press(tree.getByText('common.allow'));

        expect(requestPermission).toHaveBeenCalledTimes(1);
        expect(openSettings).not.toHaveBeenCalled();
        expect(tree.getByText('backup.cameraPermissionNeeded')).toBeTruthy();
      });

      it('offers typing the details in instead', async () => {
        const { tree, onEnterDetails } = await renderScanner();

        await fireEvent.press(tree.getByText('backup.enterDetailsInstead'));

        expect(onEnterDetails).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('nextcloudScannerReading', () => {
    beforeAll(() => {
      useVariant('expo-camera', 1);
    });

    /**
     * Scenario: the camera reads a QR code that is not a Nextcloud login, such as
     * a Wi-Fi code on the same sheet of paper, or the room is too dark to read
     * the code at all.
     *
     * Expected behaviour: the scanner stays open, says the code is not a
     * Nextcloud login and reads again a moment later, handing over only a valid
     * login. A torch button switches the camera's light on and off.
     */

    beforeEach(() => {
      jest.useFakeTimers();
      camera.props = {};
      (useCameraPermissions as jest.Mock).mockReturnValue([
        { status: 'granted', granted: true, canAskAgain: true },
        jest.fn(),
        jest.fn().mockResolvedValue(undefined),
      ]);
    });

    afterEach(() => jest.useRealTimers());

    describe('a code that is not a Nextcloud login', () => {
      it('stays open with the message and hands nothing over', async () => {
        const { tree, onScanned, onClose } = await renderScannerNextcloudScannerReading();

        await scan(WIFI_CODE);

        expect(tree.getByText('backup.invalidQrCode')).toBeTruthy();
        expect(onScanned).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
      });

      it('pauses reading, then reads again and accepts a login', async () => {
        const { tree, onScanned } = await renderScannerNextcloudScannerReading();

        await scan(WIFI_CODE);
        expect(camera.props.onBarcodeScanned).toBeUndefined();

        await act(async () => jest.advanceTimersByTime(1000));
        expect(tree.queryByText('backup.invalidQrCode')).toBeNull();

        await scan(LOGIN_CODE);
        expect(onScanned).toHaveBeenCalledTimes(1);
        expect(onScanned).toHaveBeenCalledWith({
          url: 'https://cloud.example.org/remote.php/dav/files/marigold/',
          user: 'marigold',
          password: 'abc-def',
        });
      });

      vaultIt('reads again after a second wrong code too', async () => {
        const { onScanned } = await renderScannerNextcloudScannerReading();

        await scan(WIFI_CODE);
        await act(async () => jest.advanceTimersByTime(1000));
        await scan(WIFI_CODE);
        await act(async () => jest.advanceTimersByTime(1000));

        expect(camera.props.onBarcodeScanned).toBeDefined();
        expect(onScanned).not.toHaveBeenCalled();
      });
    });

    describe('a Nextcloud login', () => {
      it('is handed over once and reading stops', async () => {
        const { onScanned } = await renderScannerNextcloudScannerReading();

        await scan(LOGIN_CODE);
        await act(async () => jest.advanceTimersByTime(1000));

        expect(onScanned).toHaveBeenCalledTimes(1);
        expect(camera.props.onBarcodeScanned).toBeUndefined();
      });
    });

    describe('torch', () => {
      vaultIt('starts off and toggles the camera light from its button', async () => {
        const { tree } = await renderScannerNextcloudScannerReading();
        expect(camera.props.enableTorch).toBe(false);

        await fireEvent.press(tree.getByLabelText('backup.torchOn'));
        expect(camera.props.enableTorch).toBe(true);

        await fireEvent.press(tree.getByLabelText('backup.torchOff'));
        expect(camera.props.enableTorch).toBe(false);
      });
    });
  });
});

vaultDescribe('nextcloudScannerChrome', () => {
  beforeAll(() => {
    useVariant('expo-camera', 0);
  });

  /**
   * Scenario: the QR scanner draws over the camera feed, or over black when the
   * camera is refused, so its chrome is fixed rather than following the theme.
   *
   * Expected behaviour: the strips over the feed are the scrim, every label and
   * glyph is the white text-on-fill, and the refused camera's glyph is that
   * white at the pressed opacity, which still reads at 4.5:1 on the black.
   */

  /** The ratio of a colour, composited over an opaque ground, to that ground. */

  describe('the scanner chrome over the camera feed', () => {
    beforeEach(() => permit(true));

    it('lays the scrim under the header and the instructions', async () => {
      const tree = await renderScannerNextcloudScannerChrome();

      const strips = grounds(tree).filter((colour) => colour.startsWith('rgba'));
      expect(strips.length).toBeGreaterThanOrEqual(2);
      expect(new Set(strips)).toEqual(new Set([colourTokens.dark.scrim]));
    });

    it('draws every label and glyph in the white text-on-fill', async () => {
      const tree = await renderScannerNextcloudScannerChrome();

      const inks = [
        ...tree
          .UNSAFE_getAllByType(Text)
          .map((node) => StyleSheet.flatten(node.props.style)?.color),
        ...tree.UNSAFE_getAllByType(MaterialCommunityIcons).map((node) => node.props.color),
      ].filter(Boolean);
      expect(inks.length).toBeGreaterThan(3);
      expect(new Set(inks)).toEqual(new Set([darkColors.textOnFill]));
    });
  });

  describe('the scanner with the camera refused', () => {
    beforeEach(() => permit(false));

    it('draws the camera glyph in white at the pressed opacity, at 4.5:1 on its ground', async () => {
      const tree = await renderScannerNextcloudScannerChrome();

      const ground = grounds(tree)[0];
      const glyph = tree
        .UNSAFE_getAllByType(MaterialCommunityIcons)
        .find((node) => node.props.name === 'camera-off');
      const hint = glyph?.props.color as string;

      expect(hint).toBe(colorWithOpacity(darkColors.textOnFill, opacity.pressed));
      expect(contrastOver(hint, ground)).toBeGreaterThanOrEqual(4.5);
    });
  });
});
