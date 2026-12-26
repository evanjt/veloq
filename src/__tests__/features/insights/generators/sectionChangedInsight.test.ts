/**
 * Scenario: the engine says a section was re-cut, split, restored or put back,
 * one candidate per section, and the bundle carries the ledger row with the
 * section's line.
 *
 * Expected behaviour: the card names the section, says what moved, opens the
 * section and is dated by the change; a candidate whose change the bundle no
 * longer holds, or whose message names no kind, makes no card.
 */
import { sectionChangedInsight } from '@/features/insights/generators/sectionChanged';
import {
  sectionChangedCandidate,
  sectionChangedCards,
} from '@/__tests__/__shared__/sectionChangedCandidate';

const t = (key: string, params?: Record<string, string | number>) =>
  params?.name ? `${key}:${params.name}` : key;

const NOW = 1_800_000_000_000;

const RECUT = { sectionId: 's1', sectionName: 'Berg', kind: 'recut', at: NOW - 1000 };

describe('the changed-section card', () => {
  it('names the section, says what moved and opens the section', () => {
    const [card] = sectionChangedCards([RECUT], NOW, t);
    expect(card.navigationTarget).toBe('/section/s1');
    expect(card.subtitle).toBe('insights.sectionChanged.recut');
    expect(card.title).toBe('insights.sectionChanged.title:Berg');
    expect(card.line).toBe('insights.line.sectionChanged.recut:Berg');
    expect(card.category).toBe('section_changed');
    expect(card.id).toBe(`section_changed-s1-${NOW - 1000}`);
    expect(card.meta?.sourceTimestamp).toBe(NOW - 1000);
    expect(card.confidence).toBeNull();
  });

  it('words each kind the engine sends', () => {
    const kinds = ['recut', 'split', 'restored', 'reverted'];
    const cards = sectionChangedCards(
      kinds.map((kind, i) => ({ ...RECUT, sectionId: `s${i}`, kind })),
      NOW,
      t
    );
    expect(cards.map((card) => card.subtitle)).toEqual(
      kinds.map((kind) => `insights.sectionChanged.${kind}`)
    );
  });

  it('draws the section line only where the bundle carries two points of it', () => {
    const points = [
      { lat: 46.5, lng: 6.6 },
      { lat: 46.51, lng: 6.61 },
    ];
    const [drawn] = sectionChangedCards([{ ...RECUT, points }], NOW, t);
    const [single] = sectionChangedCards([{ ...RECUT, points: points.slice(0, 1) }], NOW, t);
    expect(drawn.supportingData?.history).toEqual({
      kind: 'line',
      points,
      target: '/section/s1',
    });
    expect(single.supportingData).toBeUndefined();
  });

  it('makes no card when the bundle no longer holds a change on the section', () => {
    const candidate = sectionChangedCandidate(RECUT);
    const context = { t, now: NOW, sectionTrends: [] };
    expect(sectionChangedInsight(candidate, context)).toBeNull();
    expect(
      sectionChangedInsight(candidate, {
        ...context,
        sectionChanges: [{ ...RECUT, sectionId: 's2' }],
      })
    ).toBeNull();
  });

  it('makes no card for a message that names no kind', () => {
    const candidate = { ...sectionChangedCandidate(RECUT), key: 'section_changed.renamed' };
    expect(
      sectionChangedInsight(candidate, { t, now: NOW, sectionTrends: [], sectionChanges: [RECUT] })
    ).toBeNull();
  });

  describe('with what the engine says moved', () => {
    const tp = (key: string, params?: Record<string, string | number>) =>
      params ? `${key}|${JSON.stringify(params)}` : key;
    const SUMMARISED = {
      ...RECUT,
      eventId: 7,
      summary: {
        lengthBefore: 3000,
        lengthAfter: 1500,
        moved: 'end',
        reason: { kind: 'terminus', count: 5, of: 15 },
        records: [],
      },
    };

    it('draws both lengths, gives the reason to the sheet and opens the history at the event', () => {
      const [card] = sectionChangedCards([SUMMARISED as never], NOW, tp);
      expect(card.line).toContain('sectionHistory.headline_shorter_end');
      expect(card.line).toContain('3.0 km');
      expect(card.line).toContain('1.5 km');
      expect(card.body).toContain('sectionHistory.reason_terminus_end');
      expect(card.navigationTarget).toBe('/section/history/s1?event=7');
    });

    it('words a section that left under its stored name and opens its history', () => {
      const [card] = sectionChangedCards(
        [
          {
            ...RECUT,
            kind: 'dissolved',
            eventId: 9,
            summary: { records: [] },
          } as never,
        ],
        NOW,
        tp
      );
      expect(card.title).toContain('Berg');
      expect(card.line).toBe('sectionHistory.kind_dissolved');
      expect(card.navigationTarget).toBe('/section/history/s1?event=9');
    });

    it('words a route that merged away and opens its history', () => {
      const [card] = sectionChangedCards(
        [{ ...RECUT, sectionId: 'r1', sectionName: 'Loop', kind: 'merged', subject: 'route' }],
        NOW,
        tp
      );
      expect(card.line).toContain('routeHistory.merged');
      expect(card.navigationTarget).toBe('/route/history/r1');
      expect(card.meta?.sectionId).toBeUndefined();
    });
  });
});
