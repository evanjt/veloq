// The Label dialog of a selection: each library label with a mark for on all, on some or on none
// of the selected activities, a field for a new label, and one write on Apply.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { closeLabelDialog, useLabelTarget, type LabelTarget } from './labelTarget';
import { labelsEdit, marksOf, nextChoice, type Choice, type Mark } from './labelMenu';
import { Button, Checkbox, Dialog, TextField, WriteReason } from './ui';
import { useEdit } from './useEdit';
import { useRead } from './useRead';

export function LabelDialogHost() {
  const target = useLabelTarget();
  return target === null ? null : <LabelDialog key={target.ids.join(',')} target={target} />;
}

function LabelDialog({ target }: { target: LabelTarget }) {
  const { t } = useTranslation();
  const editor = useEdit();
  const library = useRead('labels.list', { unused: null }).data?.labels ?? [];
  const names = library.map((entry) => entry.label);
  const marks = marksOf(target.carried, names);
  const [choices, setChoices] = useState<ReadonlyMap<string, Choice>>(new Map());
  const [typed, setTyped] = useState('');
  const edit = labelsEdit(target.ids, marks, choices, typed === '' ? [] : [typed]);
  const blocked = editor.blocked ? t(editor.blocked) : undefined;
  const apply = async () => {
    if (edit === null) return;
    if (await editor.run(edit)) closeLabelDialog();
  };
  return (
    <Dialog
      open
      title={t('connectPage.labels.title')}
      onClose={closeLabelDialog}
      actions={
        <>
          <Button onClick={closeLabelDialog}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={edit === null || blocked !== undefined}
            onClick={() => void apply()}
          >
            {t('connectPage.labels.apply')}
          </Button>
        </>
      }
    >
      <WriteReason reason={blocked ?? editor.refusal ?? undefined} />
      {library.length === 0 ? <p>{t('connectPage.labels.none')}</p> : null}
      <ul data-kit="label-menu">
        {library.map((entry) => {
          const mark = marks.get(entry.label) ?? 'none';
          const choice = choices.get(entry.label) ?? null;
          return (
            <li key={entry.label}>
              <Checkbox
                label={
                  mark === 'unknown'
                    ? entry.label
                    : `${entry.label} (${t(MARK_TEXT[mark as 'all' | 'some' | 'none'])})`
                }
                checked={choice === null ? mark === 'all' : choice === 'on'}
                disabled={blocked !== undefined}
                onChange={() =>
                  setChoices(new Map(choices).set(entry.label, nextChoice(mark, choice)))
                }
              />
            </li>
          );
        })}
      </ul>
      <TextField
        label={t('connectPage.labels.field')}
        value={typed}
        disabled={blocked !== undefined}
        onChange={setTyped}
      />
    </Dialog>
  );
}

const MARK_TEXT = {
  all: 'connectPage.labels.onAll',
  some: 'connectPage.labels.onSome',
  none: 'connectPage.labels.onNone',
} as const satisfies Partial<Record<Mark, string>>;
