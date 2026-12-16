import { FfiSourceKind } from 'veloqrs';

import { sourceKindKey } from '@/shared/app/source/sourceKindKey';

describe('sourceKindKey', () => {
  it('names every kind the engine lists, each by its own word', () => {
    const kinds = Object.values(FfiSourceKind).filter(
      (kind): kind is FfiSourceKind => typeof kind === 'number'
    );
    const keys = kinds.map(sourceKindKey);
    expect(keys).toHaveLength(6);
    expect(new Set(keys).size).toBe(keys.length);
    expect(sourceKindKey(FfiSourceKind.HealthConnect)).toBe('healthConnect');
    expect(sourceKindKey(FfiSourceKind.AppleHealth)).toBe('appleHealth');
  });
});
