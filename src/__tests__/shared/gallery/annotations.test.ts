import { layout, spacing, typography } from '@/theme';
import { annotationsFor, type AnnotatedNode } from '@/shared/gallery/annotations';

const OFF_LADDER = spacing.sm + 2;
const box = { x: 0, y: 0, width: 100, height: 40 };

describe('annotationsFor', () => {
  it('labels padding, gap and radius with the token each resolved to', () => {
    const node: AnnotatedNode = {
      rect: box,
      style: {
        paddingHorizontal: spacing.md,
        gap: spacing.sm,
        borderRadius: layout.borderRadiusMd,
      },
    };
    const labels = annotationsFor(node).map((a) => [a.kind, a.label, a.offLadder]);
    expect(labels).toEqual(
      expect.arrayContaining([
        ['padding', 'paddingLeft spacing.md', false],
        ['padding', 'paddingRight spacing.md', false],
        ['gap', 'gap spacing.sm', false],
        ['radius', 'borderRadius layout.borderRadiusMd', false],
      ])
    );
  });

  it('flags a value no token holds and prints its raw number', () => {
    const [a] = annotationsFor({ rect: box, style: { paddingTop: OFF_LADDER } });
    expect(a).toMatchObject({
      kind: 'padding',
      label: `paddingTop ${OFF_LADDER}`,
      offLadder: true,
    });
  });

  it('labels a text box with its typography role and metrics', () => {
    const [a] = annotationsFor({ rect: box, style: { ...typography.caption }, isText: true });
    expect(a.kind).toBe('text');
    expect(a.offLadder).toBe(false);
    expect(a.label).toMatch(
      new RegExp(
        `^typography\\.\\w+ ${typography.caption.fontSize}/${typography.caption.lineHeight}$`
      )
    );
  });

  it('resolves the padding shorthand cascade: side beats axis beats all', () => {
    const labels = annotationsFor({
      rect: box,
      style: { padding: spacing.xs, paddingHorizontal: spacing.sm, paddingLeft: spacing.md },
    }).map((a) => a.label);
    expect(labels).toContain('paddingLeft spacing.md');
    expect(labels).toContain('paddingRight spacing.sm');
    expect(labels).toContain('paddingTop spacing.xs');
  });

  vaultIt('draws nothing for a zero or absent value', () => {
    expect(annotationsFor({ rect: box, style: { padding: 0, gap: 0 } })).toEqual([]);
    expect(annotationsFor({ rect: box, style: {} })).toEqual([]);
  });
});
