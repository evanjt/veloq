// The labels of one activity as removable chips, with a control that adds a library label or a
// new one. Each change is one `activity.setLabels` write over that activity.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, ChipGroup, Select, TextField, WriteReason } from './ui';
import { useEdit } from './useEdit';
import { useRead } from './useRead';

export function ActivityLabels({
  activityId,
  labels,
}: {
  activityId: string;
  labels: readonly string[];
}) {
  const { t } = useTranslation();
  const editor = useEdit();
  const library = useRead('labels.list', { unused: null }).data?.labels ?? [];
  const [typed, setTyped] = useState('');
  const blocked = editor.blocked ? t(editor.blocked) : undefined;
  const lacking = library.filter((entry) => !labels.includes(entry.label));
  const change = (add: string[], remove: string[]) =>
    editor.run({ kind: 'labels', activityIds: [activityId], add, remove });
  const name = typed.trim();
  return (
    <div data-kit="activity-labels">
      <WriteReason reason={blocked ?? editor.refusal ?? undefined} />
      <ChipGroup label={t('connectPage.labels.chips')}>
        {labels.map((label) => (
          <span key={label} data-kit="label-chip">
            {label}
            <button
              type="button"
              aria-label={t('connectPage.labels.chipRemove', { label })}
              disabled={blocked !== undefined}
              onClick={() => void change([], [label])}
            >
              ×
            </button>
          </span>
        ))}
      </ChipGroup>
      {lacking.length > 0 ? (
        <Select
          hideLabel
          label={t('connectPage.labels.addLabel')}
          value=""
          disabled={blocked !== undefined}
          options={[
            { value: '', label: t('connectPage.labels.addChoose') },
            ...lacking.map((entry) => ({ value: entry.label, label: entry.label })),
          ]}
          onChange={(value) => {
            if (value !== '') void change([value], []);
          }}
        />
      ) : null}
      <TextField
        label={t('connectPage.labels.field')}
        value={typed}
        disabled={blocked !== undefined}
        onChange={setTyped}
      />
      <Button
        disabled={name === '' || labels.includes(name) || blocked !== undefined}
        onClick={() => {
          void change([name], []).then((ok) => ok && setTyped(''));
        }}
      >
        {t('connectPage.labels.addLabel')}
      </Button>
    </div>
  );
}
