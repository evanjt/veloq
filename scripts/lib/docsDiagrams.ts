/**
 * The check that holds the docs' flow charts together: every `{{diagram ID}}` a page names is
 * defined, every string a chart needs is in the English file, no language file carries a string no
 * chart uses, and every figure a string names is in the facts. The charts and their rendering are
 * in site/src/diagrams.ts.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DIAGRAM_REFERENCE,
  DIAGRAM_TEXT_DIR,
  DIAGRAM_TOKEN,
  DIAGRAMS_FILE,
  type DiagramTexts,
  type Diagrams,
} from '../../site/src/diagrams';
import { FACTS_FILE, substituteFacts, type Facts } from '../../site/src/facts';
import { readPages, type DocPage } from './docsLabels';

/** The names of every string a chart uses, as `ID.NAME`. */
function needed(diagrams: Diagrams): string[] {
  return Object.entries(diagrams).flatMap(([id, diagram]) => [
    `${id}.${diagram.title}`,
    `${id}.${diagram.end}`,
    ...diagram.steps.flatMap((step) => [
      `${id}.${step.text}`,
      ...(step.dropOut === null ? [] : [`${id}.${step.dropOut}`]),
    ]),
  ]);
}

/** Every problem between the pages, the charts, their strings and the facts. */
export function diagramProblems(
  pages: DocPage[],
  diagrams: Diagrams,
  texts: DiagramTexts,
  facts: Facts
): string[] {
  const problems: string[] = [];
  for (const page of pages) {
    const ids = new Set([...page.body.matchAll(DIAGRAM_TOKEN)].map(([, id = '']) => id));
    for (const id of ids) {
      if (!Object.hasOwn(diagrams, id)) {
        problems.push(`${page.path}: {{diagram ${id}}} names no diagram ${id}`);
      }
    }
  }
  const names = needed(diagrams);
  const english = texts[DIAGRAM_REFERENCE] ?? {};
  for (const key of names) {
    if (english[key] === undefined) problems.push(`${DIAGRAM_REFERENCE}: ${key} has no string`);
  }
  for (const [language, strings] of Object.entries(texts)) {
    for (const [key, text] of Object.entries(strings)) {
      if (!names.includes(key)) problems.push(`${language}: ${key} is a string no diagram uses`);
      try {
        substituteFacts(text, facts);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        problems.push(`${language}: ${key} names ${reason.replace(/ in .*$/, '')}`);
      }
    }
  }
  return problems;
}

/** The charts file and each language's strings, read from the tree. */
export function readDiagrams(root: string): { diagrams: Diagrams; texts: DiagramTexts } {
  const diagrams = JSON.parse(readFileSync(join(root, DIAGRAMS_FILE), 'utf8')) as Diagrams;
  const texts: DiagramTexts = {};
  const dir = join(root, DIAGRAM_TEXT_DIR);
  if (existsSync(dir)) {
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
      texts[file.slice(0, -'.json'.length)] = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    }
  }
  return { diagrams, texts };
}

/** Everything wrong between the docs pages and the charts and strings the tree holds. */
export function checkDocDiagrams(root: string): string[] {
  if (!existsSync(join(root, DIAGRAMS_FILE))) return [];
  const { diagrams, texts } = readDiagrams(root);
  const facts = JSON.parse(readFileSync(join(root, FACTS_FILE), 'utf8')) as Facts;
  return diagramProblems(readPages(root), diagrams, texts, facts);
}
