import { useActivityDetailData } from './useActivityDetailData';

interface ActivityPreview {
  records: { sectionName: string; timeSeconds: number }[];
}

const NO_PREVIEW: ActivityPreview = { records: [] };

/**
 * What an activity's map sheet previews of its page: the sections where it holds the record and
 * its time on each, as the engine's read of the page names them.
 */
export function useActivityPreview(activityId: string | null): ActivityPreview {
  const { data } = useActivityDetailData(activityId ?? undefined, activityId !== null);
  return data?.preview ?? NO_PREVIEW;
}
