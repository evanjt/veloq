// The one legend every chart draws: an entry for each series, step line and
// band it can show, in that order, so a toggle names exactly what is drawn.

export type LegendEntry = {
  /** The name toggled; it is unique within one chart. */
  name: string;
  colour: string;
  kind: 'series' | 'steps' | 'band';
};

export function legendEntries(input: {
  series: readonly { name: string; colour: string }[];
  steps?: { name: string; colour: string } | undefined;
  bands?: readonly { name: string; colour: string }[] | undefined;
}): LegendEntry[] {
  return [
    ...input.series.map((s) => ({ name: s.name, colour: s.colour, kind: 'series' as const })),
    ...(input.steps
      ? [{ name: input.steps.name, colour: input.steps.colour, kind: 'steps' as const }]
      : []),
    ...(input.bands ?? []).map((b) => ({ name: b.name, colour: b.colour, kind: 'band' as const })),
  ];
}

/** A legend names more than one mark; a stacked chart names its one series too, as its parts. */
export function showsLegend(entries: readonly LegendEntry[], stacked: boolean): boolean {
  return entries.length > 1 || (stacked && entries.length > 0);
}
