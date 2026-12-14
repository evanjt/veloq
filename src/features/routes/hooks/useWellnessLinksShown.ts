import { useExperimental } from '@/features/settings/light';
import { useHasWellnessSource } from '@/features/wellness';

/**
 * Whether the sections list offers the wellness link chip and marks its rows:
 * only while the correlation card does, which is behind its experimental
 * switch and needs a source that serves wellness.
 */
export function useWellnessLinksShown(): boolean {
  const switchedOn = useExperimental('sectionCorrelations');
  const hasSource = useHasWellnessSource();
  return switchedOn && hasSource;
}
