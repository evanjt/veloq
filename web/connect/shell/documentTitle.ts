// The title of the screen on view. The top bar's heading and the browser's
// document title both read it here, so a tab, its history and the heading
// name a screen the same way. Pure, so a test reads it without a browser.

import type { ParseKeys } from 'i18next';

import type { State } from '../link';
import type { PageInfo } from '../pages';

/** The page's translation. */
export type Translate = (key: ParseKeys) => string;

/**
 * The screen's own title: the name a page that shows one named thing has been
 * given, else the page-table title.
 */
export function pageTitle(page: PageInfo, name: string | null, t: Translate): string {
  return page.named && name ? name : t(page.title);
}

/** What the link is doing while no page is on view, or null when the state has nothing to say. */
function linkTitle(state: State, t: Translate): string | null {
  switch (state.name) {
    case 'unpaired':
    case 'proving':
    case 'confirming':
      return t('connectPage.pair.heading');
    case 'inviting':
      return t('connectPage.status.inviting');
    case 'waiting':
      return t('connectPage.status.waiting');
    case 'connecting':
      return t('connectPage.status.connecting');
    default:
      return null;
  }
}

/**
 * The document title: the screen's title, the outermost section above it and
 * the product name, separated by middots. Before a page is on view it is the
 * link's state, then the product name.
 */
export function documentTitle(
  page: PageInfo | null,
  name: string | null,
  state: State,
  t: Translate
): string {
  const product = t('connectPage.title');
  if (!page) {
    const prefix = linkTitle(state, t);
    return prefix ? `${prefix} · ${product}` : product;
  }
  const title = pageTitle(page, name, t);
  const section = page.parents[0] ? t(page.parents[0].title) : null;
  return [title, section && section !== title ? section : null, product]
    .filter((part): part is string => part !== null)
    .join(' · ');
}
