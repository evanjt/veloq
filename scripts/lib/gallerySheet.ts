// The gallery contact sheet: the manifest a capture run wrote, laid out by entry, then variant,
// with the theme and scale columns of each variant in order and a locale toggle.

import { contactSheet, type SheetRow, type SheetSection } from './contactSheet';

export interface GalleryRecord {
  file: string;
  annotatedFile?: string;
  id: string;
  variant: string;
  theme: string;
  scale: number;
  locale: string;
  source: string;
  error?: string;
}

export interface GalleryManifest {
  run: string;
  done: boolean;
  records: GalleryRecord[];
}

/** Insertion-ordered grouping. */
function group<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = groups.get(k);
    if (list) list.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

export function gallerySheet(manifest: GalleryManifest, entries?: readonly string[]): string {
  const records = entries
    ? manifest.records.filter((record) => entries.includes(record.id))
    : manifest.records;
  const locales = [...new Set(records.map((record) => record.locale))];
  const sections: SheetSection[] = [];
  for (const [id, ofEntry] of group(records, (r) => r.id)) {
    const rows: SheetRow[] = [];
    for (const [variant, ofVariant] of group(ofEntry, (r) => r.variant)) {
      rows.push({
        label: variant,
        tiles: ofVariant.map((r) => ({
          file: r.file,
          ...(r.annotatedFile ? { annotatedFile: r.annotatedFile } : {}),
          locale: r.locale,
          ...(r.error ? { error: r.error } : {}),
          caption: [
            `${r.id} / ${r.variant}`,
            `${r.theme} x${r.scale} ${r.locale}`,
            `source ${r.source}`,
          ],
        })),
      });
    }
    sections.push({ heading: id, rows });
  }
  return contactSheet({ title: `Gallery ${manifest.run}`, sections, locales });
}
