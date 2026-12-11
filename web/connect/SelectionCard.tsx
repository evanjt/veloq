// The card a selected route, section or activity opens over its map. The Map, Routes and Sections
// pages share it: one close in the head, a body that scrolls, and the way to open the page pinned
// in a footer. The body names the object, so the head holds no second title.

import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { OpenPinned } from './ObjectPreview';
import { CloseButton, Kbd } from './ui';

/** Whether a key press belongs to a field or a kit overlay, which Escape closes before the card. */
const ownsEscape = (target: EventTarget | null) => {
  const element = target as HTMLElement | null;
  const tag = element?.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    Boolean(element?.closest?.('[role="menu"], [role="dialog"], [role="listbox"]'))
  );
};

/** The way to the page, named for the kind of page it opens. */
const OPEN_LABEL = {
  activity: 'connectPage.library.open',
  route: 'connectPage.preview.openRoute',
  section: 'connectPage.preview.openSection',
} as const;

export function SelectionCard({
  id,
  label,
  open,
  onClose,
  children,
}: {
  id: string;
  /** Names the card for assistive technology. */
  label: string;
  /** The page the card opens: its screen and the object's id. Absent for a card that has none. */
  open?: { screen: 'activity' | 'route' | 'section'; id: string };
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || ownsEscape(event.target)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <aside id={id} className="selection-card" aria-label={label}>
      <div className="selection-card-head">
        <CloseButton className="selection-card-close" label={t('common.close')} onClick={onClose} />
      </div>
      <div className="selection-card-body">
        <OpenPinned.Provider value={open !== undefined}>{children}</OpenPinned.Provider>
      </div>
      {open ? (
        <p className="selection-card-foot">
          <a
            className="selection-card-open"
            href={`#/${open.screen}/${encodeURIComponent(open.id)}`}
          >
            {t(OPEN_LABEL[open.screen])} <Kbd>Enter</Kbd>
          </a>
        </p>
      ) : null}
    </aside>
  );
}
