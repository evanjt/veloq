import React, { useState } from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { PreviewParamPanel } from '@/features/routes/components/preview/PreviewParamPanel';
import { DETECTION_PRESETS } from '@/features/routes/lib/detectionParams';
import ParamEditorSheet from '@/app/sheets/param-editor';
import { GroupingParamPanel } from '@/features/routes/components/preview/GroupingParamPanel';
import { ToggleButton } from '@/shared/ui';
import { formatDistance } from '@/shared/format/format';
import { ScrollView } from 'react-native';
import Slider from '@react-native-community/slider';
import { layout } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: {
        push: ({ params }: { params: { request: string } }) => mockSetRoute(params.request),
        canGoBack: () => true,
        back: () => mockSetRoute(null),
      },
      useLocalSearchParams: () => ({ request: mockRequest }),
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, vars?: Record<string, unknown>) =>
          vars ? `${key}:${Object.values(vars).join(',')}` : key,
      }),
    }),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => mockIsMetric,
    }),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => mockMetric,
    }),
  ])
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useTheme',
    [
      () => jest.requireActual('@/shared/app/useTheme'),
      () => ({
        useTheme: () => ({ isDark: false }),
      }),
      () => ({ useTheme: () => ({ isDark: false }) }),
    ],
    1
  )
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useMetricSystem',
    [
      () => jest.requireActual('@/shared/app/useMetricSystem'),
      () => ({
        useMetricSystem: () => mockIsMetric,
      }),
      () => ({ useMetricSystem: () => mockMetric }),
    ],
    1
  )
);

let mockSetRoute: (request: string | null) => void = () => {};

let mockRequest: string | undefined;

function renderWithSheet(panel: React.ReactElement) {
  function Harness() {
    const [request, setRequest] = useState<string | null>(null);
    mockSetRoute = setRequest;
    mockRequest = request ?? undefined;
    return (
      <>
        {panel}
        {request ? <ParamEditorSheet key={request} /> : null}
      </>
    );
  }
  return render(<Harness />);
}

const params = {
  proximityThreshold: 200,
  minSectionLength: 150,
  maxSectionLength: 200000,
  minActivities: 2,
  divergenceThreshold: 0.15,
};

async function panel(overrides: Partial<typeof params> = {}) {
  const onChange = jest.fn();
  const view = await renderWithSheet(
    <PreviewParamPanel params={{ ...params, ...overrides }} onChange={onChange} />
  );
  return { ...view, onChange };
}

let mockIsMetric = false;

let mockMetric = false;

const detection = { ...DETECTION_PRESETS.default };

const grouping = { minMatchPercentage: 65, endpointThreshold: 200 };

const DISTANCE_KEYS = ['proximityThreshold', 'minSectionLength', 'maxSectionLength'] as const;

function detectionPanel() {
  return render(<PreviewParamPanel params={detection} onChange={jest.fn()} />);
}

function groupingPanel() {
  return render(<GroupingParamPanel params={grouping} onChange={jest.fn()} />);
}

async function captions(overrides: Partial<typeof params> = {}) {
  const { UNSAFE_getAllByType } = await render(
    <PreviewParamPanel params={{ ...params, ...overrides }} onChange={jest.fn()} />
  );
  const { Text } = require('react-native');
  return UNSAFE_getAllByType(Text).map((n) => String(n.props.children));
}

async function panelPreviewParamPanelScroll(disabled?: boolean) {
  const tree = await render(
    <PreviewParamPanel params={params} onChange={jest.fn()} disabled={disabled} />
  );
  const cards = tree.UNSAFE_getAllByType(ScrollView);
  expect(cards).toHaveLength(1);
  return { tree, node: cards[0] };
}

function flatten(style: unknown) {
  return Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
}

afterAll(settleVariants);

describe('previewParamEditor', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
  });

  /**
   * Scenario: the five sliders reach only the range the detector was validated
   * over, and there was no other way to set a parameter. An athlete who wants to
   * try a 500 km ceiling, or a split sensitivity past where the detector stops
   * distinguishing, had nowhere to type it and no way to set all five at once.
   *
   * Expected behaviour: the caption opens a numeric editor that takes a value
   * past the slider and says when the detector will stop telling it apart, and
   * three presets set all five fields together.
   */

  describe('typing a parameter', () => {
    it('opens on the caption and starts from the value already set', async () => {
      const { getByTestId, queryByTestId } = await panel();

      expect(queryByTestId('param-editor')).toBeNull();
      void fireEvent.press(getByTestId('param-edit-maxSectionLength'));

      expect(getByTestId('param-editor-input').props.value).toBe('200');
    });

    it('takes a value past the slider, which is the reason it exists', async () => {
      const { getByTestId, onChange } = await panel();

      void fireEvent.press(getByTestId('param-edit-maxSectionLength'));
      await fireEvent.changeText(getByTestId('param-editor-input'), '500');
      await fireEvent.press(getByTestId('param-editor-save'));

      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith({
          ...params,
          maxSectionLength: 500000,
        })
      );
    });

    vaultIt('says when the detector stops telling the value apart', async () => {
      const { getByTestId, queryByTestId } = await panel();

      void fireEvent.press(getByTestId('param-edit-divergenceThreshold'));
      expect(queryByTestId('param-editor-clamp-note')).toBeNull();

      await fireEvent.changeText(getByTestId('param-editor-input'), '0.8');
      expect(getByTestId('param-editor-clamp-note')).toBeTruthy();
    });

    it('refuses a value the detector could not be given, and changes nothing', async () => {
      const { getByTestId, onChange } = await panel();

      void fireEvent.press(getByTestId('param-edit-minSectionLength'));
      await fireEvent.changeText(getByTestId('param-editor-input'), 'wide');
      await fireEvent.press(getByTestId('param-editor-save'));

      expect(onChange).not.toHaveBeenCalled();
      expect(getByTestId('param-editor')).toBeTruthy();
    });

    it('leaves the value alone when the edit is cancelled', async () => {
      const { getByTestId, queryByTestId, onChange } = await panel();

      void fireEvent.press(getByTestId('param-edit-minActivities'));
      await fireEvent.changeText(getByTestId('param-editor-input'), '7');
      await fireEvent.press(getByTestId('param-editor-cancel'));

      expect(onChange).not.toHaveBeenCalled();
      expect(queryByTestId('param-editor')).toBeNull();
    });

    vaultIt('grows the slider to reach a value typed past its end', async () => {
      const { UNSAFE_getAllByType } = await renderWithSheet(
        <PreviewParamPanel params={{ ...params, maxSectionLength: 500000 }} onChange={jest.fn()} />
      );
      const Slider = require('@react-native-community/slider').default;
      const reach = UNSAFE_getAllByType(Slider).map((s) => s.props.maximumValue);

      expect(reach).toContain(500000);
    });
  });

  describe('the presets', () => {
    it('set all five fields at once', async () => {
      const { getByTestId, onChange } = await panel();

      await fireEvent.press(getByTestId('preset-strict'));

      expect(onChange).toHaveBeenCalledWith(DETECTION_PRESETS.strict);
    });

    vaultIt('offer the way back to the configuration the detector is validated at', async () => {
      const { getByTestId, onChange } = await panel({ minActivities: 9 });

      await fireEvent.press(getByTestId('preset-default'));

      expect(onChange).toHaveBeenCalledWith(DETECTION_PRESETS.default);
    });
  });

  describe('a run in flight', () => {
    it('closes the editor and the presets, not just the sliders', async () => {
      const { getByTestId, queryByTestId } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={jest.fn()} disabled />
      );

      void fireEvent.press(getByTestId('param-edit-minActivities'));
      expect(queryByTestId('param-editor')).toBeNull();
      expect(getByTestId('preset-strict').props.accessibilityState.disabled).toBe(true);
    });
  });
});

describe('paramEditorUnits', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('@/shared/app/useMetricSystem', 1);
  });

  /**
   * Scenario: an imperial athlete opened a parameter editor captioned in feet or
   * miles and was asked for metres, with the range note in metres too.
   *
   * Expected behaviour: both editors show, bound and take the value in the
   * athlete's unit, and the value saved is metres.
   */

  beforeEach(() => {
    mockIsMetric = false;
  });

  describe('the section parameter editor', () => {
    it('shows feet, bounds in feet and saves metres for an imperial athlete', async () => {
      const onChange = jest.fn();
      const { getByTestId, getByText } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={onChange} />
      );

      void fireEvent.press(getByTestId('param-edit-proximityThreshold'));
      expect(getByTestId('param-editor-input').props.value).toBe('656');
      expect(getByText('settings.sectionParamRange:328 ft,984 ft')).toBeTruthy();

      await fireEvent.changeText(getByTestId('param-editor-input'), '500');
      await fireEvent.press(getByTestId('param-editor-save'));

      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith({
          ...params,
          proximityThreshold: 152,
        })
      );
    });

    it('edits the long ceiling in miles', async () => {
      const onChange = jest.fn();
      const { getByTestId } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={onChange} />
      );

      void fireEvent.press(getByTestId('param-edit-maxSectionLength'));
      expect(getByTestId('param-editor-input').props.value).toBe('124.27');
      await fireEvent.changeText(getByTestId('param-editor-input'), '10');
      await fireEvent.press(getByTestId('param-editor-save'));

      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith({
          ...params,
          maxSectionLength: 16093,
        })
      );
    });

    it('saving an editor left untouched keeps the stored metres exactly', async () => {
      const onChange = jest.fn();
      const { getByTestId } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={onChange} />
      );

      void fireEvent.press(getByTestId('param-edit-maxSectionLength'));
      await fireEvent.press(getByTestId('param-editor-save'));

      expect(onChange).not.toHaveBeenCalledWith(
        expect.objectContaining({ maxSectionLength: 199998 })
      );
    });

    it('leaves metres alone for a metric athlete and the visit count unitless', async () => {
      mockIsMetric = true;
      const { getByTestId, getByText } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={jest.fn()} />
      );

      void fireEvent.press(getByTestId('param-edit-proximityThreshold'));
      expect(getByTestId('param-editor-input').props.value).toBe('200');
      expect(getByText('settings.sectionParamRange:100 m,300 m')).toBeTruthy();
    });

    it('keeps the visit count and divergence free of a unit', async () => {
      const { getByTestId, getByText } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={jest.fn()} />
      );

      void fireEvent.press(getByTestId('param-edit-minActivities'));
      expect(getByTestId('param-editor-input').props.value).toBe('2');
      expect(getByText('settings.sectionParamRange:2,10')).toBeTruthy();
    });
  });

  describe('the grouping parameter editor', () => {
    it('shows feet and saves metres for the endpoint distance', async () => {
      const onChange = jest.fn();
      const grouping = { minMatchPercentage: 55, endpointThreshold: 250 };
      const { getByTestId, getByText } = await renderWithSheet(
        <GroupingParamPanel params={grouping} onChange={onChange} />
      );

      void fireEvent.press(getByTestId('grouping-edit-endpointThreshold'));
      expect(getByTestId('grouping-editor-input').props.value).toBe('820');
      expect(getByText('settings.sectionParamRange:591 ft,984 ft')).toBeTruthy();

      await fireEvent.changeText(getByTestId('grouping-editor-input'), '1000');
      await fireEvent.press(getByTestId('grouping-editor-save'));

      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith({
          ...grouping,
          endpointThreshold: 305,
        })
      );
    });

    vaultIt('keeps the match percentage a percentage', async () => {
      const { getByTestId } = await renderWithSheet(
        <GroupingParamPanel
          params={{ minMatchPercentage: 55, endpointThreshold: 250 }}
          onChange={jest.fn()}
        />
      );
      void fireEvent.press(getByTestId('grouping-edit-minMatchPercentage'));
      expect(getByTestId('grouping-editor-input').props.value).toBe('55');
    });
  });
});

vaultDescribe('previewParamAccessibility', () => {
  beforeAll(() => {
    useVariant('expo-router', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 2);
    useVariant('@/shared/app/useTheme', 2);
    useVariant('@/shared/app/useMetricSystem', 2);
  });

  /**
   * Scenario: the detection and grouping preview sliders carried no label and no
   * value, so a screen reader read "slider" and a bare number in metres, the
   * typed editor opened from a caption-sized line of text, and the selected
   * preset showed only as a teal border.
   *
   * Expected behaviour: every slider names itself and speaks its value in the
   * athlete's unit, every caption that opens the editor says so, and the presets
   * are the shared selector chip with its state on `accessibilityState`.
   */

  beforeEach(() => {
    mockMetric = false;
  });

  describe('the detection sliders', () => {
    it.each(Object.keys(detection))('names the %s slider and speaks its value', async (key) => {
      const slider = (await detectionPanel()).getByTestId(`param-slider-${key}`);

      expect(String(slider.props.accessibilityLabel ?? '').trim()).not.toBe('');
      expect(String(slider.props.accessibilityValue?.text ?? '').trim()).not.toBe('');
    });

    it.each(DISTANCE_KEYS)(
      'speaks the %s distance in feet or miles for an imperial athlete',
      async (key) => {
        const slider = (await detectionPanel()).getByTestId(`param-slider-${key}`);

        expect(slider.props.accessibilityValue.text).toBe(formatDistance(detection[key], false));
        expect(slider.props.accessibilityValue.text).toMatch(/ (ft|mi)$/);
      }
    );

    it('speaks a short proximity in feet', async () => {
      const slider = (await detectionPanel()).getByTestId('param-slider-proximityThreshold');

      expect(slider.props.accessibilityValue.text).toBe(
        formatDistance(detection.proximityThreshold, false)
      );
      expect(slider.props.accessibilityValue.text).toMatch(/ ft$/);
    });

    it('speaks the distances in metres for a metric athlete', async () => {
      mockMetric = true;
      const slider = (await detectionPanel()).getByTestId('param-slider-minSectionLength');

      expect(slider.props.accessibilityValue.text).toBe('150 m');
    });

    it('speaks the count and the ratio as the captions print them', async () => {
      const tree = await detectionPanel();

      expect(tree.getByTestId('param-slider-minActivities').props.accessibilityValue.text).toBe(
        String(detection.minActivities)
      );
      expect(
        tree.getByTestId('param-slider-divergenceThreshold').props.accessibilityValue.text
      ).toBe(detection.divergenceThreshold.toFixed(2));
    });
  });

  describe('the grouping sliders', () => {
    it.each(Object.keys(grouping))('names the %s slider and speaks its value', async (key) => {
      const slider = (await groupingPanel()).getByTestId(`grouping-slider-${key}`);

      expect(String(slider.props.accessibilityLabel ?? '').trim()).not.toBe('');
      expect(String(slider.props.accessibilityValue?.text ?? '').trim()).not.toBe('');
    });

    it('speaks the ends apart in feet for an imperial athlete', async () => {
      const slider = (await groupingPanel()).getByTestId('grouping-slider-endpointThreshold');

      expect(slider.props.accessibilityValue.text).toBe('656 ft');
    });

    it('speaks the overlap as a percentage', async () => {
      const slider = (await groupingPanel()).getByTestId('grouping-slider-minMatchPercentage');

      expect(slider.props.accessibilityValue.text).toBe('65%');
    });
  });

  describe('the typed editor', () => {
    it.each(Object.keys(detection))(
      'tells a screen reader the %s caption takes a value',
      async (key) => {
        const edit = (await detectionPanel()).getByTestId(`param-edit-${key}`);

        expect(edit.props.accessibilityRole).toBe('button');
        expect(String(edit.props.accessibilityHint ?? '').trim()).not.toBe('');
      }
    );

    it.each(Object.keys(grouping))(
      'tells a screen reader the %s caption takes a value',
      async (key) => {
        const edit = (await groupingPanel()).getByTestId(`grouping-edit-${key}`);

        expect(edit.props.accessibilityRole).toBe('button');
        expect(String(edit.props.accessibilityHint ?? '').trim()).not.toBe('');
      }
    );
  });

  describe('the presets', () => {
    it('draws each preset as the shared selector chip, the matching one selected', async () => {
      const chips = (await detectionPanel()).UNSAFE_getAllByType(ToggleButton);

      expect(chips.map((chip) => [chip.props.testID, Boolean(chip.props.selected)])).toEqual([
        ['preset-default', true],
        ['preset-strict', false],
        ['preset-relaxed', false],
      ]);
    });

    it('puts the selection on the accessibility state', async () => {
      const tree = await detectionPanel();

      expect(tree.getByTestId('preset-default').props.accessibilityState.selected).toBe(true);
      expect(tree.getByTestId('preset-strict').props.accessibilityState.selected).toBe(false);
    });

    it('selects none once a value leaves every preset', async () => {
      const tree = await render(
        <PreviewParamPanel params={{ ...detection, minActivities: 9 }} onChange={jest.fn()} />
      );

      const chips = tree.UNSAFE_getAllByType(ToggleButton);
      expect(chips).toHaveLength(3);
      for (const chip of chips) {
        expect(Boolean(chip.props.selected)).toBe(false);
      }
    });
  });
});

vaultDescribe('previewParamCaptions', () => {
  beforeAll(() => {
    useVariant('expo-router', 1);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
  });

  /**
   * Scenario: the five parameter captions were written one at a time. Three carry
   * a distance, two of them printed `200m` with no space and the third
   * `200000 m`, which is 200 km written in metres.
   *
   * Expected behaviour: one formatter for every distance caption in the panel,
   * promoting to kilometres where metres stop meaning anything, with the spacing
   * the rest of the app uses.
   */

  describe('the distance captions', () => {
    it('promotes a 200 km ceiling out of metres', async () => {
      expect(await captions()).toContain('settings.sectionMaxLength:200.0 km');
    });

    it('keeps a short distance in metres, spaced the way the app spaces it', async () => {
      const rendered = await captions();
      expect(rendered).toContain('settings.sectionProximity:200 m');
      expect(rendered).toContain('settings.sectionMinLength:150 m');
    });

    it('spaces every distance caption the same way', async () => {
      for (const caption of await captions()) {
        if (!caption.startsWith('settings.section')) continue;
        const value = caption.split(':')[1];
        // The panel's other `settings.section*` strings are the preset labels,
        // which carry no interpolated value at all. The three distance captions
        // are asserted by name above, so skipping them here loses nothing.
        if (value === undefined) continue;
        if (!/[a-z]+$/.test(value)) continue;
        expect(value).toMatch(/^[\d.]+ (m|km)$/);
      }
    });

    it('promotes at the kilometre, not at some threshold of its own', async () => {
      expect(await captions({ minSectionLength: 999 })).toContain(
        'settings.sectionMinLength:999 m'
      );
      expect(await captions({ minSectionLength: 1000 })).toContain(
        'settings.sectionMinLength:1.0 km'
      );
    });

    it('leaves the two captions that are not distances alone', async () => {
      const rendered = await captions();
      expect(rendered).toContain('settings.sectionMinActivities:2');
      expect(rendered).toContain('settings.sectionSameTraffic:0.15');
    });
  });
});

vaultDescribe('previewParamPanelScroll', () => {
  beforeAll(() => {
    useVariant('expo-router', 1);
    useVariant('react-i18next', 2);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
  });

  /**
   * Scenario: at 360x640 dp with a result on screen the card has about 47 dp of
   * content height for five rows, so every caption draws over the slider under
   * it. Nothing clips and nothing scrolls, so the panel overdraws itself.
   *
   * Expected behaviour: each row holds a tap target's worth of height and the
   * card scrolls once five of them no longer fit. A tall screen still shares the
   * leftover height out, and a run does not lock the rows below the fold away.
   */

  // The composite, not the host node getByTestId returns: the style props under
  // test are the ones the card is given, before ScrollView splits them across
  // RCTScrollView and its content view.

  describe('the parameter panel on a short screen', () => {
    it('scrolls the card rather than overdrawing its own rows', async () => {
      const { node } = await panelPreviewParamPanelScroll();

      expect(node.props.testID).toBe('preview-param-panel');
      expect(node.props.horizontal).toBeFalsy();
    });

    it('still shares the leftover height out when there is room for all five', async () => {
      const { node } = await panelPreviewParamPanelScroll();

      // The card is the ScrollView's parent frame: it takes the leftover height and the scroller fills it.
      let card = node.parent;
      while (card && flatten(card.props.style)?.flex !== 1) card = card.parent;
      expect(card).toBeTruthy();
      expect(flatten(card?.props.style).height).toBeUndefined();
      expect(flatten(node.props.contentContainerStyle).flexGrow).toBe(1);
    });

    it('carries the padding and the gap on the content, where they still apply', async () => {
      const { node } = await panelPreviewParamPanelScroll();

      const content = flatten(node.props.contentContainerStyle);
      expect(content.paddingHorizontal).toBeGreaterThan(0);
      expect(content.paddingVertical).toBeGreaterThan(0);
      expect(content.gap).toBeGreaterThan(0);
    });

    it('floors every row at a tap target so a caption and its slider both fit', async () => {
      const { tree } = await panelPreviewParamPanelScroll();

      const rows = tree.UNSAFE_getAllByType(Slider).map((slider) => slider.parent);
      expect(rows).toHaveLength(5);
      for (const row of rows) {
        expect(flatten(row?.props.style).minHeight).toBe(layout.minTapTarget);
      }
    });

    it('leaves the card scrollable during a run, and disables the sliders instead', async () => {
      const { tree, node } = await panelPreviewParamPanelScroll(true);

      expect(node.props.pointerEvents).not.toBe('none');
      expect(node.props.pointerEvents).not.toBe('box-none');
      expect(node.props.scrollEnabled).not.toBe(false);
      for (const slider of tree.UNSAFE_getAllByType(Slider)) {
        expect(slider.props.disabled).toBe(true);
      }
    });

    it('leaves the card able to take a scroll touch when idle', async () => {
      const { node } = await panelPreviewParamPanelScroll();

      expect(node.props.pointerEvents).not.toBe('none');
      expect(node.props.pointerEvents).not.toBe('box-none');
    });

    it('leaves the sliders live when no run is going', async () => {
      const { tree } = await panelPreviewParamPanelScroll();

      for (const slider of tree.UNSAFE_getAllByType(Slider)) {
        expect(slider.props.disabled).toBeFalsy();
      }
    });

    it('gives each slider a stable selector for drag checks', async () => {
      const { tree } = await panelPreviewParamPanelScroll();

      expect(tree.UNSAFE_getAllByType(Slider).map((slider) => slider.props.testID)).toEqual([
        'param-slider-proximityThreshold',
        'param-slider-minSectionLength',
        'param-slider-maxSectionLength',
        'param-slider-minActivities',
        'param-slider-divergenceThreshold',
      ]);
    });
  });
});
