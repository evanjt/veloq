import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { FfiLayoutBlock } from 'veloqrs';
import { layoutBlockLabels } from '@/shared/app/layoutBlockLabels';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import {
  ACTIVITY_LAYOUT_SCREEN,
  activityLaneLabels,
  editableActivityBlocks,
} from '../lib/activityLayout';
import type { ChartConfig, ChartTypeId } from '../lib/chartConfig';

interface ActivityLayoutEditorOptions {
  /** The chart configs the lanes are named by, for this sport and cadence unit. */
  configs: Record<ChartTypeId, ChartConfig>;
  /** Runs after the editor saved, so the screen reads the layout again. */
  onChanged?: (() => void) | undefined;
}

/**
 * The one way into the activity layout editor, from the overflow menu and the footer under the
 * charts. The caller passes the blocks it is showing, so a lane toggled on the charts is not saved
 * back over with an older choice.
 */
export function useActivityLayoutEditor({ configs, onChanged }: ActivityLayoutEditorOptions) {
  const { t } = useTranslation();
  return useCallback(
    (blocks: readonly FfiLayoutBlock[]) =>
      openLayoutSheet({
        screen: ACTIVITY_LAYOUT_SCREEN,
        title: t('layout.editTitle'),
        blocks: editableActivityBlocks(blocks),
        labels: layoutBlockLabels(ACTIVITY_LAYOUT_SCREEN, t, activityLaneLabels(configs, t)),
      }).then((changed) => {
        if (changed) onChanged?.();
      }),
    [configs, t, onChanged]
  );
}
