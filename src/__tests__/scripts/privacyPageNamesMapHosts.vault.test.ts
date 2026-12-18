/**
 * Scenario: the privacy page and the About credit name the services that receive tile requests.
 * Expected behaviour: every https host the map styles request from appears on the page, the page
 * names no provider the app never calls, no geocoder among them, and the credit repeats neither a
 * dropped provider nor omits the hosts' names.
 */
import * as fs from 'fs';
import * as path from 'path';
import { mapDataLicenceEntries } from '@/features/maps/lib/mapSourceCredits';

const root = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const MAPS_ROOT = 'src/features/maps';

function mapSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === 'assets' || entry.name === '__tests__') continue;
      files.push(...mapSourceFiles(rel));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      if (entry.name === 'mapSourceCredits.ts') continue;
      files.push(rel);
    }
  }
  return files;
}

function tileHosts(): string[] {
  const hosts = new Set<string>();
  for (const rel of mapSourceFiles(MAPS_ROOT)) {
    for (const m of read(rel).matchAll(/https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)\//g)) {
      hosts.add(m[1].replace(/^wmts\d\./, ''));
    }
  }
  return [...hosts].sort();
}

const page = read('site/static/privacy/index.html');
describe('map tile hosts are disclosed', () => {
  it('finds the hosts the styles call', () => {
    expect(tileHosts().length).toBeGreaterThanOrEqual(12);
  });

  it.each(tileHosts())('privacy page names %s', (host) => {
    expect(page).toContain(host);
  });

  it('privacy page names no provider the app never calls', () => {
    expect(page).not.toMatch(/\b(carto|stadia)\b/i);
  });

  it('privacy page names no geocoder, in any language', () => {
    expect(page).not.toMatch(/nominatim|geocod|géocod/i);
    expect(page).not.toMatch(/thirdParty\.geocoder\./);
  });

  it('every map list item is translated in all three languages', () => {
    const keys = [...page.matchAll(/<li data-i18n="(thirdParty\.maps\.[a-z]+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThanOrEqual(3);
    for (const key of keys) {
      expect(page.split(`"${key}":`).length - 1).toBe(3);
    }
  });

  it('the map-data licence entries name no provider the app never calls', () => {
    const credits = mapDataLicenceEntries()
      .map((entry) => `${entry.name} ${entry.description}`)
      .join('\n');
    expect(credits).not.toMatch(/\b(carto|stadia)\b/i);
    expect(credits).toMatch(/OpenStreetMap/);
    expect(credits).toMatch(/swisstopo/);
  });
});
