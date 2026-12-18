// The documentation, built with Starlight at /docs/ of veloq.fit. `build.mjs` puts it beside the
// pages in `static/` and the connect page, so this config describes the docs alone.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';

import { ttfToWoff2 } from '../scripts/lib/woff2.mjs';
import { readBundles } from '../scripts/lib/docsLabels.ts';
import { factsIntegration } from './src/facts.ts';
import { labelsIntegration } from './src/labels.ts';
import { docsVersions } from './versions.mjs';

const SITE = dirname(fileURLToPath(import.meta.url));
const FONTS = join(SITE, '../assets/fonts');

/**
 * The figures pages take by id, read from the tree by `npx tsx scripts/docs-facts.ts`. A page
 * naming a fact the file lacks fails the build.
 */
const FACTS = JSON.parse(readFileSync(join(SITE, 'src/facts.json'), 'utf8'));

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
  base: docsVersions().base,
  trailingSlash: 'always',
  integrations: [
    factsIntegration(FACTS),
    labelsIntegration(readBundles(join(SITE, '..')), join(SITE, '..')),
    starlight({
      title: 'Veloq docs',
      favicon: '/icon.png',
      components: {
        Banner: './src/components/Banner.astro',
        FallbackContentNotice: './src/components/FallbackContentNotice.astro',
        LanguageSelect: './src/components/LanguageSelect.astro',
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
