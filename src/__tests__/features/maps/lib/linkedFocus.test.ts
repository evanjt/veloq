import { resolveFocusActivityId } from '@/features/maps/lib/linkedFocus';

describe('resolveFocusActivityId', () => {
  it('frames the activity a search chose over one a link named', () => {
    expect(resolveFocusActivityId('searched', 'linked')).toBe('searched');
  });

  it('frames the activity a link named when no search chose one', () => {
    expect(resolveFocusActivityId(undefined, 'linked')).toBe('linked');
  });

  vaultIt('frames nothing for an empty link value', () => {
    expect(resolveFocusActivityId(undefined, '')).toBeUndefined();
  });

  it('frames nothing when neither names one', () => {
    expect(resolveFocusActivityId(undefined, undefined)).toBeUndefined();
  });
});
