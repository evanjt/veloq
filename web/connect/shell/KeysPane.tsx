// The keyboard help the `?` key opens as a dialog: the pages' digits and `g`
// chords, read from the sidebar's own table, then every shortcut registered, by
// group. With the single-key shortcuts off it lists only the keys that work.

import { useTranslation } from 'react-i18next';

import { sheetEntries, type SheetEntry } from '../keySheet';
import { NAV } from '../pages';
import { digitOf } from '../palette';
import { useShortcuts } from '../shortcuts';
import { Dialog } from '../ui/Dialog';
import { Kbd } from '../ui/Kbd';

const GROUPS = [
  { group: 'shell', title: 'connectPage.keys.shell' },
  { group: 'page', title: 'connectPage.keys.page' },
  { group: 'selection', title: 'connectPage.keys.selection' },
] as const;

function Row({ entry, t }: { entry: SheetEntry; t: (key: SheetEntry['label']) => string }) {
  return (
    <div className="key-row">
      <dt>
        {entry.keys.map((key, at) => (
          <Kbd key={at}>{key}</Kbd>
        ))}
        {entry.chord ? (
          <>
            {entry.keys.length > 0 ? ' · ' : null}
            {entry.chord.map((key, at) => (
              <Kbd key={at}>{key}</Kbd>
            ))}
          </>
        ) : null}
      </dt>
      <dd>{t(entry.label)}</dd>
    </div>
  );
}

export function KeysPane({
  open,
  onClose,
  singleKeys = true,
}: {
  open: boolean;
  onClose: () => void;
  singleKeys?: boolean;
}) {
  const { t } = useTranslation();
  const entries = sheetEntries(NAV, useShortcuts(), singleKeys, digitOf);
  const pages = entries.filter((entry) => entry.group === 'pages');
  return (
    <Dialog open={open} title={t('connectPage.keys.heading')} onClose={onClose}>
      <section id="keys" aria-label={t('connectPage.keys.heading')}>
        {pages.length > 0 ? (
          <>
            <h3>{t('connectPage.keys.pages')}</h3>
            <dl id="keys-pages">
              {pages.map((entry) => (
                <Row key={entry.label} entry={entry} t={t} />
              ))}
            </dl>
          </>
        ) : null}
        {GROUPS.map(({ group, title }) => {
          const rows = entries.filter((entry) => entry.group === group);
          if (rows.length === 0) return null;
          return (
            <div key={group}>
              <h3>{t(title)}</h3>
              <dl>
                {rows.map((entry) => (
                  <Row key={`${entry.keys.join(' ')}:${entry.label}`} entry={entry} t={t} />
                ))}
              </dl>
            </div>
          );
        })}
      </section>
    </Dialog>
  );
}
