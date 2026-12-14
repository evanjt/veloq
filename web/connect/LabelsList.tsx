// The library's labels with the count of activities each carries, rename in place and remove.
// Removing names the count before the write is sent, and a rename onto a label the library
// already holds names the merge and asks first.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, ConfirmDialog, Dialog, TextField, WriteReason } from './ui';
import { useEdit } from './useEdit';
import { useRead } from './useRead';

type Pending =
  { kind: 'remove'; label: string; count: number } | { kind: 'merge'; from: string; to: string };

export function LabelsList({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const editor = useEdit();
  const library = useRead('labels.list', { unused: null }).data?.labels ?? [];
  const [renaming, setRenaming] = useState<{ label: string; to: string } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const blocked = editor.blocked ? t(editor.blocked) : undefined;

  const rename = async (from: string, to: string, merges: boolean) => {
    if (await editor.run({ kind: 'renameLabel', from, to, merges })) setRenaming(null);
  };
  const save = () => {
    if (renaming === null) return;
    const to = renaming.to.trim();
    if (to === '' || to === renaming.label) return;
    const merges = library.some((entry) => entry.label === to);
    if (merges) setPending({ kind: 'merge', from: renaming.label, to });
    else void rename(renaming.label, to, false);
  };

  return (
    <>
      <Dialog
        open={open}
        title={t('connectPage.labels.listTitle')}
        onClose={onClose}
        actions={<Button onClick={onClose}>{t('common.close')}</Button>}
      >
        <WriteReason reason={blocked ?? editor.refusal ?? undefined} />
        {library.length === 0 ? <p>{t('connectPage.labels.listEmpty')}</p> : null}
        <ul data-kit="labels-list">
          {library.map((entry) => (
            <li key={entry.label}>
              {renaming?.label === entry.label ? (
                <>
                  <TextField
                    label={t('connectPage.labels.renameField')}
                    value={renaming.to}
                    onChange={(to) => setRenaming({ label: entry.label, to })}
                  />
                  <Button onClick={save}>{t('connectPage.labels.renameSave')}</Button>
                  <Button onClick={() => setRenaming(null)}>
                    {t('connectPage.labels.renameCancel')}
                  </Button>
                </>
              ) : (
                <>
                  <span>{entry.label}</span>{' '}
                  <span>{t('connectPage.labels.usedBy', { count: entry.activityCount })}</span>
                  <Button
                    disabled={blocked !== undefined}
                    aria-label={t('connectPage.labels.renameLabel', { label: entry.label })}
                    onClick={() => setRenaming({ label: entry.label, to: entry.label })}
                  >
                    {t('connectPage.labels.renameSave')}
                  </Button>
                  <Button
                    disabled={blocked !== undefined}
                    aria-label={t('connectPage.labels.removeLabel', { label: entry.label })}
                    onClick={() =>
                      setPending({
                        kind: 'remove',
                        label: entry.label,
                        count: entry.activityCount,
                      })
                    }
                  >
                    {t('connectPage.labels.removeAction')}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </Dialog>
      {pending?.kind === 'remove' ? (
        <ConfirmDialog
          open
          title={t('connectPage.labels.removeTitle')}
          description={t('connectPage.labels.removeConfirm', {
            label: pending.label,
            count: pending.count,
          })}
          confirmLabel={t('connectPage.labels.removeAction')}
          cancelLabel={t('common.cancel')}
          onClose={() => setPending(null)}
          onConfirm={() =>
            void editor.run({ kind: 'removeLabel', label: pending.label, count: pending.count })
          }
        />
      ) : null}
      {pending?.kind === 'merge' ? (
        <ConfirmDialog
          open
          title={t('connectPage.labels.mergeTitle')}
          description={t('connectPage.labels.mergeConfirm', { from: pending.from, to: pending.to })}
          confirmLabel={t('connectPage.labels.mergeAction')}
          cancelLabel={t('common.cancel')}
          variant="primary"
          onClose={() => setPending(null)}
          onConfirm={() => void rename(pending.from, pending.to, true)}
        />
      ) : null}
    </>
  );
}
