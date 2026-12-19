/**
 * How a docs page shows a flow chart: `{{diagram ID}}`, alone in a paragraph, becomes the chart
 * defined for that id. A chart is a titled list of steps, each with an optional line for where a
 * ride drops out at that step, then one closing line. The shape is in `site/src/diagrams.json`
 * and holds no text, only the names of strings. The strings are in `site/src/diagram-text/LANG.json`
 * for each language, `ID.NAME` to text, and a language without a string shows the English one.
 * A string may name a figure from the facts, `{{fact ID}}`, so a number on a chart is the one
 * the code holds.
 *
 * The chart is a list in the page's own HTML, so it reads as text on a phone and aloud, and its
 * arrows and colours come from the token stylesheet in CSS. This file imports nothing but the
 * facts, because a release's docs are built from its tag with the site's own packages alone. The
 * check that holds pages and strings together is scripts/lib/docsDiagrams.ts.
 */

import { substituteFacts, type Facts } from './facts';

/** The shape file and the strings folder, from the repository root. */
export const DIAGRAMS_FILE = 'site/src/diagrams.json';
export const DIAGRAM_TEXT_DIR = 'site/src/diagram-text';

/** The folder of the pages, from the repository root; a language's pages sit in its subfolder. */
const PAGES_DIR = 'site/src/content/docs';

/** One step: the name of its string, and of the string for where a ride drops out, if it does. */
export interface DiagramStep {
  text: string;
  dropOut: string | null;
}

/** A chart: the names of its title and closing strings, and its steps in order. */
export interface Diagram {
  title: string;
  steps: DiagramStep[];
  end: string;
}

export type Diagrams = Record<string, Diagram>;

/** Each language's strings, `ID.NAME` to text. */
export type DiagramTexts = Record<string, Record<string, string>>;

/** How a page names a chart. */
export const DIAGRAM_TOKEN = /\{\{diagram ([^}\s]+)\}\}/g;

/** The English text every other language falls back to. */
export const DIAGRAM_REFERENCE = 'en';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** The string for a name in a language, else in English; a missing one throws naming it. */
function stringFor(id: string, name: string, texts: DiagramTexts, language: string): string {
  const key = `${id}.${name}`;
  const own = texts[language]?.[key];
  const text = own ?? texts[DIAGRAM_REFERENCE]?.[key];
  if (text === undefined) throw new Error(`diagram ${id}: no string ${key}`);
  return text;
}

/** One chart as HTML, in a language. Every piece of text in it comes from the strings. */
export function renderDiagram(
  id: string,
  diagrams: Diagrams,
  texts: DiagramTexts,
  language: string,
  facts: Facts
): string {
  const diagram = Object.hasOwn(diagrams, id) ? diagrams[id] : undefined;
  if (!diagram) throw new Error(`no diagram ${id} in ${DIAGRAMS_FILE}`);
  const say = (name: string) =>
    escapeHtml(substituteFacts(stringFor(id, name, texts, language), facts));
  const steps = diagram.steps.map(
    (step) =>
      `<li class="diagram-step"><span class="diagram-box">${say(step.text)}</span>` +
      (step.dropOut === null ? '' : `<span class="diagram-out">${say(step.dropOut)}</span>`) +
      `</li>`
  );
  return (
    `<figure class="diagram" data-diagram="${id}">` +
    `<figcaption class="diagram-title">${say(diagram.title)}</figcaption>` +
    `<ol class="diagram-steps">${steps.join('')}</ol>` +
    `<p class="diagram-end">${say(diagram.end)}</p>` +
    `</figure>`
  );
}

/** The part of a Markdown processor's visitor context the plugin uses. */
interface VisitorContext {
  fileURL: URL | undefined;
}

type Node = Readonly<Record<string, unknown>>;

/** The language a page is written in, from the folder it sits in under the pages. */
export function diagramLanguage(path: string, languages: readonly string[]): string {
  const within = path.startsWith(`${PAGES_DIR}/`) ? path.slice(PAGES_DIR.length + 1) : path;
  const first = within.split('/')[0] ?? '';
  return within.includes('/') && languages.includes(first) ? first : DIAGRAM_REFERENCE;
}

/**
 * A visitor-form Markdown plugin that replaces a paragraph holding only a chart's token with the
 * chart. `languages` are the folders of the translated pages, and `root` is the repository root
 * the page paths are taken from.
 */
export function diagramsPlugin(
  diagrams: Diagrams,
  texts: DiagramTexts,
  facts: Facts,
  languages: readonly string[],
  root: string
) {
  return {
    name: 'veloq-diagrams',
    paragraph: (node: Node, context: VisitorContext): Node | undefined => {
      const children = node.children;
      if (!Array.isArray(children) || children.length !== 1) return undefined;
      const only = children[0] as Node;
      const value = only.type === 'text' ? only.value : undefined;
      if (typeof value !== 'string') return undefined;
      const match = /^\{\{diagram ([^}\s]+)\}\}$/.exec(value.trim());
      if (!match) return undefined;
      if (!context.fileURL)
        throw new Error('the docs diagrams need the processor to give each page its file');
      const path = decodeURIComponent(context.fileURL.pathname).slice(root.length + 1);
      const language = diagramLanguage(path, languages);
      return {
        type: 'html',
        value: renderDiagram(match[1] ?? '', diagrams, texts, language, facts),
      };
    },
  };
}

interface ProcessorConfig {
  markdown?: { processor?: { name?: string; options?: { mdastPlugins?: unknown[] } } };
}

/** The integration that adds the diagrams plugin to the configured Markdown processor. */
export function diagramsIntegration(
  diagrams: Diagrams,
  texts: DiagramTexts,
  facts: Facts,
  languages: readonly string[],
  root: string
) {
  return {
    name: 'veloq-diagrams',
    hooks: {
      'astro:config:setup': ({ config }: { config: ProcessorConfig }) => {
        const processor = config.markdown?.processor;
        const plugins = processor?.options?.mdastPlugins;
        if (!Array.isArray(plugins)) {
          throw new Error(
            `the docs diagrams need a Markdown processor that takes visitor plugins, and ${processor?.name ?? 'none'} does not`
          );
        }
        plugins.push(diagramsPlugin(diagrams, texts, facts, languages, root));
      },
    },
  };
}
