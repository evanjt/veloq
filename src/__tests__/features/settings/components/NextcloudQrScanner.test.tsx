import { AppState, Linking } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { useCameraPermissions } from 'expo-camera';
import { NextcloudQrScanner } from '@/features/settings/components/NextcloudQrScanner';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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
  });
});
