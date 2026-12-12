/**
 * Scenario: a horizontal chip row clips its last chip at the edge with no cue
 * that more lies beyond it.
 *
 * Expected behaviour: an edge fade shows only while content overflows, at the
 * end when it can scroll forward, at the start once it has scrolled, and
 * neither when the content fits.
 */
import { chipRowFades } from '@/shared/ui/chipRowFade';

describe('chipRowFades', () => {
  vaultIt('shows no fade when the content fits the viewport', () => {
    expect(chipRowFades({ contentWidth: 300, viewportWidth: 300, offset: 0 })).toEqual({
      start: false,
      end: false,
    });
    expect(chipRowFades({ contentWidth: 200, viewportWidth: 300, offset: 0 })).toEqual({
      start: false,
      end: false,
    });
  });

  vaultIt('shows the end fade when it overflows at offset 0', () => {
    expect(chipRowFades({ contentWidth: 500, viewportWidth: 300, offset: 0 })).toEqual({
      start: false,
      end: true,
    });
  });

  vaultIt('shows both fades when scrolled part of the way', () => {
    expect(chipRowFades({ contentWidth: 500, viewportWidth: 300, offset: 100 })).toEqual({
      start: true,
      end: true,
    });
  });

  vaultIt('shows only the start fade at the end, within a pixel of it', () => {
    expect(chipRowFades({ contentWidth: 500, viewportWidth: 300, offset: 200 })).toEqual({
      start: true,
      end: false,
    });
    expect(chipRowFades({ contentWidth: 500, viewportWidth: 300, offset: 199.5 })).toEqual({
      start: true,
      end: false,
    });
  });

  vaultIt('shows no fade before the row has been measured', () => {
    expect(chipRowFades({ contentWidth: 0, viewportWidth: 0, offset: 0 })).toEqual({
      start: false,
      end: false,
    });
  });
});
