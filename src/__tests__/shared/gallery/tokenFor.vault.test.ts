import { layout, spacing, typography } from '@/theme';
import { tokenFor } from '@/shared/gallery/tokenFor';

describe('tokenFor', () => {
  it('names the spacing token a gap resolves to', () => {
    expect(tokenFor('spacing', 16)).toEqual({ onLadder: true, name: 'spacing.md' });
  });

  it('names the radius token a corner resolves to', () => {
    expect(tokenFor('radius', 12)).toEqual({ onLadder: true, name: 'layout.borderRadiusMd' });
  });

  it('returns off-ladder with the raw number for a value no token holds', () => {
    expect(tokenFor('spacing', 10)).toEqual({ onLadder: false, value: 10 });
    expect(tokenFor('radius', 10)).toEqual({ onLadder: false, value: 10 });
  });

  it('round-trips every value read from the live spacing tokens', () => {
    for (const [key, value] of Object.entries(spacing)) {
      expect(tokenFor('spacing', value)).toEqual({ onLadder: true, name: `spacing.${key}` });
    }
  });

  it('names a radius for every live radius token value', () => {
    for (const [key, value] of Object.entries(layout)) {
      if (!key.startsWith('borderRadius') || key === 'borderRadiusAppIcon') continue;
      const hit = tokenFor('radius', value as number);
      expect(hit.onLadder).toBe(true);
    }
    expect(tokenFor('radius', layout.borderRadiusLg)).toEqual({
      onLadder: true,
      name: 'layout.borderRadiusLg',
    });
  });

  it('names a type style by font size and line height', () => {
    const role = typography.bodySmall;
    const hit = tokenFor('type', role.fontSize, role.lineHeight);
    expect(hit.onLadder).toBe(true);
    const named = hit.onLadder ? hit.name.replace('typography.', '') : '';
    expect(typography[named as keyof typeof typography]).toMatchObject({
      fontSize: role.fontSize,
      lineHeight: role.lineHeight,
    });
  });

  it('flags a type size and line height no style holds', () => {
    expect(tokenFor('type', 13.5, 17)).toEqual({ onLadder: false, value: 13.5 });
  });

  it('does not match a value one point off a rung', () => {
    expect(tokenFor('spacing', spacing.md + 1)).toEqual({ onLadder: false, value: spacing.md + 1 });
  });
});
