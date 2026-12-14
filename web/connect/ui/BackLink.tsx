// The one back link of a detail page, drawn by its header. It names the list above the page and
// links to it as that list was last left, or to the list's start when none was shown in this tab.

import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { backLink, pageFor } from '../pages';
import { parse } from '../router';
import { ActionLink } from './Button';

function subscribe(listener: () => void) {
  globalThis.addEventListener?.('hashchange', listener);
  return () => globalThis.removeEventListener?.('hashchange', listener);
}

const hashNow = () => globalThis.location?.hash ?? '';

export function BackLink() {
  const { t } = useTranslation();
  const hash = useSyncExternalStore(subscribe, hashNow);
  const link = backLink(pageFor(parse(hash)), (key) => t(key));
  if (!link) return null;
  return (
    <nav aria-label={t('connectPage.nav.backLabel')} data-kit="detail-back">
      <ActionLink variant="ghost" size="sm" href={link.href}>
        {t('connectPage.nav.backTo', { list: link.list })}
      </ActionLink>
    </nav>
  );
}
