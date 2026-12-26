/**
 * Scenario: the README is a short front door, and the feature prose lives on the site.
 * Expected behaviour: every relative link and image in the README names a tracked file, every
 * docs link names a page in the site content, and no feature section is left in it.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO = join(__dirname, '../../..');
const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
const DOCS = join(REPO, 'site/src/content/docs');

describe('README', () => {
  it('links only to files and docs pages that exist', () => {
    const targets = [...readme.matchAll(/(?:\]\(|src=")([^)"\s]+)/g)].map((m) => m[1]);
    const missing: string[] = [];
    for (const t of targets) {
      const docs = t.match(/^https:\/\/veloq\.fit\/docs\/(.*?)\/?(?:#.*)?$/);
      if (docs) {
        const p = docs[1];
        if (p && !existsSync(join(DOCS, `${p}.md`)) && !existsSync(join(DOCS, p, 'index.md')))
          missing.push(t);
      } else if (!/^(https?:|#|mailto:)/.test(t)) {
        if (!existsSync(join(REPO, t.split('#')[0]))) missing.push(t);
      }
    }
    expect(missing).toEqual([]);
    expect(targets.some((t) => t.startsWith('https://veloq.fit/docs/'))).toBe(true);
  });

  it('keeps feature prose on the site', () => {
    const headings = [...readme.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(headings).not.toEqual(expect.arrayContaining(['Activity feed', 'Maps', 'Fitness']));
    expect(readme.split('\n').length).toBeLessThan(200);
    expect(readme).not.toMatch(/cargo install veloq-cli|Android \(7\.0/);
  });
});
