import { lifecycle } from '@/shared/app/lifecycleSteps';

import { resetWidgetSnapshot } from './widgetBridge';

/** The home feature's part of the library wipe. */
export function registerHomeLifecycle(): void {
  // After the engine wipe, so no refresh can write the previous library back
  // once the snapshot is gone.
  lifecycle.wipe.afterwards.register('home-widget-snapshot', () => resetWidgetSnapshot(), 40);
}
