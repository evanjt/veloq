/**
 * Registers each feature's steps for sign-out, sign-in, the library wipe and the
 * storage figures. `src/shared` runs those steps and names no feature, so
 * nothing runs them until this module has loaded: the root layout imports it
 * before the first sign-out or wipe can happen. Each registration is a module of
 * its own, so loading one pulls in nothing of the feature's screens.
 */
import { registerAuthLifecycle } from '@/features/auth/lib/lifecycleRegistration';
import { registerHealthLifecycle } from '@/features/health/lib/lifecycleRegistration';
import { registerHomeLifecycle } from '@/features/home/lib/lifecycleRegistration';
import { registerInsightsLifecycle } from '@/features/insights/lib/lifecycleRegistration';
import { registerMapsLifecycle } from '@/features/maps/lib/lifecycleRegistration';
import { registerRecordingLifecycle } from '@/features/recording/lib/lifecycleRegistration';
import { registerRoutesLifecycle } from '@/features/routes/lib/lifecycleRegistration';
import { registerSensorsLifecycle } from '@/features/sensors/lib/lifecycleRegistration';
import { registerSettingsLifecycle } from '@/features/settings/lib/lifecycleRegistration';

registerAuthLifecycle();
registerHealthLifecycle();
registerHomeLifecycle();
registerInsightsLifecycle();
registerMapsLifecycle();
registerRecordingLifecycle();
registerRoutesLifecycle();
registerSensorsLifecycle();
registerSettingsLifecycle();
