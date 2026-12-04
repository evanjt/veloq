/**
 * Scenario: the zones card is opened from the charts tab, in a sheet or out of one.
 * Expected behaviour: out of a sheet it opens as its own screen under the activity's path, and a
 * sheet closes it with its own label.
 */
import { detailHref } from '@/shared/app/MapSheetCards';

it('opens the zones card as a screen under the activity path', () => {
  expect(detailHref({ kind: 'activity-zones', id: 'a b' })).toBe('/activity/zones/a%20b');
});
