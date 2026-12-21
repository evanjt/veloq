import { StyleSheet, Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { Card } from '@/shared/ui/Card';
import { layout, opacity } from '@/theme';
import { navigateTo } from '@/shared/app/navigation';
import { StalePRContent } from '@/features/insights/components/content/StalePRContent';
import type { Insight, SupportingSection } from '@/types';
import { Icon } from '@/shared/ui/Icon';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
    }),
    () => jest.requireActual('@/shared/app'),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: false }),
    }),
    () => ({
      useTheme: () => ({ isDark: true }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: false }),
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => jest.requireActual('@/shared/app/navigation'),
    () => ({
      ...jest.requireActual('@/shared/app/navigation'),
      navigateTo: jest.fn(),
    }),
    () => ({ navigateTo: jest.fn() }),
  ])
);

jest.mock('@/shared/native/useSectionDetail', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSectionDetail', [
    () => jest.requireActual('@/shared/native/useSectionDetail'),
    () => ({
      useSectionDetail: () => ({ section: null }),
    }),
  ])
);

jest.mock('@/features/routes', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes', [
    () => jest.requireActual('@/features/routes'),
    () => ({
      useSectionSheetReads: () => ({ records: [], bests: null, isLoading: false }),
    }),
  ])
);

jest.mock('@/features/fitness/components', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/fitness/components', [
    () => jest.requireActual('@/features/fitness/components'),
    () => ({
      FitnessChart: () => null,
      FormZoneChart: () => null,
    }),
  ])
);

let mockIsDark = false;

const flat = (node: { props: { style?: unknown } }): Record<string, unknown> =>
  (StyleSheet.flatten(node.props.style as never) as Record<string, unknown>) ?? {};

const SECTIONS: SupportingSection[] = [
  { sectionId: 'hill', sectionName: 'Quarry Hill', bestTime: 312, traversalCount: 9, trend: 1 },
  { sectionId: 'dock', sectionName: 'Dockside', bestTime: 140, traversalCount: 4, trend: -1 },
];

function rootStyle(node: { props: { style?: unknown } }) {
  const style = node.props.style;
  const resolved = typeof style === 'function' ? style({ pressed: false }) : style;
  return StyleSheet.flatten(resolved as never) as Record<string, unknown>;
}

function chevronIds(tree: Awaited<ReturnType<typeof render>>) {
  return tree
    .UNSAFE_queryAllByType(Icon)
    .filter((node) => node.props.name === 'chevron-right')
    .map((node) => node.props.testID as string | undefined);
}

afterAll(settleVariants);

describe('Card', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/native/useSectionDetail', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/features/fitness/components', 0);
  });

  describe('Card', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/native/useSectionDetail', 0);
      useVariant('@/features/routes', 0);
    });

    /**
     * Scenario: every container drew its own radius, shadow and dark ground.
     *
     * Expected behaviour: one `Card` with a flat and a raised variant, one radius
     * and one dark surface. A caller cannot redraw the container and the parent
     * stack owns the spacing.
     */

    afterEach(() => {
      mockIsDark = false;
    });

    describe('Card press', () => {
      it('is a button that fires the handler when given onPress', async () => {
        const onPress = jest.fn();
        const { getByRole } = await render(
          <Card
            variant="flat"
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel="Open"
          >
            <Text>x</Text>
          </Card>
        );
        await fireEvent.press(getByRole('button'));
        expect(onPress).toHaveBeenCalledTimes(1);
      });
    });

    describe('Card tinted variant', () => {
      it('draws a tinted card as a wash over the page, with no shadow', async () => {
        const { getByTestId } = await render(
          <Card variant="tinted" testID="c">
            <Text>x</Text>
          </Card>
        );
        const style = flat(getByTestId('c'));
        expect(style.backgroundColor).toBe(opacity.overlay.subtle);
        expect(style.borderRadius).toBe(layout.borderRadius);
        expect(style.shadowOpacity).toBeUndefined();
        expect(style.elevation).toBeUndefined();
      });

      it('draws the tinted wash in white over the dark page', async () => {
        mockIsDark = true;
        const { getByTestId } = await render(
          <Card variant="tinted" testID="c">
            <Text>x</Text>
          </Card>
        );
        expect(flat(getByTestId('c')).backgroundColor).toBe(opacity.overlayDark.light);
      });
    });
  });

  describe('insightSheetRowsShareRow', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('veloqrs', 1);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/native/useSectionDetail', 1);
      useVariant('@/features/routes', 1);
    });

    /**
     * Scenario: the insight sheets drew each section as a raised, shadowed card
     * with its own 18 pt chevron, so a list of sections in a sheet looked and
     * measured unlike every other list of rows in the app.
     *
     * Expected behaviour: a section that opens the section screen is the shared
     * Row, at least the tap-target height, carrying the shared chevron and no other.
     */

    /** Every chevron drawn, each named by the testID it carries. */

    beforeEach(() => {
      jest.mocked(navigateTo).mockClear();
    });

    describe('section rows in the insight sheets', () => {
      it("draws the stale record's links as shared rows that open the section and the record", async () => {
        const entry = (sectionId: string, name: string, record?: string) => ({
          sectionId,
          sectionName: name,
          name,
          summary: '',
          fitness: { label: 'eFTP', points: [] },
          efforts: { label: 'efforts', points: [] },
          prDate: 0,
          range: { from: 0, to: 0 },
          gapLabel: '',
          sectionTarget: `/section/${sectionId}${record ? `?activityId=${record}` : ''}`,
          activityTarget: record ? `/activity/${record}` : undefined,
        });
        const stale = {
          category: 'stale_pr',
          supportingData: {
            sections: SECTIONS,
            stalePrSections: [entry('hill', 'Quarry Hill', 'a1'), entry('dock', 'Dockside')],
          },
        } as unknown as Insight;
        const tree = await render(<StalePRContent insight={stale} />);

        expect(chevronIds(tree)).toEqual(['row-chevron', 'row-chevron']);
        for (const id of ['stale-pr-open-section', 'stale-pr-open-activity']) {
          const row = tree.getByTestId(id);
          expect(rootStyle(row).minHeight).toBe(layout.minTapTarget);
          expect(rootStyle(row).borderWidth).toBeUndefined();
        }
        await fireEvent.press(tree.getByTestId('stale-pr-open-section'));
        expect(navigateTo).toHaveBeenCalledWith('/section/hill?activityId=a1&origin=insights');
      });
    });
  });
});
