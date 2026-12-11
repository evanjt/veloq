// The tray in the top bar: one indicator while an upload, a library export or the phone's sync
// runs, and for a transfer that ended until the athlete dismisses its result. The popover lists
// each with its progress, a Cancel where the link has one and a link to its page. While an upload
// is being sent or an export saved, closing the tab asks first.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Route } from '../router';
import type { LibraryExport, Upload } from '../session';
import { trayRows, transferRunning, type SyncStatus } from '../trayRows';
import { OPEN_TRAY_EVENT } from '../trayOpen';
import { useLeaveGuard } from '../useLeaveGuard';
import { Button } from '../ui/Button';
import { PopoverFrame } from '../ui/Popover';

/** A moving page change does not end a transfer the session holds, so only closing the tab asks. */
const neverLeaves = () => false;

export function TransferTray({
  route,
  upload,
  libraryExport,
  sync,
  onCancelImport,
}: {
  route: Route;
  upload: Upload | null;
  libraryExport: LibraryExport | null;
  sync: SyncStatus | null;
  onCancelImport: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // A result is dismissed by the object that carried it: the next transfer is a new object.
  const [dismissed, setDismissed] = useState<{
    upload: Upload | null;
    libraryExport: LibraryExport | null;
  }>({ upload: null, libraryExport: null });
  const running = transferRunning({ upload, libraryExport });
  useLeaveGuard(route, running, t('connectPage.tray.leave'), neverLeaves);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_TRAY_EVENT, show);
    return () => window.removeEventListener(OPEN_TRAY_EVENT, show);
  }, []);
  const rows = trayRows({
    upload: upload === dismissed.upload ? null : upload,
    libraryExport: libraryExport === dismissed.libraryExport ? null : libraryExport,
    sync,
  });
  if (rows.length === 0) return null;
  const lead = rows.find((row) => row.running) ?? rows[0];
  if (!lead) return null;
  const dismiss = (id: 'upload' | 'export') =>
    setDismissed((held) => (id === 'upload' ? { ...held, upload } : { ...held, libraryExport }));
  return (
    <div id="topbar-tray" className="topbar-tray">
      <PopoverFrame
        open={open}
        onOpenChange={setOpen}
        label={t('connectPage.tray.title')}
        align="end"
        className="details"
        trigger={
          <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="topbar-tray-title">{t('connectPage.tray.title')}</span>
            <span className="topbar-tray-detail">
              {lead.running ? lead.badge : t(lead.text, lead.values)}
            </span>
          </Button>
        }
      >
        <ul className="tray-rows">
          {rows.map((row) => (
            <li key={row.id} className="tray-row" data-tray-row={row.id}>
              <p>{t(row.text, row.values)}</p>
              {row.running && row.progress ? (
                <progress value={row.progress.value} max={row.progress.max} />
              ) : null}
              <span className="tray-actions">
                <a href={row.href}>{t('connectPage.tray.open')}</a>
                {row.cancel ? (
                  <Button variant="secondary" size="sm" onClick={onCancelImport}>
                    {t('connectPage.import.cancel')}
                  </Button>
                ) : null}
                {!row.running && row.id !== 'sync' ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => dismiss(row.id as 'upload' | 'export')}
                  >
                    {t('connectPage.tray.dismiss')}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </PopoverFrame>
    </div>
  );
}
