import { useMemo } from 'react';
import { useSectionDetailPerformance } from './useSectionDetailData';

/** One attempt as the section sheet words it: the time and the activity it came from. */
interface PreviewEffort {
  timeSeconds: number;
  activityName: string;
}

interface SectionPreview {
  best: PreviewEffort | null;
  latest: PreviewEffort | null;
}

const NO_PREVIEW: SectionPreview = { best: null, latest: null };

const toEffort = (
  r: { timeSeconds: number; activityName: string } | undefined
): PreviewEffort | null =>
  r ? { timeSeconds: r.timeSeconds, activityName: r.activityName } : null;

/**
 * What a section's map sheet previews of its page: the best and latest attempt, from the read the
 * page makes over every date and the engine's default sport.
 */
export function useSectionPreview(sectionId: string | null): SectionPreview {
  const { data } = useSectionDetailPerformance(sectionId ?? undefined, 0, undefined, !!sectionId);
  return useMemo(
    () =>
      data
        ? { best: toEffort(data.preview.best), latest: toEffort(data.preview.latest) }
        : NO_PREVIEW,
    [data]
  );
}
