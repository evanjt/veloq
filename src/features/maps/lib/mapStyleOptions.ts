import type { MapStyleChoice } from '../components/mapStyles';

/** The map styles an athlete can name, in the order every menu lists them. */
export const MAP_STYLE_OPTIONS: readonly {
  key: MapStyleChoice;
  icon: 'white-balance-sunny' | 'weather-night' | 'satellite-variant' | 'auto-fix';
  systemIcon: 'sun.max' | 'moon' | 'globe.americas' | 'sparkles';
  labelKey: 'settings.light' | 'settings.dark' | 'settings.satellite' | 'settings.smartSatellite';
}[] = [
  { key: 'light', icon: 'white-balance-sunny', systemIcon: 'sun.max', labelKey: 'settings.light' },
  { key: 'dark', icon: 'weather-night', systemIcon: 'moon', labelKey: 'settings.dark' },
  {
    key: 'satellite',
    icon: 'satellite-variant',
    systemIcon: 'globe.americas',
    labelKey: 'settings.satellite',
  },
  {
    key: 'smart',
    icon: 'auto-fix',
    systemIcon: 'sparkles',
    labelKey: 'settings.smartSatellite',
  },
];
