// One builder for the contact sheets the capture scripts write: sections of rows of tiles, each
// tile a picture linking to itself at full size, with a caption beneath and, when its capture
// failed, the error in place of the picture.

export interface SheetTile {
  /** The PNG's name beside the sheet. */
  file: string;
  /** One line per entry, shown under the picture. */
  caption: string[];
  /** Replaces the picture when the capture did not produce one. */
  error?: string;
  /** Marks the tile for a page toggle that shows one value at a time. */
  locale?: string;
}

export interface SheetRow {
  label?: string;
  tiles: SheetTile[];
}

export interface SheetSection {
  heading: string;
  rows: SheetRow[];
}

export interface SheetOptions {
  title: string;
  sections: SheetSection[];
  /** Locale codes to offer as a toggle; the first is shown. Omitted, every tile shows. */
  locales?: readonly string[];
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function tileHtml(tile: SheetTile): string {
  const locale = tile.locale ? ` data-locale="${escapeHtml(tile.locale)}"` : '';
  const caption = tile.caption.map((line) => `<div>${escapeHtml(line)}</div>`).join('');
  const body = tile.error
    ? `<pre class="error">${escapeHtml(tile.error)}</pre>`
    : `<a href="${escapeHtml(tile.file)}"><img src="${escapeHtml(tile.file)}" loading="lazy" alt="${escapeHtml(tile.file)}"></a>`;
  return `<figure${locale}>${body}<figcaption>${caption}</figcaption></figure>`;
}

const STYLE = `body { font: 14px system-ui, sans-serif; margin: 1rem; }
.row { display: flex; flex-wrap: wrap; gap: 1rem; }
figure { margin: 0; width: 24rem; }
img { width: 100%; border: 1px solid #8884; }
figcaption { font-size: 12px; overflow-wrap: anywhere; }
.error { white-space: pre-wrap; border: 1px solid #c33; padding: 0.5rem; }
.hidden { display: none; }`;

const TOGGLE = `<script>
function showLocale(code) {
  for (const tile of document.querySelectorAll('figure[data-locale]')) {
    tile.classList.toggle('hidden', tile.dataset.locale !== code);
  }
}
</script>`;

export function contactSheet(options: SheetOptions): string {
  const sections = options.sections
    .map((section) => {
      const rows = section.rows
        .filter((row) => row.tiles.length > 0)
        .map((row) => {
          const label = row.label ? `<h3>${escapeHtml(row.label)}</h3>` : '';
          return `${label}<div class="row">${row.tiles.map(tileHtml).join('')}</div>`;
        })
        .join('');
      return rows ? `<section><h2>${escapeHtml(section.heading)}</h2>${rows}</section>` : '';
    })
    .filter((section) => section !== '')
    .join('\n');
  const locales = options.locales ?? [];
  const toggle =
    locales.length > 0
      ? `<nav>${locales
          .map(
            (code) =>
              `<button type="button" onclick="showLocale('${escapeHtml(code)}')">${escapeHtml(code)}</button>`
          )
          .join(' ')}</nav>\n${TOGGLE}\n<script>showLocale(${JSON.stringify(locales[0])})</script>`
      : '';
  return `<!doctype html>
<meta charset="utf-8">
<title>${escapeHtml(options.title)}</title>
<style>
${STYLE}
</style>
${toggle}
${sections}
`;
}
