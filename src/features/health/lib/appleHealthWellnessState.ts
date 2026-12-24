import { getSetting, removeSetting, setSetting } from '@/shared/storage';
import { safeJsonParse } from '@/shared/validation/validation';
import type { AppleWellnessStore } from './appleHealthWellness';
import type { WellnessZoneRun } from './platformWellness';

// A new key reads every day once more, so a corrected platform sleep total replaces a stored one.
const SINCE_KEY = 'apple_health.wellness_nights_from';
const OLDEST_KEY = 'apple_health.wellness_oldest';
const ENABLED_KEY = 'apple_health.wellness_enabled';
const ZONES_KEY = 'apple_health.wellness_zones';

function isZoneRun(run: unknown): run is WellnessZoneRun {
  const r = run as Partial<WellnessZoneRun> | null;
  return (
    typeof r?.from === 'string' &&
    typeof r.to === 'string' &&
    typeof r.utcOffsetSecs === 'number' &&
    Number.isFinite(r.utcOffsetSecs)
  );
}

/**
 * Where the Apple Health wellness read stands: whether the athlete turned it
 * on for the source, the first day not yet read, and the zone each day read
 * was cut by. All are held in the engine's settings, which a wipe keeps, so
 * the wipe forgets them by name.
 */
export const appleWellnessStore: AppleWellnessStore & {
  isEnabled(): Promise<boolean>;
  /** Resolves false when turning it on could not be stored. */
  setEnabled(on: boolean): Promise<boolean | void>;
  /** Forget the watermark, the held zones and the switch. */
  clear(): Promise<void>;
  /** Forget the watermark and the oldest readings, keeping the switch, so the next read starts over. */
  restart(): Promise<void>;
} = {
  load: () => getSetting(SINCE_KEY),
  save: (day) => setSetting(SINCE_KEY, day),
  loadZones: async () => {
    const parsed = safeJsonParse<unknown>(await getSetting(ZONES_KEY), null);
    return Array.isArray(parsed) ? parsed.filter(isZoneRun) : null;
  },
  saveZones: (runs) => setSetting(ZONES_KEY, JSON.stringify(runs)),
  isEnabled: async () => (await getSetting(ENABLED_KEY)) === 'true',
  setEnabled: (on) => (on ? setSetting(ENABLED_KEY, 'true') : removeSetting(ENABLED_KEY)),
  loadOldest: async () => {
    const stored = safeJsonParse<Record<string, number> | null>(await getSetting(OLDEST_KEY), null);
    return stored && typeof stored === 'object' ? stored : null;
  },
  saveOldest: (oldest) => setSetting(OLDEST_KEY, JSON.stringify(oldest)),
  restart: async () => {
    await removeSetting(SINCE_KEY);
    await removeSetting(OLDEST_KEY);
  },
  clear: async () => {
    await removeSetting(SINCE_KEY);
    await removeSetting(OLDEST_KEY);
    await removeSetting(ZONES_KEY);
    await removeSetting(ENABLED_KEY);
  },
};
