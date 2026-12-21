import { lifecycle } from '@/shared/app/lifecycleSteps';

import { disconnectAllSensors } from './sensorManager';
import { forgetKnownSensors } from '../store';

/** The sensors feature's part of the library wipe. */
export function registerSensorsLifecycle(): void {
  lifecycle.wipe.parallel.register('sensors-known-sensors', () =>
    Promise.resolve()
      .then(() => disconnectAllSensors())
      .catch(() => {})
      .then(() => forgetKnownSensors())
  );
}
