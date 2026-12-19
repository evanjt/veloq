/**
 * The developer-only choice of how a section with no typed name reads in the Sections list.
 * A typed name keeps the title in every style; only the unnamed row changes.
 */

import type { SectionArea } from 'veloqrs';
import type { SectionRowStyle } from '@/features/settings';

/** Whether the style puts kind and length in the title slot, with the handle as a tag. */
export function leadsWithCues(style: SectionRowStyle): boolean {
  return style === 'cues' || style === 'grouped';
}

/** Whether the style adds the area and the last ride under the title. */
export function addsContext(style: SectionRowStyle): boolean {
  return style !== 'today';
}

/** The engine's `klass` words the title reads kind from. Anything else reads as plain ground. */
const KINDS = ['climb', 'descent', 'rolling', 'flat', 'loop'] as const;
type SectionKind = (typeof KINDS)[number];

export function sectionKind(klass: string | undefined): SectionKind | null {
  return (KINDS as readonly string[]).includes(klass ?? '') ? (klass as SectionKind) : null;
}

/** A fixed set of invented place names for areas the engine has no shared name for. */
const DEMO_PLACES: readonly [string, ...string[]] = [
  'Harrow Vale',
  'Quillon Ridge',
  'Marlow Fen',
  'Tarn Hollow',
  'Brindle Cross',
  'Ashby Dene',
  'Corran Bay',
  'Wexcombe',
];

/** The area's shared name, else a fixed place name by rank. */
export function areaLabel(area: Pick<SectionArea, 'areaName' | 'areaRank'>): string {
  return area.areaName ?? DEMO_PLACES[area.areaRank % DEMO_PLACES.length] ?? DEMO_PLACES[0];
}

interface AreaGroup<T> {
  /** Area rank, 0 the busiest. */
  rank: number;
  label: string;
  traversals: number;
  sections: number;
  items: T[];
}

/**
 * The rows under region headers, regions ordered by traversals and rows keeping their order
 * within a region. A row the engine placed in no area leads, under no header.
 */
export function groupByArea<T extends { id: string }>(
  items: readonly T[],
  areas: ReadonlyMap<string, SectionArea>
): { unplaced: T[]; groups: AreaGroup<T>[] } {
  const unplaced: T[] = [];
  const byRank = new Map<number, AreaGroup<T>>();
  for (const item of items) {
    const area = areas.get(item.id);
    if (!area) {
      unplaced.push(item);
      continue;
    }
    let group = byRank.get(area.areaRank);
    if (!group) {
      group = {
        rank: area.areaRank,
        label: areaLabel(area),
        traversals: area.areaTraversals,
        sections: area.areaSections,
        items: [],
      };
      byRank.set(area.areaRank, group);
    }
    group.items.push(item);
  }
  return { unplaced, groups: [...byRank.values()].sort((a, b) => a.rank - b.rank) };
}

/** The words of the developer-only styles, in English only. */
export const ROW_STYLE_TEXT = {
  firstBand: 'Half of all traversals',
  lastRidden: (date: string) => `Last ridden ${date}`,
  areaHeader: (area: string, count: number) => `${area}, ${count} sections`,
  /** Kind and length as a title: "1.4 km descent". */
  title: (kind: SectionKind | null, distance: string) => `${distance} ${kind ?? 'section'}`,
};
