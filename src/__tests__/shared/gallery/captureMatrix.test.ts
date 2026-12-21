import type { GalleryEntry } from '@/shared/gallery/registry';
import { captureMatrix, captureFileName, selectEntries } from '@/shared/gallery/captureMatrix';

const SAFE = /^[A-Za-z0-9._-]+$/;

function fakeEntry(id: string, source: string, variants: string[]): GalleryEntry {
  return {
    id,
    title: id,
    source,
    render: () => null as never,
    variants: variants.map((name) => ({ name, props: undefined as never })),
  };
}

const REGISTRY = [
  fakeEntry('alpha', 'src/alpha.tsx', ['one', 'two']),
  fakeEntry('beta-box', 'src/beta.tsx', ['one', 'two-wide']),
];

describe('captureMatrix', () => {
  it('gives each cell a unique, filename-safe name and its entry source', () => {
    const cells = captureMatrix(REGISTRY, {
      themes: ['light', 'dark'],
      scales: [1, 1.3],
      locales: ['en-AU', 'de'],
    });
    const files = cells.map((c) => c.file);
    expect(new Set(files).size).toBe(files.length);
    for (const cell of cells) {
      expect(cell.file).toMatch(SAFE);
      expect(cell.file.endsWith('.png')).toBe(true);
      expect(cell.source).toBe(cell.id === 'alpha' ? 'src/alpha.tsx' : 'src/beta.tsx');
    }
  });

  it('keeps names apart when scales differ only in the fraction', () => {
    const names = [1, 1.3, 1.35].map((scale) =>
      captureFileName({ id: 'a', variant: 'b', theme: 'light', scale, locale: 'de' })
    );
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(n).toMatch(SAFE);
  });
});

describe('selectEntries', () => {
  it('keeps the named entries in registry order, and every entry when none are named', () => {
    expect(selectEntries(REGISTRY, ['beta-box']).map((e) => e.id)).toEqual(['beta-box']);
    expect(selectEntries(REGISTRY, ['beta-box', 'alpha']).map((e) => e.id)).toEqual([
      'alpha',
      'beta-box',
    ]);
    expect(selectEntries(REGISTRY, undefined)).toEqual(REGISTRY);
    expect(selectEntries(REGISTRY, [])).toEqual(REGISTRY);
  });
});
