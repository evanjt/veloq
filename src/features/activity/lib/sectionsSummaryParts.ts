/** The engine's standing counts over one activity's sections, one per card. */
export interface SectionsSummaryCounts {
  total: number;
  prs: number;
  faster: number;
  slower: number;
}

type SectionsSummaryKind = 'total' | 'prs' | 'faster' | 'slower';

interface SectionsSummaryPart {
  kind: SectionsSummaryKind;
  n: number;
}

/**
 * The parts of the Sections tab's summary line, in reading order. A part whose
 * count is zero is left out, and an activity with no sections has no line.
 */
export function sectionsSummaryParts(counts: SectionsSummaryCounts): SectionsSummaryPart[] {
  const parts: SectionsSummaryPart[] = [];
  const add = (kind: SectionsSummaryKind, n: number) => {
    if (n > 0) parts.push({ kind, n });
  };
  add('total', counts.total);
  add('prs', counts.prs);
  add('faster', counts.faster);
  add('slower', counts.slower);
  return parts;
}
