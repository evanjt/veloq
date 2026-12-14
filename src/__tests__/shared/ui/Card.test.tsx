import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Card, type CardProps } from '@/shared/ui/Card';
import { initialiseI18n } from '@/i18n';
import { CardHeader } from '@/shared/ui/CardHeader';
import {
  colors,
  colorWithOpacity,
  darkColors,
  layout,
  opacity,
  raised,
  shadows,
  spacing,
  stroke,
  themePalette,
  typography,
  verdictFill,
} from '@/theme';
import { navigateTo } from '@/shared/app/navigation';
import { SupportingDataSection } from '@/features/insights/components/SupportingDataSection';
import { StalePRContent } from '@/features/insights/components/content/StalePRContent';
import { EfficiencyTrendContent } from '@/features/insights/components/content/EfficiencyTrendContent';
import { SectionTrendContent } from '@/features/insights/components/content/SectionTrendContent';
import type { Insight, SupportingSection, MuscleVolume } from '@/types';
import { Icon } from '@/shared/ui/Icon';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { DisplaySettings } from '@/features/settings/components/DisplaySettings';
import { languageLabel } from '@/shared/app/LanguageStore';
import { RangeCoverage } from 'veloqrs';
import { InsightsPanel } from '@/features/insights/components/InsightsPanel';
import { InsightfulStats } from '@/features/activity/components/stats/InsightfulStats';
import { StatCard } from '@/features/activity/components/stats/StatCard';
import { FitnessChartCard } from '@/features/fitness/components/sections/FitnessChartCard';
import { StrengthProgressionCard } from '@/features/strength/components/StrengthProgressionCard';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
import { Row } from '@/shared/ui/Row';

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
      useSectionPerformances: () => ({ records: [], bests: null, isLoading: false }),
    }),
  ])
);

jest.mock('@/features/fitness/components', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/fitness/components', [
    () => jest.requireActual('@/features/fitness/components'),
    () => ({
      FitnessChart: () => null,
      FormZoneChart: () => null,
      ActivityDotsChart: () => null,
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

function insight(sections: SupportingSection[], category: Insight['category']): Insight {
  return { category, supportingData: { sections } } as unknown as Insight;
}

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

function expectSectionRows(tree: Awaited<ReturnType<typeof render>>, names: string[]) {
  expect(chevronIds(tree)).toEqual(names.map(() => 'row-chevron'));
  for (const name of names) {
    const row = tree.getByRole('button', { name });
    expect(rootStyle(row).minHeight).toBe(layout.minTapTarget);
    expect(rootStyle(row).borderWidth).toBeUndefined();
  }
}

function renderDisplay(language = 'en-GB') {
  return render(
    <DisplaySettings
      themePreference="system"
      onThemeChange={jest.fn()}
      unitPreference="metric"
      onUnitChange={jest.fn()}
      formDisplay="auto"
      onFormDisplayChange={jest.fn()}
      computedFigures
      onComputedFiguresChange={jest.fn()}
      profileFormAsPercent={null}
      resolvedUnitSystem={null}
      primarySport="Running"
      onSportChange={jest.fn()}
      language={language}
    />
  );
}

type Rendered = Awaited<ReturnType<typeof render>>;

const style = (node: { props: { style?: unknown } }): Record<string, unknown> => {
  const raw = node.props.style;
  const resolved = typeof raw === 'function' ? raw({ pressed: false }) : raw;
  return (StyleSheet.flatten(resolved as never) as Record<string, unknown>) ?? {};
};

function expectDarkCard(view: Rendered) {
  const card = view.UNSAFE_getAllByType(Card)[0];
  expect(card).toBeTruthy();
  const host = view.UNSAFE_getAllByType(Card)[0].children[0] as unknown as {
    props: { style?: unknown };
  };
  const ground = style(host);
  expect(ground.backgroundColor).toBe(darkColors.surfaceRaised);
  expect(ground.borderRadius).toBe(layout.borderRadius);
  expect(ground.margin).toBeUndefined();
  expect(ground.marginHorizontal).toBeUndefined();
  expect(ground.marginTop).toBeUndefined();
  expect(ground.marginBottom).toBeUndefined();
}

const insightCard = {
  id: 'i1',
  category: 'fitness_milestone',
  title: 'A record',
  icon: 'trophy',
  iconTone: 'neutral',
} as unknown as Insight;

const ride = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  avgHr: 150,
});

const volume = {
  slug: 'chest',
  primarySets: 4,
  secondarySets: 0,
  weightedSets: 4,
  totalReps: 40,
  totalWeightKg: 1000,
  exerciseNames: [],
} as unknown as MuscleVolume;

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

    describe('Card surface', () => {
      vaultIt('draws a flat card on the light surface with no shadow', async () => {
        const { getByTestId } = await render(
          <Card variant="flat" testID="c">
            <Text>x</Text>
          </Card>
        );
        const style = flat(getByTestId('c'));
        expect(style.backgroundColor).toBe(colors.surface);
        expect(style.borderRadius).toBe(layout.borderRadius);
        expect(style.shadowOpacity).toBeUndefined();
        expect(style.elevation).toBeUndefined();
      });

      vaultIt('gives a raised card the card shadow in light', async () => {
        const { getByTestId } = await render(
          <Card variant="raised" testID="c">
            <Text>x</Text>
          </Card>
        );
        expect(flat(getByTestId('c'))).toMatchObject(shadows.card);
      });

      vaultIt('puts both variants on the dark card surface', async () => {
        mockIsDark = true;
        for (const variant of ['flat', 'raised'] as const) {
          const { getByTestId } = await render(
            <Card variant={variant} testID={variant}>
              <Text>x</Text>
            </Card>
          );
          expect(flat(getByTestId(variant)).backgroundColor).toBe(darkColors.surfaceRaised);
        }
      });

      vaultIt('swaps the raised shadow for a border in dark', async () => {
        mockIsDark = true;
        const { getByTestId } = await render(
          <Card variant="raised" testID="c">
            <Text>x</Text>
          </Card>
        );
        const style = flat(getByTestId('c'));
        expect(style.borderWidth).toBe(1);
        expect(style.borderColor).toBe(darkColors.cardEdge);
        expect(style).toMatchObject(shadows.none);
      });

      vaultIt('draws a flat dark card with no border', async () => {
        mockIsDark = true;
        const { getByTestId } = await render(
          <Card variant="flat" testID="c">
            <Text>x</Text>
          </Card>
        );
        expect(flat(getByTestId('c')).borderWidth).toBeUndefined();
      });
    });

    describe('Card padding and clipping', () => {
      vaultIt('pads by default and clips on an inner view when padding is none', async () => {
        const padded = await render(
          <Card variant="flat" testID="c">
            <Text testID="child">x</Text>
          </Card>
        );
        expect(flat(padded.getByTestId('c-body')).padding).toBe(spacing.md);

        const bare = await render(
          <Card variant="raised" padding="none" testID="b">
            <Text>x</Text>
          </Card>
        );
        const body = flat(bare.getByTestId('b-body'));
        expect(body.overflow).toBe('hidden');
        expect(body.padding).toBeUndefined();
        expect(flat(bare.getByTestId('b')).overflow).toBeUndefined();
      });
    });

    describe('Card layout style', () => {
      vaultIt('passes layout keys through and carries no margin of its own', async () => {
        const { getByTestId } = await render(
          <Card variant="flat" testID="c" style={{ alignSelf: 'flex-start' }}>
            <Text>x</Text>
          </Card>
        );
        const style = flat(getByTestId('c'));
        expect(style.alignSelf).toBe('flex-start');
        expect(style.margin).toBeUndefined();
        expect(style.marginTop).toBeUndefined();
        expect(style.marginBottom).toBeUndefined();
        expect(style.marginHorizontal).toBeUndefined();
      });
    });

    describe('Card press', () => {
      vaultIt('requires a role and label when pressable', () => {
        type PressableCardProps = Extract<CardProps, { onPress: () => void }>;
        const roleRequired: object extends Pick<PressableCardProps, 'accessibilityRole'>
          ? false
          : true = true;
        const labelRequired: object extends Pick<PressableCardProps, 'accessibilityLabel'>
          ? false
          : true = true;
        expect(roleRequired).toBe(true);
        expect(labelRequired).toBe(true);
      });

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

    describe('Card title', () => {
      vaultIt('names the card with a header in the card title role', () => {
        const { getByRole } = render(
          <Card variant="flat" title="Weekly load">
            <Text>x</Text>
          </Card>
        );
        const style = flat(getByRole('header', { name: 'Weekly load' }));
        expect(style.fontSize).toBe(typography.cardTitle.fontSize);
        expect(style.fontWeight).toBe(typography.cardTitle.fontWeight);
        expect(style.lineHeight).toBe(typography.cardTitle.lineHeight);
        expect(style.color).toBe(colors.textPrimary);
        expect(style.textTransform).toBeUndefined();
      });

      vaultIt('draws the title in the dark primary text colour in dark', () => {
        mockIsDark = true;
        const { getByRole } = render(
          <Card variant="raised" title="Weekly load">
            <Text>x</Text>
          </Card>
        );
        expect(flat(getByRole('header', { name: 'Weekly load' })).color).toBe(
          darkColors.textPrimary
        );
      });

      vaultIt('puts the accessory beside the title and the title before the content', () => {
        const { getByRole, getByTestId, toJSON } = render(
          <Card
            variant="flat"
            testID="c"
            title="Weekly load"
            titleAccessory={<Text testID="picker">Week</Text>}
          >
            <Text testID="content">x</Text>
          </Card>
        );
        const header = getByTestId('c-header');
        expect(header).toContainElement(getByRole('header', { name: 'Weekly load' }));
        expect(header).toContainElement(getByTestId('picker'));
        const order = JSON.stringify(toJSON());
        expect(order.indexOf('Weekly load')).toBeLessThan(order.indexOf('"content"'));
      });

      vaultIt('draws no header when the card has no title', () => {
        const { queryByRole } = render(
          <Card variant="flat">
            <Text>x</Text>
          </Card>
        );
        expect(queryByRole('header')).toBeNull();
      });
    });

    describe('CardHeader', () => {
      beforeAll(async () => {
        await initialiseI18n();
      });

      vaultIt(
        'heads a card a feature draws itself, with the same role and a caption under it',
        () => {
          const { getByRole, getByTestId } = render(
            <CardHeader title="Activity calendar" subtitle="Jan to Dec" testID="h" />
          );
          const title = flat(getByRole('header', { name: 'Activity calendar' }));
          expect(title.fontSize).toBe(typography.cardTitle.fontSize);
          expect(title.fontWeight).toBe(typography.cardTitle.fontWeight);
          expect(title.color).toBe(colors.textPrimary);
          expect(getByTestId('h-subtitle')).toHaveTextContent('Jan to Dec');
          expect(flat(getByTestId('h-subtitle')).color).toBe(colors.textSecondary);
        }
      );

      vaultIt('lets the title grow with the system text size and wrap', () => {
        const { getByRole } = render(
          <CardHeader title="A long card title that wraps at the largest text size" />
        );
        const title = getByRole('header', {
          name: 'A long card title that wraps at the largest text size',
        });
        expect(title.props.maxFontSizeMultiplier).toBeUndefined();
        expect(title.props.numberOfLines).toBeUndefined();
      });

      vaultIt('wraps a control under the title when the two cannot share a line', () => {
        const { getByTestId } = render(
          <CardHeader title="Wellness trends" accessory={<Text>3-day smoothing</Text>} testID="h" />
        );
        expect(flat(getByTestId('h')).flexWrap).toBe('wrap');
      });

      vaultIt('reads title, value and direction as one label', () => {
        const { getByRole, getByTestId } = render(
          <CardHeader title="eFTP" value="262 W" trend={{ direction: 'up' }} testID="h" />
        );
        expect(getByRole('header', { name: 'eFTP, 262 W, rising' })).toBeTruthy();
        expect(getByTestId('h-value', { includeHiddenElements: true })).toHaveTextContent('262 W');
      });

      vaultIt('keeps a pressable value at the tap-target minimum, read once on the button', () => {
        const onValuePress = jest.fn();
        const { getByRole } = render(
          <CardHeader
            title="Threshold pace"
            value="4:12 /km"
            trend={{ direction: 'down' }}
            onValuePress={onValuePress}
          />
        );
        expect(getByRole('header', { name: 'Threshold pace' })).toBeTruthy();
        const button = getByRole('button', { name: '4:12 /km, falling' });
        expect(flat(button).minHeight).toBeGreaterThanOrEqual(layout.minTapTarget);
        expect(flat(button).minWidth).toBeGreaterThanOrEqual(layout.minTapTarget);
        fireEvent.press(button);
        expect(onValuePress).toHaveBeenCalledTimes(1);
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

    describe('Card floating form', () => {
      vaultIt('draws the raised ground with the modal elevation', async () => {
        const { getByTestId } = await render(
          <Card variant="floating" elevation="modal" testID="c">
            <Text>x</Text>
          </Card>
        );
        const style = flat(getByTestId('c'));
        expect(style.backgroundColor).toBe(themePalette(false).surfaceRaised);
        expect(style).toMatchObject(raised('modal', false));
      });

      vaultIt('takes the map overlay elevation by default, in dark too', async () => {
        mockIsDark = true;
        const { getByTestId } = await render(
          <Card variant="floating" testID="c">
            <Text>x</Text>
          </Card>
        );
        const style = flat(getByTestId('c'));
        expect(style.backgroundColor).toBe(darkColors.surfaceRaised);
        expect(style).toMatchObject(raised('mapOverlay', true));
      });

      vaultIt('passes pointer handling to the container', async () => {
        const { getByTestId } = await render(
          <Card variant="floating" pointerEvents="none" testID="c">
            <Text>x</Text>
          </Card>
        );
        expect(getByTestId('c').props.pointerEvents).toBe('none');
      });
    });

    describe('Card tones', () => {
      vaultIt('draws the mark border and wash when highlighted', async () => {
        const { getByTestId } = await render(
          <Card variant="flat" highlighted testID="c">
            <Text>x</Text>
          </Card>
        );
        const style = flat(getByTestId('c'));
        expect(style.borderWidth).toBe(stroke.two);
        expect(style.borderColor).toBe(colors.markCyan);
        expect(style.backgroundColor).toBe(colorWithOpacity(colors.markCyan, opacity.tint2));
      });

      vaultIt('reserves the border without drawing it when highlighting is off', async () => {
        const { getByTestId } = await render(
          <Card variant="flat" highlighted={false} testID="c">
            <Text>x</Text>
          </Card>
        );
        const style = flat(getByTestId('c'));
        expect(style.borderWidth).toBe(stroke.two);
        expect(style.borderColor).toBe('transparent');
        expect(style.backgroundColor).toBe(colors.surface);
      });

      vaultIt('replaces the wash with a verdict fill, and leaves neutral alone', async () => {
        const good = await render(
          <Card variant="tinted" verdict="positive" testID="g">
            <Text>x</Text>
          </Card>
        );
        expect(flat(good.getByTestId('g')).backgroundColor).toBe(verdictFill('positive', false));
        const neutral = await render(
          <Card variant="tinted" verdict="neutral" testID="n">
            <Text>x</Text>
          </Card>
        );
        expect(flat(neutral.getByTestId('n')).backgroundColor).toBe(opacity.overlay.subtle);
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
      vaultIt('draws the supporting sections as shared rows that open the section', async () => {
        const tree = await render(
          <SupportingDataSection data={{ sections: SECTIONS }} category="route" />
        );
        expectSectionRows(tree, ['Quarry Hill', 'Dockside']);
        await fireEvent.press(tree.getByRole('button', { name: 'Dockside' }));
        expect(navigateTo).toHaveBeenCalledWith('/section/dock?origin=insights');
      });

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

      vaultIt(
        'leaves the efficiency section to the sheet data link rather than a row of its own',
        async () => {
          const tree = await render(
            <EfficiencyTrendContent insight={insight(SECTIONS.slice(0, 1), 'efficiency_trend')} />
          );
          expect(chevronIds(tree)).toEqual([]);
          expect(tree.queryAllByRole('button', { name: 'Quarry Hill' })).toEqual([]);
        }
      );

      vaultIt(
        'draws the section trend accordion items on the sheet ground, with no card',
        async () => {
          const tree = await render(
            <SectionTrendContent insight={insight(SECTIONS, 'section_trend')} />
          );
          expect(tree.UNSAFE_queryAllByType(Card)).toHaveLength(0);
        }
      );
    });
  });
});

vaultDescribe('Card', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 2);
    useVariant('veloqrs', 1);
    useVariant('react-i18next', 2);
    useVariant('@/shared/app/navigation', 2);
    useVariant('@/shared/native/useSectionDetail', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/features/fitness/components', 0);
  });

  describe('CardDisplaySettings', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('react-i18next', 2);
      useVariant('@/shared/app', 2);
      useVariant('@/shared/app/navigation', 2);
      useVariant('@/features/fitness/components', 0);
    });

    // Mock split: @/shared/app spreads the real module with isDark false, and react-i18next returns keys
    /**
     * Scenario: the Display spoke shows appearance, units and the primary sport as toggles in one
     * card, and the language as one row that opens its own sheet.
     * Expected behaviour: one section card holds the theme, unit and sport pickers in that order,
     * then the language row. The language list is not drawn inline, and pressing the row opens the
     * language sheet route.
     */

    describe('DisplaySettings', () => {
      it('puts the theme picker, sport picker and language row in one card', async () => {
        const screen = await renderDisplay();
        const cards = screen.UNSAFE_getAllByType(Card);
        expect(cards).toHaveLength(1);
        const card = within(cards[0]);
        expect(card.getByTestId('theme-button-system')).toBeTruthy();
        expect(card.getByText('filters.cycling')).toBeTruthy();
        expect(card.getByTestId('settings-language-row')).toBeTruthy();
      });

      it('shows the theme, unit and primary-sport toggles and no language control inline', async () => {
        const screen = await renderDisplay();
        expect(screen.getByTestId('settings-theme-toggle')).toBeTruthy();
        expect(screen.getByTestId('settings-unit-toggle')).toBeTruthy();
        expect(screen.queryByTestId('language-system')).toBeNull();
        expect(screen.queryAllByTestId(/^language-/)).toHaveLength(0);
      });

      it('orders Appearance, Units, Primary sport, then Language', async () => {
        const screen = await renderDisplay();
        const order = screen
          .getAllByText(/^settings\.(appearance|units|primarySport|language)$/)
          .map((node) => node.props.children);
        expect(order).toEqual([
          'settings.appearance',
          'settings.units',
          'settings.primarySport',
          'settings.language',
        ]);
      });

      it('names the current language on the language row', async () => {
        const screen = await renderDisplay('de-CH');
        const row = screen.getByTestId('settings-language-row');
        expect(within(row).getByText(languageLabel('de-CH').label)).toBeTruthy();
      });

      it('opens the language sheet route when the language row is pressed', async () => {
        const screen = await renderDisplay();
        fireEvent.press(screen.getByTestId('settings-language-row'));
        expect(navigateTo).toHaveBeenCalledWith('/sheets/language');
      });
    });
  });

  describe('CardOffHome', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('react-i18next', 3);
      useVariant('@/shared/app', 3);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/features/fitness/components', 1);
    });

    // Mock split: @/shared/app fixes isDark true and the fitness components are mocked
    /**
     * Scenario: the insight list, activity stats, fitness chart and strength
     * progression each drew their own container.
     *
     * Expected behaviour: the insight list, fitness chart and strength progression
     * are the `Card` on the dark card surface and the shared radius, none carries a
     * margin, and the activity stats are label and value rows open on the page,
     * with no card around them and no ground of their own.
     */

    describe('cards off the home scroll', () => {
      // An insight entry is a row of the one insight list, and the list is the card.
      it('draws the insight list on the dark card', async () => {
        const panel = await render(
          <QueryClientProvider client={new QueryClient()}>
            <InsightsPanel insights={[insightCard]} />
          </QueryClientProvider>
        );
        expect(
          within(panel.getByTestId('insights-surface')).getByTestId('insight-card-i1')
        ).toBeTruthy();
        expect(panel.UNSAFE_getAllByType(Card)[0].props.testID).toBe('insights-surface');
        expectDarkCard(panel);
      });

      // The activity figures are label and value rows, open on the page, with no card of their
      // own and none around them.
      it('draws the activity stats as rows, with no card around them', async () => {
        const stats = await render(<InsightfulStats activity={ride} />);
        expect(stats.getAllByTestId('stat-row').length).toBeGreaterThan(0);
        expect(stats.UNSAFE_queryAllByType(Card)).toHaveLength(0);
      });

      it('draws the fitness chart on the dark card', async () => {
        expectDarkCard(
          await render(
            <FitnessChartCard
              timeRange="1m"
              wellness={[]}
              wellnessCoverage={RangeCoverage.Loaded}
              loadDots={[]}
              dailyLoads={[]}
              eftpChanges={[]}
              selectedDate={null}
              sharedSelectedIdx={{ value: -1 } as never}
              onDateSelect={jest.fn()}
              onInteractionChange={jest.fn()}
            />
          )
        );
      });

      it('draws the strength progression on the dark card', async () => {
        expectDarkCard(
          await render(
            <StrengthProgressionCard
              selectedVolume={volume}
              progression={null}
              maxProgressWeightedSets={6}
            />
          )
        );
      });

      // A stat was a tile on a ground one step off the card's; it is now a row on the page.
      it('draws a stat row on the page, with no ground of its own', async () => {
        const row = await render(
          <StatCard
            stat={{ title: 'T', value: '1', icon: 'heart' } as never}
            isDark
            onPress={jest.fn()}
          />
        );
        expect(style(row.toJSON() as never).backgroundColor).toBeUndefined();
        expect(style(row.getByTestId('stat-row')).backgroundColor).toBeUndefined();
      });
    });
  });

  describe('primitiveDensity', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 4);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/features/fitness/components', 0);
    });

    /**
     * Scenario: shared containers and rows drew more padding than the screens they replaced.
     *
     * Expected behaviour: the primitives' padding defaults are pinned to the dense tokens, so a row
     * of text holds the tap-target height by its minimum and not by padding, and a compact card keeps
     * the wide-and-short inset panels had.
     */

    describe('primitive padding defaults', () => {
      it('pads a row by the small step vertically and the medium step across', async () => {
        const { getByTestId } = await render(
          <Row testID="row" onPress={() => {}} behaviour="navigate" accessibilityLabel="Open">
            <Text>Details</Text>
          </Row>
        );
        expect(flat(getByTestId('row'))).toMatchObject({
          paddingVertical: spacing.sm,
          paddingHorizontal: spacing.md,
        });
      });

      it('pads a compact card by the small step vertically and the medium step across', async () => {
        const { getByTestId } = await render(
          <Card variant="flat" padding="compact" testID="c">
            <Text>x</Text>
          </Card>
        );
        expect(flat(getByTestId('c-body'))).toMatchObject({
          paddingVertical: spacing.sm,
          paddingHorizontal: spacing.md,
        });
      });

      it('keeps the medium and small card paddings', async () => {
        const { getByTestId } = await render(
          <>
            <Card variant="flat" padding="md" testID="md">
              <Text>x</Text>
            </Card>
            <Card variant="flat" padding="sm" testID="sm">
              <Text>x</Text>
            </Card>
          </>
        );
        const body = (id: string) => flat(getByTestId(`${id}-body`));
        expect(body('md').padding).toBe(spacing.md);
        expect(body('sm').padding).toBe(spacing.sm);
      });
    });
  });
});
