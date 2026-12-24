/**
 * The docs' translations, and the checks that hold each one to the English page it was made from.
 *
 * A translated page sits in its language's folder under the pages folder, at the path of its
 * English page: `de/start-here/ways-in.md` translates `start-here/ways-in.md`. A page with no
 * translation is shown in English with a notice, so `missingTranslations` lists the basic pages
 * (every page outside an `advanced` folder) a language has not got yet.
 *
 * A translation records the English it was made from as `translatedFrom` in its front matter: the
 * hash git gives the English file, which is the same on every machine and survives a rewrite of
 * history, and which `git hash-object <english page>` prints. `behindTranslations` lists the pages
 * whose English file has changed since, for a person to translate again, and the record is written
 * anew when the page is.
 *
 * A translation keeps what the build fills in: the facts, labels, pictures and charts the English
 * page names, and its claims, which are the proof of what the page says and not prose. A label is
 * never typed out in a language's words, since the build takes it from the app's own wording.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { load as loadYaml } from 'js-yaml';

import { DOCS_LABEL_LOCALE, readPages, type DocPage } from './docsLabels';
import { PAGES_DIR } from './docsFacts';

/** The front matter key that holds the record. */
export const TRANSLATED_FROM = 'translatedFrom';

/** A `{{kind rest}}` token a page names: a fact, a label, a walk, a gallery picture or a chart. */
const TOKEN = /\{\{[a-z]+ [^}]*\}\}/g;

/** The hash git gives a file with this text, as `git hash-object` prints it. */
export function englishBlobHash(text: string): string {
  const bytes = Buffer.from(text, 'utf8');
  return createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
}

/** The language a page is in, from its folder, and the path of the English page it translates. */
function split(path: string): { language: string; english: string } | undefined {
  const prefix = `${PAGES_DIR}/`;
  if (!path.startsWith(prefix)) return undefined;
  const within = path.slice(prefix.length);
  const slash = within.indexOf('/');
  const language = slash === -1 ? '' : within.slice(0, slash);
  if (!Object.hasOwn(DOCS_LABEL_LOCALE, language)) return undefined;
  return { language, english: `${prefix}${within.slice(slash + 1)}` };
}

/** A page's front matter as a table; empty when it has none. */
function front(text: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return {};
  const value = loadYaml(match[1] ?? '');
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function tokens(body: string): string[] {
  return [...new Set(body.match(TOKEN) ?? [])].sort();
}

/** The pages in a language's folder, each with the English page it translates. */
function translations(root: string): { page: DocPage; language: string; english: string }[] {
  const out: { page: DocPage; language: string; english: string }[] = [];
  for (const page of readPages(root)) {
    const parts = split(page.path);
    if (parts) out.push({ page, ...parts });
  }
  return out;
}

/**
 * The English pages that a language has no page for: the basic pages, outside `advanced` folders,
 * or with `advanced` the pages inside them.
 */
export function missingTranslations(root: string, language: string, advanced = false): string[] {
  const pages = readPages(root);
  const have = new Set(pages.map((page) => page.path));
  return pages
    .filter((page) => split(page.path) === undefined)
    .filter((page) => page.path.includes('/advanced/') === advanced)
    .map((page) => page.path)
    .filter((path) => !have.has(path.replace(`${PAGES_DIR}/`, `${PAGES_DIR}/${language}/`)));
}

/** The translated pages whose English page has changed since the hash they record. */
export function behindTranslations(root: string): string[] {
  const behind: string[] = [];
  for (const { page, english } of translations(root)) {
    const file = join(root, english);
    const recorded = front(page.body)[TRANSLATED_FROM];
    if (typeof recorded !== 'string' || !existsSync(file)) continue;
    if (recorded !== englishBlobHash(readFileSync(file, 'utf8'))) behind.push(page.path);
  }
  return behind;
}

/** Everything wrong between each translated page and the English page it was made from. */
export function translationProblems(root: string): string[] {
  const problems: string[] = [];
  for (const { page, english } of translations(root)) {
    const file = join(root, english);
    if (!existsSync(file)) {
      problems.push(`${page.path}: has no English page at ${english}`);
      continue;
    }
    const source = readFileSync(file, 'utf8');
    const own = front(page.body);
    if (typeof own[TRANSLATED_FROM] !== 'string' || own[TRANSLATED_FROM] === '') {
      problems.push(
        `${page.path}: records no ${TRANSLATED_FROM}, the hash of the English page it was made from`
      );
    }
    const wanted = tokens(source);
    const written = tokens(page.body);
    for (const token of wanted.filter((token) => !written.includes(token))) {
      problems.push(`${page.path}: lacks ${token}`);
    }
    for (const token of written.filter((token) => !wanted.includes(token))) {
      problems.push(`${page.path}: adds ${token}, which the English page does not name`);
    }
    if (JSON.stringify(own.claims ?? null) !== JSON.stringify(front(source).claims ?? null)) {
      problems.push(`${page.path}: its claims are not the English page's`);
    }
  }
  return problems;
}
