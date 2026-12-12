import { useCallback, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';

import { useTextScaleColumns } from '@/shared/ui/useLargeText';

import {
  recordingColumnLayout,
  TILE_COLUMNS,
  TILE_ROW_MIN,
  tileModeOf,
} from '../lib/recordingColumnLayout';

function useMeasuredHeight(): [number | null, (event: LayoutChangeEvent) => void] {
  const [height, setHeight] = useState<number | null>(null);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    setHeight((prev) => (prev === next ? prev : next));
  }, []);
  return [height, onLayout];
}

interface ColumnLayoutArgs {
  /** The mode the screen is in; anything but GPS has no map. */
  mode: string;
  /** How many data fields the tiles show. */
  fieldCount: number;
  /** Whether the athlete collapsed the map in this mode. */
  mapCollapsed: boolean;
}

/**
 * Measures the recording screen's top region and its head, and lays out the
 * map and the tile rows through `recordingColumnLayout`. The tile block's
 * height comes from the row count and the row height, never from a measure of
 * the tiles, so the tiles cannot feed back into the layout. Until the region is
 * measured the map height is null and the map fills what is left by flex.
 */
export function useRecordingColumnLayout({ mode, fieldCount, mapCollapsed }: ColumnLayoutArgs) {
  const [regionHeight, onRegionLayout] = useMeasuredHeight();
  const [headHeight, onHeadLayout] = useMeasuredHeight();
  const columns = useTextScaleColumns(TILE_COLUMNS);

  if (regionHeight === null) {
    return {
      mapHeight: null,
      tileRowHeight: TILE_ROW_MIN,
      scrolls: false,
      onRegionLayout,
      onHeadLayout,
    };
  }
  const layout = recordingColumnLayout({
    regionHeight,
    headHeight: headHeight ?? 0,
    tileRows: Math.ceil(fieldCount / columns),
    tileRowMin: TILE_ROW_MIN,
    mode: tileModeOf(mode),
    mapCollapsed,
  });
  return { ...layout, onRegionLayout, onHeadLayout };
}
