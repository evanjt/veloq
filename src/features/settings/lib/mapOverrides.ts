import type { TFunction } from 'i18next';
import { SPORT_FAMILY_MEMBERS } from '@/shared/activity/sportCategories';
import { toActivityType } from '@/types';
import type { MapPreferences } from '../stores/MapPreferencesContext';
import { groupStyleState, groupTerrainState } from './mapStyleGroupState';

/** The label key of each 3D mode, the one owner of those words. */
export const TERRAIN_LABELS = {
  off: 'settings.terrain3DOff',
  smart: 'settings.terrain3DSmart',
  always: 'settings.terrain3DAlways',
} as const;

/**
 * How many choices leave the defaults: the Explore Map style and each sport family whose
 * style or 3D mode differs from the default style and the global mode.
 */
export function countMapOverrides(
  prefs: Pick<
    MapPreferences,
    'globalMapStyle' | 'activityTypeStyles' | 'terrain3DMode' | 'terrain3DModeByType'
  >
): number {
  let count = prefs.globalMapStyle ? 1 : 0;
  for (const members of Object.values(SPORT_FAMILY_MEMBERS)) {
    const types = members.map(toActivityType);
    const style = groupStyleState(types, prefs.activityTypeStyles);
    const terrain = groupTerrainState(types, prefs.terrain3DModeByType, prefs.terrain3DMode);
    const styleSet = style.mixed || style.value !== 'default';
    const terrainSet = terrain.mixed || terrain.value !== prefs.terrain3DMode;
    if (styleSet || terrainSet) count += 1;
  }
  return count;
}

/** Whether any style choice, the default, a sport or the Explore Map, is smart. */
export function anyChoiceIsSmart(
  prefs: Pick<MapPreferences, 'defaultStyle' | 'globalMapStyle' | 'activityTypeStyles'>
): boolean {
  return (
    prefs.defaultStyle === 'smart' ||
    prefs.globalMapStyle === 'smart' ||
    Object.values(prefs.activityTypeStyles).includes('smart')
  );
}

/** The settings hub line for Maps: the default style, then the 3D mode as the Maps screen words it. */
export function mapsHubSubtitle(
  t: TFunction,
  prefs: Pick<MapPreferences, 'defaultStyle' | 'terrain3DMode'>
): string {
  const mode = t(TERRAIN_LABELS[prefs.terrain3DMode] as never);
  const style = prefs.defaultStyle === 'smart' ? 'smartSatellite' : prefs.defaultStyle;
  return `${t(`settings.${style}` as never)}, ${t('settings.terrain3DMode' as never, { mode })}`;
}
