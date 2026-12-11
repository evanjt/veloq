/**
 * Scenario: the strength page's figure and the phone's diagram are drawn from one set of muscle
 * volumes.
 *
 * Expected behaviour: for the same volumes, every shape of the page's figure carries the step the
 * phone's diagram fills it with, for each sex and side, and both leave the same shapes unshaded.
 */

import { act, create } from 'react-test-renderer';

import { BodyFigure } from '../../../web/connect/BodyFigure';
import { bodyFills, type BodyGender, type BodySide } from '../../features/strength/lib/bodyFills';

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
