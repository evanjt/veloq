/**
 * Scenario: a section record card carries a subtitle with the day, and a row
 * sentence that states the record's time. The widget has no hero, so the
 * sentence is its only place for the figure.
 *
 * Expected behaviour: a widget row's second line is the insight's row sentence,
 * the line the Insights list shows, so the widget states the figure it always
 * did.
 */

import { widgetInsights } from '@/features/insights/lib/widgetInsights';
import type { Insight } from '@/features/insights/types';

const insight = {
  id: 'section_pr-quarry-lane',
  category: 'section_pr',
  title: 'PR on Quarry Lane',
  subtitle: 'Yesterday',
  line: 'New best on Quarry Lane, 5:12',
  icon: 'trophy-outline',
  iconTone: 'record',
  navigationTarget: '/section/quarry-lane',
} as unknown as Insight;

vaultIt('uses the row sentence as the widget row subtitle', () => {
  const [row] = widgetInsights([insight]);

  expect(row?.subtitle).toBe('New best on Quarry Lane, 5:12');
});

vaultIt('keeps the title and the link on the row', () => {
  const [row] = widgetInsights([insight]);

  expect(row).toMatchObject({
    id: 'section_pr-quarry-lane',
    title: 'PR on Quarry Lane',
    url: 'veloq://section/quarry-lane',
  });
});
