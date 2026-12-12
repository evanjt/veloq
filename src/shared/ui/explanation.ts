/** One line of an explanation: an optional name in bold, then what it means. */
export interface ExplanationRow {
  key: string;
  label?: string | undefined;
  text: string;
  /** The colour the screen draws this metric in, as a dot before the line. */
  dotColor?: string | undefined;
}

export interface ExplanationLink {
  key: string;
  label: string;
  url: string;
}

/** How a screen's numbers are found and what each kind means, with further reading. */
export interface Explanation {
  title: string;
  rows: readonly ExplanationRow[];
  /** Further reading, under a heading of its own below the rows, each a page outside the app. */
  links?: { heading: string; items: readonly ExplanationLink[] } | undefined;
}
