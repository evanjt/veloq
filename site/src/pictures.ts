/**
 * The Markdown plugin that puts the docs pictures in a page when the docs are built. A paragraph
 * holding only `{{walk ID}}` becomes the walk's light and dark picture with its caption, the taps
 * that reach the screen in the page's language, and one holding only `{{gallery ENTRY VARIANT}}`
 * becomes the gallery's two pictures. No picture is written into a page by hand: the token names
 * what the capture runs drew from the code, and a token with no picture fails the build.
 *
 * The pictures are served from the site's assets folder, which the config publishes at the root
 * of the docs.
 */

import { fileURLToPath } from 'node:url';
import { relative, sep } from 'node:path';

import { pageLocale, resolveLabel, type LabelBundles } from '../../scripts/lib/docsLabels';
import { renderGallery, type GalleryIndex } from './gallery';
import { WALK_TOKEN, isConnectWalk, walkCaption, type Walk, type Walks } from './walks';

/** What the walk capture run recorded for each walk: the light picture and the dark one. */
export type PictureRecords = Record<string, { picture: string; dark?: { picture: string } }>;

/** The folder of a picture in the published assets, from its path in the repository. */
const ASSETS = 'site/src/assets/';

/** A repository picture path as its address under the docs base. */
function address(path: string, base: string): string {
  if (!path.startsWith(ASSETS)) throw new Error(`picture ${path} is outside ${ASSETS}`);
  return `${base}${path.slice(ASSETS.length)}`;
}

function escaped(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

/** The figure for one walk, in the page's language. A walk with no picture throws. */
export function renderWalk(
  id: string,
  walks: Walks,
  records: PictureRecords,
  label: (key: string) => string | undefined,
  base: string
): string {
  const record = Object.hasOwn(records, id) ? records[id] : undefined;
  if (!record) throw new Error(`no picture for walk ${id} in site/src/captures.json`);
  if (!record.dark) throw new Error(`no dark picture for walk ${id} in site/src/captures.json`);
  const caption = escaped(walkCaption(id, walks, label));
  const kind = isConnectWalk(walks[id] as Walk) ? 'connect' : 'app';
  return (
    `<figure class="walk" data-walk="${escaped(id)}" data-kind="${kind}">` +
    `<img class="walk-light" src="${address(record.picture, base)}" alt="${caption}">` +
    `<img class="walk-dark" src="${address(record.dark.picture, base)}" alt="${caption}">` +
    `<figcaption>${caption}</figcaption></figure>`
  );
}

type Node = Readonly<Record<string, unknown>>;

interface VisitorContext {
  fileURL: URL | undefined;
}

const WHOLE_WALK = new RegExp(`^${WALK_TOKEN.source}$`);
const WHOLE_GALLERY = /^\{\{gallery [^}\s]+ [^}\s]+\}\}$/;

/** The text of a paragraph that holds nothing but one text node. */
function onlyText(node: Node): string | undefined {
  const children = node['children'];
  if (!Array.isArray(children) || children.length !== 1) return undefined;
  const child = children[0] as Node;
  return child['type'] === 'text' && typeof child['value'] === 'string'
    ? child['value'].trim()
    : undefined;
}

/**
 * A visitor-form plugin; `root` is the repository root the page paths are taken from, and `base`
 * the docs base the pictures sit under, ending in a slash.
 */
export function picturesPlugin(
  walks: Walks,
  records: PictureRecords,
  gallery: GalleryIndex,
  bundles: LabelBundles,
  root: string,
  base: string
) {
  return {
    name: 'veloq-pictures',
    paragraph: (node: Node, context: VisitorContext): Node | undefined => {
      const text = onlyText(node);
      if (text === undefined || !(WHOLE_WALK.test(text) || WHOLE_GALLERY.test(text))) {
        return undefined;
      }
      if (!context.fileURL) throw new Error('the docs pictures need the page file');
      const path = relative(root, fileURLToPath(context.fileURL)).split(sep).join('/');
      const locale = pageLocale(path);
      const walk = WHOLE_WALK.exec(text);
      const value = walk
        ? renderWalk(
            walk[1] ?? '',
            walks,
            records,
            (key) => resolveLabel(key, locale, bundles),
            base
          )
        : renderGallery(text, gallery, `${base}gallery`);
      return { type: 'html', value };
    },
  };
}

interface ProcessorConfig {
  markdown?: { processor?: { name?: string; options?: { mdastPlugins?: unknown[] } } };
}

/** The integration that adds the pictures plugin to the configured Markdown processor. */
export function picturesIntegration(plugin: ReturnType<typeof picturesPlugin>) {
  return {
    name: 'veloq-pictures',
    hooks: {
      'astro:config:setup': ({ config }: { config: ProcessorConfig }) => {
        const plugins = config.markdown?.processor?.options?.mdastPlugins;
        if (!Array.isArray(plugins)) {
          throw new Error('the docs pictures need a Markdown processor that takes visitor plugins');
        }
        plugins.push(plugin);
      },
    },
  };
}
