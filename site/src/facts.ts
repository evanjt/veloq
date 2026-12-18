/**
 * How a page names a figure from the facts file, and the Markdown plugin that puts the figure in
 * its place when the docs are built. A page writes `{{fact ID}}`, or `{{fact ID.key}}` for one
 * entry of a table or `.length` for a list's size, in its text, inline code or code blocks. A link
 * address holding one is bracketed, `[the relay](<{{fact hosts.relay}}>)`, since an address in
 * Markdown ends at a space.
 *
 * This file imports nothing, because a release's docs are built from its tag with the site's own
 * packages alone. The facts themselves, and the check that holds pages to them, are in
 * scripts/lib/docsFacts.ts.
 */

export interface Fact {
  value: unknown;
  /** The file the value is read from, from the repository root. */
  from: string;
  /** The symbol in that file, so a reader can find it. */
  symbol: string;
}

export type Facts = Record<string, Fact>;

/** The facts file, from the repository root. */
export const FACTS_FILE = 'site/src/facts.json';

/**
 * How a page names a fact. The word and the id are parted by a space, not a colon: the docs read
 * directives, and `:name` there opens one.
 */
export const FACT_TOKEN = /\{\{fact ([^}\s]+)\}\}/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The value a token names: the longest fact id it starts with, then keys into that value. */
export function factValue(token: string, facts: Facts): unknown {
  const parts = token.split('.');
  for (let length = parts.length; length > 0; length -= 1) {
    const id = parts.slice(0, length).join('.');
    const fact = facts[id];
    if (!fact) continue;
    let value: unknown = fact.value;
    for (const key of parts.slice(length)) {
      if (!isRecord(value) || !(key in value))
        throw new Error(`fact ${token}: ${id} has no ${key}`);
      value = value[key];
    }
    return value;
  }
  throw new Error(`no fact ${token} in ${FACTS_FILE}`);
}

/** A value as a sentence writes it. A list is joined, and a table is refused. */
export function writtenFact(token: string, value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => writtenFact(token, item)).join(', ');
  if (isRecord(value)) {
    const key = Object.keys(value)[0] ?? 'key';
    throw new Error(`fact ${token} is a table: name one of its keys, such as ${token}.${key}`);
  }
  return String(value);
}

/** The text with every `{{fact ID}}` replaced by its value. */
export function substituteFacts(text: string, facts: Facts): string {
  return text.replace(FACT_TOKEN, (_, token: string) =>
    writtenFact(token, factValue(token, facts))
  );
}

/** The part of a Markdown processor's visitor context the plugin uses. */
interface VisitorContext {
  setProperty(node: object, key: string, value: unknown): void;
}

type Node = Readonly<Record<string, unknown>>;

/** A node holding text, given back whole with its text replaced, since a leaf is replaced by value. */
function leaf(facts: Facts) {
  return (node: Node): Node | undefined => {
    const text = node.value;
    if (typeof text !== 'string') return undefined;
    const out = substituteFacts(text, facts);
    return out === text ? undefined : { ...node, value: out };
  };
}

/** A link's address, set in place so its children stay as they are. */
function address(facts: Facts) {
  return (node: Node, context: VisitorContext): undefined => {
    const url = node.url;
    if (typeof url !== 'string') return undefined;
    const out = substituteFacts(url, facts);
    if (out !== url) context.setProperty(node, 'url', out);
    return undefined;
  };
}

/**
 * A Markdown processor plugin, in the visitor form of the docs' processor, that puts the facts into
 * a page's text, inline code, code blocks and link addresses. A page naming a fact the file lacks
 * fails the build. An MDX page reads `{` as an expression, so only a Markdown page takes a fact.
 */
export function factsPlugin(facts: Facts) {
  const value = leaf(facts);
  return {
    name: 'veloq-facts',
    text: value,
    inlineCode: value,
    code: value,
    link: address(facts),
  };
}

interface ProcessorConfig {
  markdown?: { processor?: { name?: string; options?: { mdastPlugins?: unknown[] } } };
}

/** The integration that adds the facts plugin to the configured Markdown processor. */
export function factsIntegration(facts: Facts) {
  return {
    name: 'veloq-facts',
    hooks: {
      'astro:config:setup': ({ config }: { config: ProcessorConfig }) => {
        const processor = config.markdown?.processor;
        const plugins = processor?.options?.mdastPlugins;
        if (!Array.isArray(plugins)) {
          throw new Error(
            `the docs facts need a Markdown processor that takes visitor plugins, and ${processor?.name ?? 'none'} does not`
          );
        }
        plugins.push(factsPlugin(facts));
      },
    },
  };
}
