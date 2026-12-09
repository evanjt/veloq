/**
 * Scenario: veloq.fit carries a getting-started page for Python beside the method reference.
 * Expected behaviour: the committed page is the render of the shared snippet file and the
 * committed schema, it carries the default snippet verbatim and each step an athlete follows, and
 * the method reference links to it.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO = join(__dirname, '../../..');
const LIB = join(REPO, 'scripts/lib/gettingStarted.mjs');

type Tab = { id: string; default: boolean; code: string; run: string };
const snippets = JSON.parse(
  readFileSync(join(REPO, 'web/connect/pythonSnippets.json'), 'utf8')
) as {
  guidePath: string;
  published: boolean;
  tabs: Tab[];
};
const schema = JSON.parse(readFileSync(join(REPO, 'web/connect/schema.json'), 'utf8'));

const escape = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

function render(input: unknown, document: unknown): string {
  const program = `import { renderGettingStarted } from ${JSON.stringify(LIB)};
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    const { snippets, schema } = JSON.parse(text);
    process.stdout.write(renderGettingStarted(snippets, schema));`;
  try {
    return execFileSync('node', ['--input-type=module', '-e', program], {
      input: JSON.stringify({ snippets: input, schema: document }),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error((error as { stderr?: string }).stderr ?? String(error));
  }
}

const page = () => readFileSync(join(REPO, 'docs/api/start/index.html'), 'utf8');

it('has exactly one default snippet', () => {
  expect(snippets.tabs.filter((t) => t.default)).toHaveLength(1);
});

it('is the render of the shared snippets and the schema', () => {
  expect(page()).toBe(render(snippets, schema));
});

const withPublished = (published: boolean) => ({ ...snippets, published });

it('shows the Python setup only once the package is on an index', () => {
  const tab = snippets.tabs.find((t) => t.default) as Tab;
  const published = render(withPublished(true), schema);
  expect(published).toContain(escape(tab.code.trimEnd()));
  expect(published).toContain('pip install veloq-link');

  const unpublished = render(withPublished(false), schema);
  expect(unpublished).not.toContain(escape(tab.code.trimEnd()));
  expect(unpublished).not.toContain('pip install');
  expect(unpublished).not.toContain('uv run veloq.py');
  expect(unpublished).toContain('not yet on a package index');
});

it('carries the committed page’s state: the default snippet when published, a statement when not', () => {
  const tab = snippets.tabs.find((t) => t.default) as Tab;
  if (snippets.published) {
    expect(page()).toContain(escape(tab.code.trimEnd()));
    expect(page()).toContain(escape(tab.run));
  } else {
    expect(page()).not.toContain(escape(tab.code.trimEnd()));
    expect(page()).not.toContain('pip install');
    expect(page()).not.toContain('uv run veloq.py');
    expect(page()).toContain('not yet on a package index');
  }
});

it('walks install, approve, read, revoke, the write grant and the protocol range', () => {
  const html = page();
  expect(html).toContain('id="install"');
  expect(html).toContain('id="approve"');
  expect(html).toContain('id="read"');
  expect(html).toContain('id="revoke"');
  expect(html).toContain('Linked devices');
  expect(html).toContain('id="writes"');
  expect(html).toContain(`protocol ${schema.minProtocol} to ${schema.protocol}`);
});

it('is linked from the method reference, and links back', () => {
  const reference = readFileSync(join(REPO, 'docs/api/index.html'), 'utf8');
  expect(reference).toContain('href="start/"');
  expect(page()).toContain('href="../"');
});

it('renders every tab of the snippet file when the package is published', () => {
  if (!snippets.published) return;
  for (const tab of snippets.tabs) expect(page()).toContain(escape(tab.code.trimEnd()));
});
