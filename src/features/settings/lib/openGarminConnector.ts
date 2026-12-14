import { navigateTo } from '@/shared/app/navigation';

/**
 * Opens the Garmin connector over the current screen. Every row that adds Garmin to
 * a library calls this, so the library keeps its sources and its session.
 */
export function openGarminConnector(): void {
  navigateTo('/garmin-connector');
}
