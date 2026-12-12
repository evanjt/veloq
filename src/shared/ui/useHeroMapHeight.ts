import { useWindowDimensions } from 'react-native';

/**
 * Share of the window the recording detail hero map takes. It matches the map the map sheet leaves
 * visible above itself at its resting stop, so the two screens show the same map height.
 */
export const HERO_MAP_FRACTION = 0.35;

/** Height of a detail hero map, following the window so a rotation resizes it. */
export function useHeroMapHeight(fraction = HERO_MAP_FRACTION): number {
  const { height } = useWindowDimensions();
  return Math.round(height * fraction);
}
