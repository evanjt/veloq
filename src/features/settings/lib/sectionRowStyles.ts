/**
 * The developer-only choices for how a section with no typed name reads in the Sections list.
 * The words are English only: they exist to compare the directions and are not shipped.
 */

export const SECTION_ROW_STYLES = ['today', 'context', 'cues', 'grouped'] as const;

export type SectionRowStyle = (typeof SECTION_ROW_STYLES)[number];

export const SECTION_ROW_STYLE_LABEL = 'Section row style';

export const SECTION_ROW_STYLE_NAMES = {
  today: 'Today',
  context: 'A: context line',
  cues: 'B: cues lead',
  grouped: 'C: grouped by area',
} satisfies Record<SectionRowStyle, string>;
