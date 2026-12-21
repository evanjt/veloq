import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { BodyFigure, shadeLegend } from '../../../web/connect/BodyFigure';
import { bodyFills, type BodyGender, type BodySide } from '../../features/strength/lib/bodyFills';

const names = (slug: string) => slug;

function render(props: Partial<React.ComponentProps<typeof BodyFigure>> = {}): ReactTestRenderer {
  let root!: ReactTestRenderer;
  act(() => {
    root = create(
      <BodyFigure
        volumes={[]}
        shadeCeilings={[]}
        sex="M"
        names={names}
        chosen={null}
        onChoose={() => undefined}
        {...props}
      />
    );
  });
  return root;
}

const shapes = (root: ReactTestRenderer, side: string) =>
  root.root
    .findAll((node) => node.type === 'svg' && node.props['data-side'] === side)[0]!
    .findAll((node) => node.type === 'path' && node.props.className === 'body-figure-shape');

const VOLUMES = [
  { slug: 'chest', shade: 1 },
  { slug: 'biceps', shade: 2 },
  { slug: 'quadriceps', shade: 3 },
  { slug: 'abs', shade: 4 },
  { slug: 'deltoids', shade: 5 },
  { slug: 'upper-back', shade: 3 },
  { slug: 'gluteal', shade: 2 },
];

const PHONE_COLOURS = ['seq-1', 'seq-2', 'seq-3', 'seq-4', 'seq-5'];

function figureShapes(sex: 'M' | 'F', side: BodySide) {
  let root!: ReturnType<typeof create>;
  act(() => {
    root = create(
      <BodyFigure
        volumes={VOLUMES}
        shadeCeilings={[2, 4, 6, 8, 10]}
        sex={sex}
        names={(slug) => slug}
        chosen={null}
        onChoose={() => undefined}
      />
    );
  });
  return root.root
    .findAll((node) => node.type === 'svg' && node.props['data-side'] === side)[0]!
    .findAll((node) => node.type === 'path' && node.props.className === 'body-figure-shape')
    .map((node) => ({
      d: node.props.d as string,
      step: node.props['data-shade'] as number | undefined,
    }));
}

describe('connectBodyFigure', () => {
  describe('the body figure', () => {
    it('shades by the engine’s step with an attribute and no inline opacity', () => {
      const volumes = [1, 2, 3, 4, 5].map((shade, at) => ({
        slug: ['chest', 'biceps', 'quadriceps', 'abs', 'deltoids'][at]!,
        shade,
      }));
      const root = render({ volumes, shadeCeilings: [4, 8, 12, 16, 20] });
      const shaded = shapes(root, 'front').filter((node) => node.props['data-shade'] !== undefined);
      expect(new Set(shaded.map((node) => node.props['data-shade']))).toEqual(
        new Set([1, 2, 3, 4, 5])
      );
      for (const node of shaded) {
        expect(node.props.style?.fillOpacity).toBeUndefined();
        expect(node.props.style?.opacity).toBeUndefined();
      }
      const chest = shaded.find((node) => node.props['data-muscle'] === 'chest')!;
      expect(chest.props['data-shade']).toBe(1);
    });
  });

  describe('the legend', () => {
    it('lists untrained, then each step with the most sets it covers', () => {
      expect(shadeLegend([2, 4, 6, 8, 10]).map((step) => step.label)).toEqual([
        '0',
        '2',
        '4',
        '6',
        '8',
        '10',
      ]);
      expect(shadeLegend([2, 4, 6, 8, 10]).map((step) => step.shade)).toEqual([0, 1, 2, 3, 4, 5]);
    });
  });
});

/**
 * Scenario: the strength page's figure and the phone's diagram are drawn from one set of muscle
 * volumes.
 *
 * Expected behaviour: for the same volumes, every shape of the page's figure carries the step the
 * phone's diagram fills it with, for each sex and side, and both leave the same shapes unshaded.
 */

describe.each([
  ['M', 'male'],
  ['F', 'female'],
] as const)('the figure for sex %s', (sex, gender: BodyGender) => {
  it.each(['front', 'back'] as const)(
    'shades the %s shapes as the phone’s diagram does',
    (side) => {
      const phone = bodyFills(
        VOLUMES.map((volume) => ({ slug: volume.slug, intensity: volume.shade })),
        gender,
        side,
        PHONE_COLOURS
      );
      const page = figureShapes(sex, side);
      expect(page.map((shape) => shape.d)).toEqual(phone.map((shape) => shape.d));
      expect(page.map((shape) => shape.step)).toEqual(phone.map((shape) => shape.step));
      for (const shape of phone) {
        if (shape.step !== undefined) expect(shape.fill).toBe(`seq-${shape.step}`);
      }
      expect(phone.some((shape) => shape.step !== undefined)).toBe(true);
    }
  );
});
