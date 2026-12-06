import type React from 'react';

/** One fixture of a component: a name and the props it is drawn with. */
export interface GalleryVariant<P> {
  /** Kebab-case, unique within its entry; it appears in the route's query. */
  name: string;
  props: P;
}

export interface GalleryEntry<P = never> {
  /** Kebab-case and unique across the registry. */
  id: string;
  title: string;
  /** The component's file, relative to the `veloq/` directory. */
  source: string;
  /** What the sheet caption says beside the entry, where a fixture stands in for the live view. */
  note?: string;
  render: (props: P) => React.ReactElement;
  variants: readonly GalleryVariant<P>[];
}
