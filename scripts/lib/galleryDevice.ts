// Which attached device a gallery capture may use. Only an emulator or a handset the owner has
// listed as a test handset passes, the rule `device-lock-path.sh` holds the device scripts to, so
// a phone nobody listed receives no command.

export interface AttachedDevice {
  serial: string;
}

export interface DeviceEnvironment {
  ANDROID_SERIAL?: string | undefined;
  /** Serials of test handsets, separated by whitespace. */
  VELOQ_TEST_HANDSETS?: string | undefined;
}

export type DeviceChoice = { serial: string } | { refusal: string };

export function isTestDevice(serial: string, testHandsets: readonly string[]): boolean {
  return serial.startsWith('emulator-') || testHandsets.includes(serial);
}

export function resolveDevice(
  attached: readonly AttachedDevice[],
  env: DeviceEnvironment,
  fileHandsets: readonly string[] = []
): DeviceChoice {
  const requested = env.ANDROID_SERIAL?.trim();
  let serial: string;
  if (requested) {
    if (!attached.some((device) => device.serial === requested)) {
      return { refusal: `${requested} is not attached` };
    }
    serial = requested;
  } else if (attached.length === 1 && attached[0]) {
    serial = attached[0].serial;
  } else if (attached.length === 0) {
    return { refusal: 'no device is attached' };
  } else {
    return {
      refusal: `several devices are attached (${attached.map((d) => d.serial).join(', ')}); set ANDROID_SERIAL`,
    };
  }
  const listed = env.VELOQ_TEST_HANDSETS
    ? env.VELOQ_TEST_HANDSETS.split(/\s+/).filter(Boolean)
    : fileHandsets;
  if (!isTestDevice(serial, listed)) {
    return { refusal: `${serial} is not an emulator or a listed test handset` };
  }
  return { serial };
}
