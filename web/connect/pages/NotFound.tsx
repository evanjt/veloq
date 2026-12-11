// The page an address no page is built for opens on. The sidebar stays, the page
// names the address as it was given, and it offers the activities page and search on one row,
// the whole centred in the pane.

import { useTranslation } from 'react-i18next';

import { FEED, write } from '../router';
import { useOpenPalette } from '../shell/openPalette';
import { Button, EmptyState, LinkButton } from '../ui';
import type { PageProps } from './types';

export function NotFoundPage({ route }: PageProps) {
  const { t } = useTranslation();
  const openPalette = useOpenPalette();
  return (
    <section id="not-found">
      <EmptyState
        title={t('connectPage.notFound.title')}
        detail={t('connectPage.notFound.body', { address: write(route) })}
        action={
          <div className="not-found-actions">
            <LinkButton href={write(FEED)}>{t('connectPage.library.activities')}</LinkButton>
            <Button onClick={openPalette}>{t('connectPage.nav.search')}</Button>
          </div>
        }
      />
    </section>
  );
}
