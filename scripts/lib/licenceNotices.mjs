// The licence text of every `node_modules` package a bundle was built from, read off esbuild's
// metafile. A package the bundle gains later is covered without a list to keep: each copy of
// an MIT or similar licence asks for its notice to travel with the copies.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PACKAGE = /(?:^|[\\/])(node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/g;
const LICENCE_FILE = /^(?:licen[sc]e|copying)(?:[.-].*)?$/i;

/** The `node_modules/<name>` folders (relative to the build root) the metafile's inputs sit in. */
export function bundledPackages(metafile) {
  const found = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    let last;
    for (const match of input.matchAll(PACKAGE)) last = match[0].replace(/^[\\/]/, '');
    // The innermost package owns the file, so a nested copy is credited to itself.
    if (last) {
      const at = input.lastIndexOf(last.replace(/[\\/]$/, ''));
      found.add(input.slice(0, at) + last.replace(/[\\/]$/, ''));
    }
  }
  return [...found].sort();
}

/** One notice file: each bundled package's name, version and licence text. */
export function licenceNotices(metafile, root) {
  const missing = [];
  const sections = [];
  for (const folder of bundledPackages(metafile)) {
    const dir = join(root, folder);
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const file = readdirSync(dir).find((name) => LICENCE_FILE.test(name));
    if (!file) {
      // A package that ships no licence file still states its licence and author in its manifest.
      const author = typeof manifest.author === 'string' ? manifest.author : manifest.author?.name;
      const licence =
        typeof manifest.license === 'string' ? manifest.license : manifest.license?.type;
      if (!licence || !author) {
        missing.push(manifest.name ?? folder);
        continue;
      }
      sections.push(
        `${manifest.name} ${manifest.version}\n${'-'.repeat(40)}\nLicence: ${licence}\nAuthor: ${author}\n`
      );
      continue;
    }
    sections.push(
      `${manifest.name} ${manifest.version}\n${'-'.repeat(40)}\n` +
        `${readFileSync(join(dir, file), 'utf8').trim()}\n`
    );
  }
  if (missing.length) {
    throw new Error(`no licence file for the bundled packages: ${missing.join(', ')}`);
  }
  return `Licences of the packages bundled into this page.\n\n${sections.join('\n')}`;
}
