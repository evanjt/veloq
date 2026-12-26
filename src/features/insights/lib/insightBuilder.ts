import type { RoutePath } from '@/shared/app/navigation';
/**
 * Canonical insight builder.
 *
 * Every category generator used to duplicate this helper with slightly
 * different optional-field lists. A minimal copy could silently drop fields
 * like `subtitle` or `confidence`. This version allows every optional field
 * that any generator currently uses.
 */

import type { Insight, InsightMeta, InsightMethodology, InsightSupportingData } from '../types';
import type { InsightTone } from '@/theme';

interface InsightFields {
  id: string;
  category: Insight['category'];
  priority: Insight['priority'];
  icon: string;
  iconTone: InsightTone;
  title: string;
  subtitle?: string;
  /** The row's one sentence, required so no generator leaves its row empty. */
  line: string;
  body?: string;
  navigationTarget?: RoutePath;
  timestamp: number;
  /**
   * Required, and `null` is a real answer: a generator either counts the
   * population behind its claim or says it has none. Optional here is what let
   * thirteen of fifteen emit sites leave it out and take a flat default.
   */
  confidence: number | null;
  supportingData?: InsightSupportingData;
  methodology?: InsightMethodology;
  /**
   * Optional structured metadata the list and the sheet read: the section the
   * card is about, which its ranking factors are joined on, and the reading a
   * stale record restates. The engine ranks the cards before they are worded,
   * so nothing here decides whether or where a card shows.
   */
  meta?: InsightMeta;
}

/** Build an Insight with `isNew: false` default. */
export function makeInsight(fields: InsightFields): Insight {
  return { ...fields, isNew: false } as Insight;
}
