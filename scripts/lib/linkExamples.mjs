// The one flow over the link, in every language. `examples.json` beside the example files names
// each one, its setup and how it runs; the code is the file itself. The Connect help panel, the
// getting-started page and the link's README are all rendered from here.

export const MANIFEST = 'modules/veloqrs/rust/veloqrs/examples/link/examples.json';
export const EXAMPLES_JSON = 'web/connect/linkExamples.json';
// The flag alone, so the Connect page's first load carries none of the code.
export const PUBLISHED_JSON = 'web/connect/linkPublished.json';
export const README = 'modules/veloqrs/rust/veloqrs/examples/link/README.md';

const START = '<!-- examples: written by scripts/build-api-reference.mjs -->';
const END = '<!-- end examples -->';

/**
 * @typedef {{ id: string, label: string, file: string, setup: string, run: string,
 *   code: string }} Example
 * @typedef {{ guidePath: string, published: boolean, examples: Example[] }} Examples
 */

/**
 * The manifest with each example's code read in.
 *
 * @param {(path: string) => string | undefined} read
 * @returns {Examples}
 */
export function loadExamples(read) {
  const text = (path) => {
    const found = read(path);
    if (found === undefined) throw new Error(`${path} is not in the tree`);
    return found;
  };
  const manifest = JSON.parse(text(MANIFEST));
  if (typeof manifest.published !== 'boolean') {
    throw new Error('the example manifest needs a boolean `published`');
  }
  return {
    ...manifest,
    examples: manifest.examples.map((example) => ({ ...example, code: text(example.file) })),
  };
}

/** @param {Examples} examples */
export const publishedJson = ({ published }) => `${JSON.stringify({ published }, null, 2)}\n`;

/** @param {Examples} examples */
export const examplesJson = (examples) => `${JSON.stringify(examples, null, 2)}\n`;

const fence = (language, body) => `\`\`\`${language}\n${body.replace(/\n$/, '')}\n\`\`\``;

const LANGUAGES = { python: 'python', rust: 'rust', shell: 'sh', javascript: 'js', go: 'go' };

/**
 * The README with its examples section rewritten.
 *
 * @param {string} readme
 * @param {Examples} examples
 */
export function renderReadme(readme, examples) {
  const from = readme.indexOf(START);
  const to = readme.indexOf(END);
  if (from < 0 || to < from) throw new Error(`${README} has lost its examples markers`);
  const sections = examples.examples.map(
    (example) =>
      `### ${example.label}\n\n${fence('sh', `${example.setup}\n${example.run}`)}\n\n` +
      fence(LANGUAGES[example.id] ?? '', example.code)
  );
  return `${readme.slice(0, from)}${START}\n\n${sections.join('\n\n')}\n\n${readme.slice(to)}`;
}
