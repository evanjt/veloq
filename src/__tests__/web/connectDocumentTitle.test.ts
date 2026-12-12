/**
 * Scenario: the connect page is open on a screen, and the browser's tab, its
 * history and its bookmarks read the document title the shell gives that
 * screen.
 *
 * Expected behaviour: a page reads its name first, then the outermost section
 * it sits under, then the product name. A settings pane reads its own name
 * rather than the Settings section it is listed under, and a page whose name has
 * not arrived reads its page-table title. Before the link has connected, the
 * title says what the page is waiting for, then the product name.
 */

import { resolvedLocale } from '../i18n/resolvedLocale';
import { documentTitle } from '../../../web/connect/shell/documentTitle';
import { pageFor } from '../../../web/connect/pages';
import { parse } from '../../../web/connect/router';
import type { State } from '../../../web/connect/link';

const bundle = resolvedLocale('en-GB') as unknown as Record<string, unknown>;

/** The English string at a dotted key, as the page's translation reads it. */
const t = (key: string): string => {
  const value = key
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
      bundle
    );
  if (typeof value !== 'string') throw new Error(`no English string at ${key}`);
  return value;
};

const CONNECTED: State = {
  name: 'connected',
  phone: 'phone',
  attempt: 1,
  methods: null,
  version: null,
};
const WAITING: State = { name: 'waiting', phone: 'phone', attempt: 1 };

const titleOf = (hash: string, name: string | null, state: State = CONNECTED) =>
  documentTitle(pageFor(parse(hash)), name, state, t);

describe('the document title of a connect page', () => {
  it('names an activity by its name, then Activities, then the product', () => {
    expect(titleOf('#/activity/a1', 'Morning ride')).toBe(
      'Morning ride · Activities · Veloq Connect'
    );
  });

  it('names a settings pane by the pane, not by the Settings section it is listed under', () => {
    expect(titleOf('#/settings/display-settings', 'Display')).toBe(
      'Display · Settings · Veloq Connect'
    );
  });

  it('gives a named page its page-table title until the name has arrived', () => {
    expect(titleOf('#/activity/a1', null)).toBe('Activity · Activities · Veloq Connect');
    expect(titleOf('#/settings/display-settings', null)).toBe('Settings · Veloq Connect');
  });

  it('gives a page with no section above it its title and the product only', () => {
    expect(titleOf('#/routes', null)).toBe('Routes · Veloq Connect');
    expect(titleOf('#/settings', null)).toBe('Settings · Veloq Connect');
  });

  it('gives two addresses different titles when their names differ', () => {
    expect(titleOf('#/activity/a1', 'Morning ride')).not.toBe(
      titleOf('#/activity/a2', 'Evening run')
    );
    expect(titleOf('#/settings/display-settings', 'Display')).not.toBe(
      titleOf('#/settings/thresholds-settings', 'Thresholds')
    );
  });

  it('says what the link is doing before it connects, then the product', () => {
    expect(documentTitle(null, null, { name: 'unpaired' }, t)).toBe(
      'Link this browser · Veloq Connect'
    );
    expect(documentTitle(null, null, WAITING, t)).toBe('Waiting for your phone · Veloq Connect');
    expect(documentTitle(null, null, { name: 'connecting', phone: 'phone', attempt: 1 }, t)).toBe(
      'Connecting · Veloq Connect'
    );
  });

  it('keeps the page title while a held page waits for the link', () => {
    expect(documentTitle(pageFor(parse('#/routes')), null, WAITING, t)).toBe(
      'Routes · Veloq Connect'
    );
  });
});
