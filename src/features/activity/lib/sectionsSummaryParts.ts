/** The engine's standing counts over one activity's sections, one per card. */
export interface SectionsSummaryCounts {
  total: number;
  prs: number;
  faster: number;
  slower: number;
  /** Whether detection has changed a section of the activity, `pending` until it has looked. */
  changeState: 'pending' | 'unchanged' | 'changed';
  /** The sections a change names, each once. */
  changed: number;
}

type SectionsSummaryKind =
  'total' | 'prs' | 'faster' | 'slower' | 'changed' | 'unchanged' | 'checking';

interface SectionsSummaryPart {
  kind: SectionsSummaryKind;
  n: number;
}

/**
 * The parts of the Sections tab's summary line, in reading order. A part whose
 * count is zero is left out, but the last says whether a section changed, or that
 * the check has not finished.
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
  if (counts.changeState === 'changed') add('changed', counts.changed);
  else if (counts.changeState === 'unchanged') parts.push({ kind: 'unchanged', n: 0 });
  else parts.push({ kind: 'checking', n: 0 });
  return parts;
}
