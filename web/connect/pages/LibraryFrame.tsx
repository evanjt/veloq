// The Library's frame: the section list at the left and the shown section beside it. Library's own
// sections and the Recordings pages draw inside it, so the list is one component.

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { LIBRARY_SECTIONS } from '../library';
import { SectionList } from '../ui';

export function LibraryFrame({ current, children }: { current: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section id="library-page" className="settings-page">
      <SectionList
        id="library-list"
        label={t('connectPage.screens.library')}
        sections={LIBRARY_SECTIONS.map((section) => ({
          href: section.href,
          label: t(section.title),
        }))}
        current={current}
      />
      <div id="library-pane" className="settings-form">
        {children}
      </div>
    </section>
  );
}
