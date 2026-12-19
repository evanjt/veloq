import { useEffect, useMemo } from 'react';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { sections, type SectionArea } from 'veloqrs';
import { useDebugStore, type SectionRowStyle } from '@/features/settings';

/**
 * The style in force for the Sections list. A release build is always today's row; a development
 * build reads the developer's choice.
 */
export function useSectionRowStyle(): SectionRowStyle {
  const style = useDebugStore((s) => s.sectionRowStyle);
  useEffect(() => {
    if (__DEV__) void useDebugStore.getState().loadSectionRowStyle();
  }, []);
  return __DEV__ ? style : 'today';
}

const NO_AREAS: ReadonlyMap<string, SectionArea> = new Map();

/**
 * The engine's area read for the page's sections, by id. It reads only under a style that draws
 * area, so today's row makes no extra call. `ids` is the page's own list: a new page is a new array.
 */
export function useSectionAreas(
  ids: readonly string[],
  style: SectionRowStyle
): ReadonlyMap<string, SectionArea> {
  const read = useEngineRead(['sections']);
  return useMemo(
    () =>
      style === 'today' || ids.length === 0
        ? NO_AREAS
        : new Map(read(() => sections.getSectionAreas([...ids])).map((a) => [a.sectionId, a])),
    [ids, style, read]
  );
}
