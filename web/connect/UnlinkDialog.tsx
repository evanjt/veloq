// The confirm for Unlink. While the phone is connected it offers to remove this browser from the
// phone's linked devices too, unticked by default; with no connection the phone cannot be asked,
// and the dialog says so.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Checkbox } from './ui/Controls';
import { ConfirmDialog } from './ui/Dialog';

export function UnlinkDialog({
  open,
  title,
  connected,
  onUnlink,
  onClose,
}: {
  open: boolean;
  title: string;
  /** Whether the phone is connected now, so it can be asked to drop this browser. */
  connected: boolean;
  onUnlink: (alsoPhone: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [alsoPhone, setAlsoPhone] = useState(false);
  return (
    <ConfirmDialog
      open={open}
      title={title}
      description={t('connectPage.unlinkConfirm.body')}
      confirmLabel={t('connectPage.unlinkConfirm.confirm')}
      cancelLabel={t('connectPage.unlinkConfirm.cancel')}
      onConfirm={() => onUnlink(connected && alsoPhone)}
      onClose={() => {
        setAlsoPhone(false);
        onClose();
      }}
    >
      {connected ? (
        <>
          <Checkbox
            id="unlink-also-phone"
            label={t('connectPage.unlinkConfirm.alsoPhone')}
            checked={alsoPhone}
            onChange={setAlsoPhone}
          />
          {alsoPhone ? null : <p className="note">{t('connectPage.unlinkConfirm.phoneKeeps')}</p>}
        </>
      ) : (
        <p className="note">{t('connectPage.unlinkConfirm.phoneAway')}</p>
      )}
    </ConfirmDialog>
  );
}
