/**
 * The Markdown plugin that puts the app's labels into a docs page when the docs are built. A page
 * writes `{{label KEY}}`, the locale key of a label, in its text, inline code, code blocks or a
 * bracketed link address, and the build shows the label in the page's own language, following the
 * locale's fallback chain. A key that resolves nowhere fails the build naming the page. The
 * resolution is in scripts/lib/docsLabels.ts, where the check that holds pages to it also is.
 */

import { fileURLToPath } from 'node:url';
import { relative, sep } from 'node:path';

import { substituteLabels, type LabelBundles } from '../../scripts/lib/docsLabels';

/** The part of a Markdown processor's visitor context the plugin uses. */
interface VisitorContext {
  fileURL: URL | undefined;
  setProperty(node: object, key: string, value: unknown): void;
}

type Node = Readonly<Record<string, unknown>>;

/** The page's path from the repository root, which names its language folder. */
function pagePath(context: VisitorContext, root: string): string {
  if (!context.fileURL) {
    throw new Error('the docs labels need the processor to give each page its file');
  }
  return relative(root, fileURLToPath(context.fileURL)).split(sep).join('/');
}

/** A node holding text, given back whole with its text replaced. */
function leaf(bundles: LabelBundles, root: string) {
  return (node: Node, context: VisitorContext): Node | undefined => {
    const text = node.value;
    if (typeof text !== 'string' || !text.includes('{{label ')) return undefined;
    const out = substituteLabels(text, pagePath(context, root), bundles);
    return out === text ? undefined : { ...node, value: out };
  };
}

/** A link's address, set in place so its children stay as they are. */
function address(bundles: LabelBundles, root: string) {
  return (node: Node, context: VisitorContext): undefined => {
    const url = node.url;
    if (typeof url !== 'string' || !url.includes('{{label ')) return undefined;
    context.setProperty(node, 'url', substituteLabels(url, pagePath(context, root), bundles));
    return undefined;
  };
}

/** A visitor-form Markdown plugin; `root` is the repository root the page paths are taken from. */
export function labelsPlugin(bundles: LabelBundles, root: string) {
  const value = leaf(bundles, root);
  return {
    name: 'veloq-labels',
    text: value,
    inlineCode: value,
    code: value,
    link: address(bundles, root),
  };
}

interface ProcessorConfig {
  markdown?: { processor?: { name?: string; options?: { mdastPlugins?: unknown[] } } };
}

/** The integration that adds the labels plugin to the configured Markdown processor. */
export function labelsIntegration(bundles: LabelBundles, root: string) {
  return {
    name: 'veloq-labels',
    hooks: {
      'astro:config:setup': ({ config }: { config: ProcessorConfig }) => {
        const processor = config.markdown?.processor;
        const plugins = processor?.options?.mdastPlugins;
        if (!Array.isArray(plugins)) {
          throw new Error(
            `the docs labels need a Markdown processor that takes visitor plugins, and ${processor?.name ?? 'none'} does not`
          );
        }
        plugins.push(labelsPlugin(bundles, root));
      },
    },
  };
}
