import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { PreviewCentrePicker } from '@/features/routes/components/preview/PreviewCentrePicker';
import { fallbackLetter, labelPreviewCentres } from '@/features/routes/lib/labelPreviewCentres';
import type { PreviewCentre } from 'veloqrs';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('expo-linear-gradient', () => {
  const { View } = require('react-native');
  return { ...jest.requireActual('expo-linear-gradient'), LinearGradient: View };
});

/**
 * Scenario: the route grouping preview lists riding areas. An area whose
 * sections share a locality is named for it, and its count is routes there; the
 * section preview counts sections.
 *
 * Expected behaviour: the chip carries the locality when the engine gave one
 * and the letter otherwise, and the count follows the unit the screen asks for.
 */
describe('PreviewCentrePicker labels', () => {
  const NAMED: PreviewCentre = {
    binKey: 'named',
    lat: 1,
    lng: 2,
    visitTotal: 10,
    sectionCount: 26,
    routeCount: 4,
    name: 'Lakeside',
    source: 'sections',
  };
  const UNNAMED: PreviewCentre = { ...NAMED, binKey: 'unnamed', name: null, sectionCount: 1 };

  function renderLabelledPicker(countBy?: 'routes') {
    const centres = [NAMED, UNNAMED];
    return render(
      <PreviewCentrePicker
        centres={centres}
        labels={labelPreviewCentres(centres)}
        selectedBinKey="named"
        onSelect={jest.fn()}
        {...(countBy ? { countBy } : {})}
      />
    );
  }

  it('names an area by its locality and a nameless one by its letter', () => {
    const tree = renderLabelledPicker();
    expect(tree.getByTestId('preview-centre-named').props.accessibilityLabel).toContain('Lakeside');
    expect(tree.getByTestId('preview-centre-unnamed').props.accessibilityLabel).toContain(
      '"letter":"B"'
    );
  });

  it('counts sections by default and routes on the route grouping preview', () => {
    const sections = renderLabelledPicker();
    expect(sections.getByTestId('preview-centre-named').props.accessibilityLabel).toContain(
      'previewAreaSections:{"count":26}'
    );
    sections.unmount();

    const routes = renderLabelledPicker('routes');
    expect(routes.getByTestId('preview-centre-named').props.accessibilityLabel).toContain(
      'previewAreaRoutes:{"count":4}'
    );
  });
});

/**
 * Scenario: three area chips, the third cut mid-word by the screen edge at both
 * 780 dp and 640 dp. The picker scrolls and nothing says so, so the cut reads
 * as a layout bug rather than as more content.
 *
 * Expected behaviour: a fade over the edge the content runs off, on the side it
 * runs off, and nothing at all when every chip already fits.
 */
describe('the centre picker edge', () => {
  function centre(binKey: string) {
    return {
      binKey,
      lat: 1,
      lng: 2,
      visitTotal: 10,
      sectionCount: 3,
      routeCount: 0,
      name: null,
      source: 'activities' as const,
    };
  }

  function renderPicker(count: number) {
    const centres = Array.from({ length: count }, (_, i) => centre(`b${i}`));
    const labels = centres.map((c, i) => ({
      binKey: c.binKey,
      fallbackLetter: fallbackLetter(i),
    }));
    return render(
      <PreviewCentrePicker
        centres={centres}
        labels={labels}
        selectedBinKey="b0"
        onSelect={jest.fn()}
      />
    );
  }

  /** The measurements a real layout pass would deliver. */
  async function measure(
    tree: Awaited<ReturnType<typeof render>>,
    { viewport, content, offset }: { viewport: number; content: number; offset: number }
  ) {
    const picker = tree.getByTestId('preview-centre-picker');
    await fireEvent(picker, 'layout', { nativeEvent: { layout: { width: viewport, height: 55 } } });
    await fireEvent(picker, 'contentSizeChange', content, 55);
    await fireEvent.scroll(picker, {
      nativeEvent: {
        contentOffset: { x: offset, y: 0 },
        contentSize: { width: content, height: 55 },
        layoutMeasurement: { width: viewport, height: 55 },
      },
    });
  }

  it('fades the trailing edge when a chip is cut by it', async () => {
    const tree = await renderPicker(3);
    await measure(tree, { viewport: 360, content: 520, offset: 0 });
    expect(tree.queryByTestId('preview-centre-fade-end')).not.toBeNull();
  });

  it('says nothing when every chip fits', async () => {
    const tree = await renderPicker(2);
    await measure(tree, { viewport: 360, content: 300, offset: 0 });
    expect(tree.queryByTestId('preview-centre-fade-end')).toBeNull();
    expect(tree.queryByTestId('preview-centre-fade-start')).toBeNull();
  });

  it('drops the trailing fade at the end of the run', async () => {
    const tree = await renderPicker(3);
    await measure(tree, { viewport: 360, content: 520, offset: 160 });
    expect(tree.queryByTestId('preview-centre-fade-end')).toBeNull();
  });

  it('fades the leading edge once the first chip is behind it', async () => {
    const tree = await renderPicker(3);
    await measure(tree, { viewport: 360, content: 520, offset: 0 });
    expect(tree.queryByTestId('preview-centre-fade-start')).toBeNull();
    await measure(tree, { viewport: 360, content: 520, offset: 80 });
    expect(tree.queryByTestId('preview-centre-fade-start')).not.toBeNull();
  });

  it('shows nothing before the first layout, rather than a fade over nothing', async () => {
    const tree = await renderPicker(3);
    expect(tree.queryByTestId('preview-centre-fade-end')).toBeNull();
    expect(tree.queryByTestId('preview-centre-fade-start')).toBeNull();
  });
});
