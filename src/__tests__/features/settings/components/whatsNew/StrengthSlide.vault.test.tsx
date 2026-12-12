import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { StrengthSlide } from '@/features/settings/components/whatsNew/StrengthSlide';
import { WHATS_NEW_SLIDES } from '@/features/settings/components/whatsNew/slides';
import { BALANCE_PAIR_NAME_KEYS, MUSCLE_NAME_KEYS } from '@/features/strength/lib/muscleNames';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => `[${key}]` }),
}));

jest.mock('@/features/strength/components/BodyPairWithLoupe', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/strength/components/BodyPairWithLoupe',
    [
      () => jest.requireActual('@/features/strength/components/BodyPairWithLoupe'),
      () => {
        const { View } = require('react-native');
        return {
          BodyPairWithLoupe: (props: BodyProps) => {
            mockBodies.push(props);
            return <View testID="tour-bodies" />;
          },
        };
      },
    ]
  )
);

const en = resolvedLocale('en-AU');

function drawnText(tree: Awaited<ReturnType<typeof render>>): string[] {
  return tree.root.findAllByType('Text' as never).flatMap((node) => {
    const child = (node.props as { children?: unknown }).children;
    return typeof child === 'string' ? [child] : [];
  });
}

interface BodyProps {
  data: { slug: string; intensity: number }[];
  onMuscleTap?: unknown;
  onMuscleScrub?: unknown;
}

const mockBodies: BodyProps[] = [];

function drawnTextStrengthTourSlide(): string[] {
  return screen.root.findAllByType('Text' as never).flatMap((node) => {
    const child = (node.props as { children?: unknown }).children;
    return typeof child === 'string' ? [child] : [];
  });
}

afterAll(settleVariants);

describe('StrengthSlide', () => {
  beforeAll(() => {
    useVariant('@/features/strength/components/BodyPairWithLoupe', 0);
  });

  /**
   * Scenario: the 0.3.0 strength tour slide is shown to an athlete on any of the
   * seventeen locales, and its Show Me is tapped.
   *
   * Expected behaviour: every string it draws comes from a translation key, and
   * Show Me lands on the strength sub-tab, where the body diagram it describes
   * lives. It drew six English literals and went to Fitness.
   */

  // The slide reaches the app barrel for `useTheme`, and the barrel pulls the
  // IAP binding in behind it.

  // Every string the slide draws is rendered as its own key, so a literal that
  // never went through `t()` stands out as plain English.

  describe('the strength tour slide', () => {
    it('draws no string that did not come from a translation key', async () => {
      const drawn = drawnText(await render(<StrengthSlide />));

      expect(drawn.length).toBeGreaterThan(0);
      for (const text of drawn) {
        expect(text).toMatch(/^\[.+\]$/);
      }
    });

    it('names the volume split and its muscles through keys that exist', async () => {
      const drawn = drawnText(await render(<StrengthSlide />));
      const lookup = en as unknown as Record<string, unknown>;

      for (const text of drawn) {
        const key = text.slice(1, -1);
        const value = key.split('.').reduce<unknown>((node, part) => {
          return node && typeof node === 'object'
            ? (node as Record<string, unknown>)[part]
            : undefined;
        }, lookup);
        expect(typeof value).toBe('string');
      }
    });

    it('sends Show Me to the strength sub-tab', () => {
      const strength = WHATS_NEW_SLIDES['0.3.0'].find(
        (slide) => slide.titleKey === 'whatsNew.v030.strengthTitle'
      );
      expect(strength?.showMeRoute).toBe('/insights?tab=strength');
    });
  });
});

describe('strengthTourSlide', () => {
  beforeAll(() => {
    useVariant('@/features/strength/components/BodyPairWithLoupe', 1);
  });

  /**
   * Scenario: the App Tour's strength slide, whose copy promises body diagrams
   * and a balance between antagonist pairs.
   *
   * Expected behaviour: it draws the strength tab's own body pair, shaded and
   * not tappable, beside volume split rows for pairs the strength tab compares,
   * each drawn with the strength tab's own split bar. It drew four per-muscle
   * week-on-week bars the app has nowhere and no body at all.
   */

  beforeEach(() => {
    mockBodies.length = 0;
  });

  describe('the strength tour slide', () => {
    it('draws the body pair the strength tab draws, shaded and not tappable', async () => {
      await render(<StrengthSlide />);

      expect(screen.getByTestId('tour-bodies')).toBeTruthy();
      const body = mockBodies[mockBodies.length - 1]!;
      expect(body.data.length).toBeGreaterThan(0);
      for (const part of body.data) {
        expect(Object.keys(MUSCLE_NAME_KEYS)).toContain(part.slug);
        expect(part.intensity).toBeGreaterThanOrEqual(1);
      }
      expect(body.onMuscleTap).toBeUndefined();
      expect(body.onMuscleScrub).toBeUndefined();
    });

    it('draws two volume split rows, each a pair the strength tab compares', async () => {
      await render(<StrengthSlide />);
      const drawn = drawnTextStrengthTourSlide();

      expect(drawn).toContain('[insights.strengthBalance.volumeSplit]');
      const pairNames = Object.values(BALANCE_PAIR_NAME_KEYS).map((key) => `[${key}]`);
      expect(drawn.filter((text) => pairNames.includes(text))).toHaveLength(2);
      expect(screen.getAllByTestId('strength-balance-scale')).toHaveLength(2);
    });

    it('draws no week-on-week muscle bars, which the app has nowhere', async () => {
      await render(<StrengthSlide />);
      const drawn = drawnTextStrengthTourSlide();

      expect(drawn).not.toContain('[whatsNew.v030.strengthThisWeek]');
      expect(drawn).not.toContain('[whatsNew.v030.strengthLastWeek]');
    });
  });
});
