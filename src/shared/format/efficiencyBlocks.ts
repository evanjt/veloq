/**
 * The two blocks of efforts a heart rate comparison set against each other, carried between
 * the card that states the comparison and the page that draws the efforts. The engine fixes
 * the blocks, so the page marks the bounds it was given and never works them out again.
 */

export interface ComparedBlocks {
  /** Epoch seconds of the oldest effort of the earlier block. */
  baselineFrom: number;
  /** Epoch seconds of the oldest effort of the recent block, where the earlier one ends. */
  recentFrom: number;
}

/** The query string a link to the page carries, with its leading `?`. */
export function comparedBlocksQuery({ baselineFrom, recentFrom }: ComparedBlocks): string {
  return `?baselineFrom=${Math.round(baselineFrom)}&recentFrom=${Math.round(recentFrom)}`;
}

/** The blocks a page was opened with, or none when either bound is absent or not a time. */
export function parseComparedBlocks(
  baselineFrom: string | undefined,
  recentFrom: string | undefined
): ComparedBlocks | undefined {
  if (!baselineFrom || !recentFrom) return undefined;
  const baseline = Number(baselineFrom);
  const recent = Number(recentFrom);
  if (!Number.isFinite(baseline) || !Number.isFinite(recent) || baseline > recent) {
    return undefined;
  }
  return { baselineFrom: baseline, recentFrom: recent };
}
