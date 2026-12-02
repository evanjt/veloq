/**
 * Scenario: an activity with no sport type is drawn with a sport glyph in a table cell.
 *
 * Expected behaviour: the glyph is an image with a non-empty name, the translated name of its
 * family. A sport type, when there is one, names it instead.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SportGlyph } from '../../../web/connect/SportGlyph';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
}));

const nameOf = (label: string | null | undefined) => {
  let root!: ReactTestRenderer;
  act(() => {
    root = create(<SportGlyph family="swim" label={label} />);
  });
  return root.root.findByProps({ role: 'img' }).props['aria-label'];
};

describe('the sport glyph name', () => {
  it('is never empty when the sport type is missing', () => {
    for (const missing of [null, undefined, '']) {
      expect(nameOf(missing)).toBe('connectPage.families.water');
    }
  });

  it('is the sport type when there is one', () => {
    expect(nameOf('Ride')).toBe('Ride');
  });
});
