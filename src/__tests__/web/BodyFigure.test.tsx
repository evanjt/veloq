import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { bodyFront } from 'react-native-body-highlighter/dist/assets/bodyFront';
import { bodyFemaleBack } from 'react-native-body-highlighter/dist/assets/bodyFemaleBack';
import { BodyFigure, shadeLegend } from '../../../web/connect/BodyFigure';
import { bodyFills, type BodyGender, type BodySide } from '../../features/strength/lib/bodyFills';
import { BODY_PARTS } from '../../features/strength/lib/bodyPaths.generated';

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
  /**
   * Scenario: the strength page draws the athlete's body from the drawing the phone uses.
   *
   * Expected behaviour: the figure's shapes are the shared fills' shapes for the athlete's sex and
   * side; a muscle's engine shade picks its step by attribute, with no inline opacity; untrained
   * muscles carry no shade; the outline is drawn; the legend lists the engine's step ceilings.
   */

  describe('the generated body paths', () => {
    vaultIt('are the drawing library’s own shapes, in its paint order', () => {
      expect(BODY_PARTS.male.front).toEqual(bodyFront);
      expect(BODY_PARTS.female.back).toEqual(bodyFemaleBack);
    });
  });

  describe('the body figure', () => {
    vaultIt('draws the shared fills’ shapes for the athlete’s sex, front and back', () => {
      const male = render({ sex: 'M' });
      const female = render({ sex: 'F' });
      const ds = (root: ReactTestRenderer, side: string) =>
        shapes(root, side).map((node) => node.props.d);
      expect(ds(male, 'front')).toEqual(bodyFills([], 'male', 'front', []).map((f) => f.d));
      expect(ds(female, 'back')).toEqual(bodyFills([], 'female', 'back', []).map((f) => f.d));
      expect(ds(male, 'front')).not.toEqual(ds(female, 'front'));
    });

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

    vaultIt('leaves an untrained muscle without a shade', () => {
      const root = render({
        volumes: [{ slug: 'chest', shade: 3 }],
        shadeCeilings: [1.2, 2.4, 3.6, 4.8, 6],
      });
      const biceps = shapes(root, 'front').filter((node) => node.props['data-muscle'] === 'biceps');
      expect(biceps.length).toBeGreaterThan(0);
      for (const node of biceps) expect(node.props['data-shade']).toBeUndefined();
    });

    vaultIt('draws the outline of each view', () => {
      const root = render();
      expect(root.root.findAll((n) => n.props.className === 'body-figure-outline')).toHaveLength(2);
    });
  });

  describe('a chosen muscle', () => {
    vaultIt(
      'marks every shape of it, and no other, with the chosen attribute the stylesheet reads',
      () => {
        const root = render({ volumes: [{ slug: 'chest', shade: 3 }], chosen: 'chest' });
        const marked = shapes(root, 'front').filter(
          (node) => node.props['data-chosen'] !== undefined
        );
        expect(marked.length).toBeGreaterThan(0);
        expect(marked.every((node) => node.props['data-muscle'] === 'chest')).toBe(true);
        expect(marked.every((node) => String(node.props['data-chosen']) === 'true')).toBe(true);
        const none = render({ volumes: [{ slug: 'chest', shade: 3 }], chosen: null });
        expect(shapes(none, 'front').some((node) => node.props['data-chosen'] !== undefined)).toBe(
          false
        );
      }
    );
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

    vaultIt('keeps every step when nothing was trained', () => {
      expect(shadeLegend([0, 0, 0, 0, 0])).toHaveLength(6);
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
