/**
 * Scenario: veloq.fit carries a getting-started page beside the method reference.
 * Expected behaviour: the committed page is the render of the shared examples and the
 * committed schema, it carries each example and each step an athlete follows, and the method
 * reference links to it.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO = join(__dirname, '../../..');
const LIB = join(REPO, 'scripts/lib/gettingStarted.mjs');

type Example = { id: string; label: string; file: string; setup: string; run: string };
const manifest = JSON.parse(
  readFileSync(join(REPO, 'modules/veloqrs/rust/veloqrs/examples/link/examples.json'), 'utf8')
) as { guidePath: string; published: boolean; examples: Example[] };
const snippets = {
  ...manifest,
  examples: manifest.examples.map((example) => ({
    ...example,
    code: readFileSync(join(REPO, example.file), 'utf8'),
  })),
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

const page = () => readFileSync(join(REPO, 'site/static/api/start/index.html'), 'utf8');

it('is the render of the shared examples and the schema', () => {
  expect(page()).toBe(render(snippets, schema));
});

it('gives the panel every example with the code its file holds', () => {
  const panel = JSON.parse(readFileSync(join(REPO, 'web/connect/linkExamples.json'), 'utf8'));
  expect(panel).toEqual(snippets);
});

const withPublished = (published: boolean) => ({ ...snippets, published });

it('shows the setups only once the package is on an index', () => {
  const published = render(withPublished(true), schema);
  for (const example of snippets.examples) {
    expect(published).toContain(escape(example.code.trimEnd()));
    expect(published).toContain(escape(example.run));
  }

  const unpublished = render(withPublished(false), schema);
  for (const example of snippets.examples) {
    expect(unpublished).not.toContain(escape(example.code.trimEnd()));
  }
  expect(unpublished).not.toContain('cargo install');
  expect(unpublished).not.toContain('uv run flow.py');
  expect(unpublished).toContain('not yet on a package index');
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
  const reference = readFileSync(join(REPO, 'site/static/api/index.html'), 'utf8');
  expect(reference).toContain('href="start/"');
  expect(page()).toContain('href="../"');
});
