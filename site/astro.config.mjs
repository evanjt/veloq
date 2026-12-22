// The documentation, built with Starlight at /docs/ of veloq.fit. `build.mjs` puts it beside the
// pages in `static/` and the connect page, so this config describes the docs alone.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';

import { ttfToWoff2 } from '../scripts/lib/woff2.mjs';
import { readDiagrams } from '../scripts/lib/docsDiagrams.ts';
import { readBundles } from '../scripts/lib/docsLabels.ts';
import { devSiteIntegration } from './src/devAddress.ts';
import { diagramsIntegration } from './src/diagrams.ts';
import { factsIntegration } from './src/facts.ts';
import { labelsIntegration } from './src/labels.ts';
import { picturesIntegration, picturesPlugin } from './src/pictures.ts';
import { docsVersions } from './versions.mjs';

const SITE = dirname(fileURLToPath(import.meta.url));
const FONTS = join(SITE, '../assets/fonts');

/**
 * The figures pages take by id, read from the tree by `npx tsx scripts/docs-facts.ts`. A page
 * naming a fact the file lacks fails the build.
 */
const FACTS = JSON.parse(readFileSync(join(SITE, 'src/facts.json'), 'utf8'));

/** The flow charts pages name with `{{diagram ID}}`, and their strings in each language. */
const DIAGRAMS = readDiagrams(join(SITE, '..'));

/** A JSON file of the site, or an empty table when the file is not there yet. */
function table(name) {
  const file = join(SITE, 'src', name);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

/**
 * The site's languages, the app's own eleven, by the address each one takes under /docs/. English
 * is the root. A page missing in a language is shown in English with a notice saying so.
 */
export const DOCS_LOCALES = {
  root: { label: 'English', lang: 'en' },
  da: { label: 'Dansk', lang: 'da' },
  de: { label: 'Deutsch', lang: 'de' },
  es: { label: 'Español', lang: 'es' },
  fr: { label: 'Français', lang: 'fr' },
  it: { label: 'Italiano', lang: 'it' },
  nl: { label: 'Nederlands', lang: 'nl' },
  pl: { label: 'Polski', lang: 'pl' },
  pt: { label: 'Português (Brasil)', lang: 'pt-BR' },
  ja: { label: '日本語', lang: 'ja' },
  zh: { label: '简体中文', lang: 'zh-CN' },
};

/**
 * The token stylesheet names each face as WOFF2 beside the app's TrueType file, as the connect
 * page's build expects. Here each is encoded once into the build's cache, and the stylesheet's
 * address for it is pointed there.
 */
function fontFaces() {
  const cache = join(SITE, 'node_modules/.cache/veloq-faces');
  mkdirSync(cache, { recursive: true });
  for (const face of ['Manrope-Regular', 'Manrope-SemiBold', 'Manrope-Bold']) {
    writeFileSync(
      join(cache, `${face}.woff2`),
      ttfToWoff2(readFileSync(join(FONTS, `${face}.ttf`)))
    );
  }
  return { find: /^(?:\.\.\/)+assets\/fonts\/([^/]+\.woff2)$/, replacement: `${cache}/$1` };
}

export default defineConfig({
  site: 'https://veloq.fit',
  // The walk and gallery pictures, served under the docs base as they are named in the captures.
  publicDir: join(SITE, 'src/assets'),
  base: docsVersions().base,
  trailingSlash: 'always',
  integrations: [
    devSiteIntegration(
      join(SITE, 'static'),
      join(SITE, 'src/content/docs'),
      docsVersions().base,
      Object.keys(DOCS_LOCALES).filter((key) => key !== 'root')
    ),
    factsIntegration(FACTS),
    labelsIntegration(readBundles(join(SITE, '..')), join(SITE, '..')),
    diagramsIntegration(
      DIAGRAMS.diagrams,
      DIAGRAMS.texts,
      FACTS,
      Object.keys(DOCS_LOCALES).filter((key) => key !== 'root'),
      join(SITE, '..')
    ),
    picturesIntegration(
      picturesPlugin(
        table('walks.json'),
        table('captures.json'),
        table('gallery.json'),
        readBundles(join(SITE, '..')),
        join(SITE, '..'),
        docsVersions().base.endsWith('/') ? docsVersions().base : `${docsVersions().base}/`
      )
    ),
    starlight({
      title: 'Veloq docs',
      // Starlight puts the base in front of this; the build copies static/icon.png there and the dev
      // server answers it from static/ (src/devAddress.ts).
      favicon: '/icon.png',
      components: {
        Banner: './src/components/Banner.astro',
        FallbackContentNotice: './src/components/FallbackContentNotice.astro',
        LanguageSelect: './src/components/LanguageSelect.astro',
        ThemeProvider: './src/components/ThemeProvider.astro',
      },
      defaultLocale: 'root',
      locales: DOCS_LOCALES,
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/evanjt/veloq' }],
      customCss: ['./src/styles/veloq.css'],
      lastUpdated: false,
      pagination: false,
    }),
  ],
  vite: {
    resolve: { alias: [fontFaces()] },
  },
});
