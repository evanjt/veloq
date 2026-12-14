import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { render, within } from '@testing-library/react-native';
import { ZoneHistogram, type ZoneBand } from '@/shared/charts/ZoneHistogram';
import { ZoneShareBar } from '@/shared/charts/ZoneShareBar';
import { ABSENT } from '@/shared/format/absent';
import { formatPercent } from '@/shared/format';
import { typography } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/i18n',
    [
      () => jest.requireActual('@/i18n'),
      () => ({
        ...jest.requireActual('@/i18n'),
        getCurrentLanguage: () => mockLocale,
      }),
    ],
    1
  )
);

const band = (zone: number, seconds: number, share: number): ZoneBand => ({
  key: zone,
  label: `Z${zone}`,
  zone,
  seconds,
  share,
  primary: `${seconds}s`,
});

const BANDS = [band(1, 3600, 84), band(2, 600, 15), band(3, 60, 1), band(4, 20, 0), band(5, 0, 0)];

async function drawn(bands: readonly ZoneBand[]) {
  const view = await render(<ZoneHistogram title="Zones" bands={bands} />);
  const bar = (zone: number) =>
    StyleSheet.flatten(view.getByTestId(`zone-bar-${zone}`).props.style);
  const texts = view
    .UNSAFE_queryAllByType(Text)
    .map((node) => node.props.children)
    .filter((child): child is string => typeof child === 'string');
  return { bar, texts };
}

const percent = (width: unknown) => Number(String(width).replace('%', ''));

let mockLocale = 'en-GB';

afterAll(settleVariants);

describe('zoneBarScale', () => {
  beforeAll(() => {
    useVariant('@/i18n', 0);
  });

  /**
   * Scenario: one zone holds an hour, another ten minutes, a third one minute,
   * and a fourth twenty seconds, which the engine rounds to a share of 0.
   *
   * Expected behaviour: the longest zone fills the track and every other bar is
   * its time over the longest, so short zones stay readable. A zone with any
   * time keeps a visible bar and prints its time, and only a zone with no time
   * reads as absent.
   */

  describe('zone bar scale', () => {
    it('fills the track with the longest zone and scales the rest to it', async () => {
      const { bar } = await drawn(BANDS);

      expect(percent(bar(1).width)).toBeCloseTo(100);
      expect(percent(bar(2).width)).toBeCloseTo(100 / 6);
      expect(percent(bar(3).width)).toBeCloseTo(100 / 60);
    });

    it('keeps a zone with time but no whole share visible, with its time', async () => {
      const { bar, texts } = await drawn(BANDS);

      expect(percent(bar(4).width)).toBeGreaterThan(0);
      expect(bar(4).minWidth).toBeGreaterThanOrEqual(2);
      expect(texts).toContain('60s');
      expect(texts).toContain('20s');
    });

    it('draws the time in each zone at the card title size or larger', async () => {
      const view = await render(<ZoneHistogram title="Zones" bands={BANDS} />);

      const time = view.getByText('3600s');
      expect(StyleSheet.flatten(time.props.style).fontSize).toBeGreaterThanOrEqual(
        typography.cardTitle.fontSize
      );
    });

    it('reads a zone with no time as absent and draws no bar for it', async () => {
      const { bar, texts } = await drawn(BANDS);

      expect(percent(bar(5).width)).toBe(0);
      expect(bar(5).minWidth ?? 0).toBe(0);
      expect(texts.filter((text) => text === ABSENT)).toHaveLength(2);
    });

    it('draws nothing past the track when every zone is empty', async () => {
      const { bar } = await drawn([band(1, 0, 0), band(2, 0, 0)]);

      expect(percent(bar(1).width)).toBe(0);
      expect(percent(bar(2).width)).toBe(0);
    });

    it('draws the bar on the row with no track behind it, time and share on the same row', async () => {
      const view = await render(<ZoneHistogram title="Zones" bands={BANDS} />);
      const row = view.getByTestId('zone-row-2');

      const filledViews = row.findAll(
        (node) =>
          typeof node.type === 'string' &&
          StyleSheet.flatten(node.props.style)?.backgroundColor !== undefined
      );
      expect(filledViews).toHaveLength(1);
      expect(filledViews[0]?.props.testID).toBe('zone-bar-2');
      expect(row.findAllByProps({ children: '600s' }).length).toBeGreaterThan(0);
      expect(row.findAllByProps({ children: formatPercent(15) }).length).toBeGreaterThan(0);
    });

    vaultIt(
      'sets each zone range beside its label on one line, wrapping at large text',
      async () => {
        const view = await render(
          <ZoneHistogram title="Zones" bands={[{ ...band(2, 600, 15), secondary: '138–188 W' }]} />
        );
        const name = view.getByTestId('zone-name-2');
        const style = StyleSheet.flatten(name.props.style);

        expect(style.flexDirection).toBe('row');
        expect(style.flexWrap).toBe('wrap');
        expect(within(name).getByText('Z2')).toBeTruthy();
        expect(within(name).getByText('138–188 W')).toBeTruthy();
      }
    );

    /**
     * Scenario: a seven-zone histogram, every zone with time, drawn at the default text size.
     *
     * Expected behaviour: each row rests at its minimum height, so seven rows plus the card's
     * 38.2 dp header and 8 dp gap fit the 220 dp figure for a seven-zone card (A167 principle 5).
     */
    vaultIt('rests each of seven rows at its minimum height so the card fits 220 dp', async () => {
      const seven = [1, 2, 3, 4, 5, 6, 7].map((zone) => band(zone, zone * 600, zone * 10));
      const view = await render(<ZoneHistogram title="Zones" bands={seven} />);

      const rowNode = view.getByTestId('zone-row-1');
      const row = StyleSheet.flatten(rowNode.props.style);
      const time = StyleSheet.flatten(within(rowNode).getByText('600s').props.style);
      const content = time.lineHeight + 2 * (row.paddingVertical ?? 0);
      const resting = Math.max(row.minHeight ?? 0, content);

      expect(resting * 7 + 38.2 + 8).toBeLessThanOrEqual(220);
    });

    vaultIt('ends each bar in the shared 4px rounded end rather than a pill', async () => {
      const { bar } = await drawn(BANDS);

      expect(bar(1).borderRadius).toBe(4);
    });
  });
});

vaultDescribe('zoneHistogramPercentLocale', () => {
  beforeAll(() => {
    useVariant('@/i18n', 1);
  });

  /**
   * Scenario: an athlete whose app language is German reads the zone histogram, which prints each
   * zone's share of the time beside its time.
   *
   * Expected behaviour: the share is written by the locale percent formatter, so it carries the
   * locale's spacing like the other percentages on the screen, and no literal percent sign is
   * joined to the figure.
   */

  afterEach(() => {
    mockLocale = 'en-GB';
  });

  describe('the zone histogram under de-DE', () => {
    beforeEach(() => {
      mockLocale = 'de-DE';
    });

    it('prints each share through the locale percent formatter', async () => {
      const view = await render(
        <ZoneHistogram title="Zones" bands={[band(1, 3600, 88), band(2, 600, 12)]} />
      );

      expect(view.queryByText(formatPercent(12))).not.toBeNull();
      expect(view.queryByText('12%')).toBeNull();
    });
  });
});

describe('zone share bar', () => {
  /**
   * Scenario: the Charts tab previews the engine's zone shares as one stacked bar.
   *
   * Expected behaviour: each zone with a share draws a segment whose width is that share, in
   * zone order, and a zone with no share draws none.
   */
  it('sizes each segment by the engine share and skips an empty zone', async () => {
    const view = await render(
      <ZoneShareBar
        testID="preview"
        bands={[
          { zone: 1, share: 20 },
          { zone: 2, share: 48 },
          { zone: 3, share: 32 },
          { zone: 4, share: 0 },
        ]}
      />
    );
    const width = (zone: number) =>
      StyleSheet.flatten(view.getByTestId(`preview-segment-${zone}`).props.style).flexGrow;

    expect(width(1)).toBe(20);
    expect(width(2)).toBe(48);
    expect(width(3)).toBe(32);
    expect(view.queryByTestId('preview-segment-4')).toBeNull();
  });
});
