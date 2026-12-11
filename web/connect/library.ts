// The connect page's Library area: the sections it lists on the left, where each lives and which
// one an address shows. Pure, so a test drives it without a browser.
//
// Every section but Recordings sits under `#/library/<section>`. Recordings keeps its own
// addresses and renders inside the same frame, marking the Library entry.

import type { ParseKeys } from 'i18next';

/** A Library section the page lists on the left. */
export type LibrarySection = { section: string; title: ParseKeys; href: string };

/** The section `#/library` opens. */
export const LIBRARY_FIRST = 'status';

/** The sections in the site map's order. */
export const LIBRARY_SECTIONS: readonly LibrarySection[] = [
  { section: 'status', title: 'connectPage.libraryPage.status', href: '#/library/status' },
  { section: 'sources', title: 'connectPage.libraryPage.sources', href: '#/library/sources' },
  { section: 'recordings', title: 'connectPage.recordings.heading', href: '#/recordings' },
  { section: 'import', title: 'connectPage.libraryPage.import', href: '#/library/import' },
  { section: 'export', title: 'connectPage.libraryPage.export', href: '#/library/export' },
  { section: 'backup', title: 'connectPage.libraryPage.backup', href: '#/library/backup' },
];

/** The sections an address under `#/library` may name; Recordings has its own address. */
export const LIBRARY_PAGE_SECTIONS: ReadonlySet<string> = new Set(
  LIBRARY_SECTIONS.filter((entry) => entry.section !== 'recordings').map((entry) => entry.section)
);

/** The address of the import section, which every entry point to importing opens. */
export const IMPORT_EXPORT_HREF = '#/library/import';

/** The address of the export section, which every entry point to exporting opens. */
export const EXPORT_HREF = '#/library/export';

/** The section an address shows: the one it names, or the first when it names none. */
export function shownLibrarySection(id: string | null): string {
  return id || LIBRARY_FIRST;
}
