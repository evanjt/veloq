/**
 * Scenario: a detail page hands its header actions over in groups, in whatever order it built them.
 *
 * Expected behaviour: the menu lists open, files, manage, then destructive items, a divider
 * begins every group after the first, and an empty group leaves no divider behind.
 */

import { orderedMenu } from '../../../web/connect/ui/menuGroups';

const item = (id: string) => ({ id, label: id, onSelect: () => {} });

describe('orderedMenu', () => {
  it('lists the groups in the fixed order whatever order they were given', () => {
    const items = orderedMenu({
      destructive: [item('delete')],
      manage: [item('manage'), item('merge')],
      files: [item('gpx')],
      open: [item('compare')],
    });
    expect(items.map((entry) => entry.id)).toEqual(['compare', 'gpx', 'manage', 'merge', 'delete']);
  });

  it('marks the first item of each group after the first with a divider', () => {
    const items = orderedMenu({
      open: [item('compare'), item('open')],
      manage: [item('manage')],
      destructive: [item('delete')],
    });
    expect(items.map((entry) => entry.dividerBefore === true)).toEqual([false, false, true, true]);
  });

  it('drops an empty group and draws no divider for it', () => {
    const items = orderedMenu({ open: [], files: [item('gpx')], manage: [], destructive: [] });
    expect(items).toEqual([expect.objectContaining({ id: 'gpx' })]);
    expect(items[0]?.dividerBefore).toBeUndefined();
  });

  it('is empty when no group holds an item', () => {
    expect(orderedMenu({})).toEqual([]);
  });
});
